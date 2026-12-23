import { Readable } from 'node:stream'
import { drivePreview } from '../../../../../../../shared/utils/drive'

// Contenu d'un fichier (?v=<version>, ?download=1). Diffusé en flux, morceau par morceau : pas de limite de taille de réponse sur Vercel.
// Range est pris en charge (avance rapide audio et vidéo, reprise d'un téléchargement).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  const q = getQuery(event)
  const wanted = typeof q.v === 'string' && /^[0-9a-f-]{36}$/i.test(q.v) ? q.v : null

  const f = await withOrg(orgId, async (tx) => {
    const it = await requireItem(tx, id, user.id)
    if (it.kind !== 'file') return driveNotFound()
    const [v] = await tx`SELECT id, size, mime FROM drive_versions WHERE item_id = ${id} AND id = ${wanted ?? it.version_id}`
    return v ? { name: it.name, versionId: v.id as string, size: Number(v.size), mime: v.mime as string } : driveNotFound()
  })

  const etag = `"${f.versionId}"`
  const preview = q.download === '1' ? null : drivePreview(f.mime)
  const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  setResponseHeaders(event, {
    'ETag': etag,
    // Toujours revalider : les droits ou le contenu ont pu changer.
    'Cache-Control': 'private, no-cache',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    // Aucun script ni ressource externe dans un fichier déposé par une personne.
    'Content-Security-Policy': f.mime === 'application/pdf' ? 'frame-ancestors \'self\'' : 'default-src \'none\'; style-src \'unsafe-inline\'; frame-ancestors \'self\'; sandbox',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  if (getHeader(event, 'if-none-match') === etag) { setResponseStatus(event, 304); return null }

  let start = 0
  let end = f.size - 1
  const m = /^bytes=(\d*)-(\d*)$/.exec(getHeader(event, 'range') ?? '')
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end) }
    else start = Math.max(0, f.size - Number(m[2])) // « derniers N octets »
    if (start > end) {
      setResponseHeader(event, 'Content-Range', `bytes */${f.size}`)
      throw createError({ statusCode: 416, message: 'Plage non satisfaisable' })
    }
    setResponseStatus(event, 206)
    setResponseHeader(event, 'Content-Range', `bytes ${start}-${end}/${f.size}`)
  }
  setResponseHeaders(event, {
    'Content-Type': f.mime === 'text/plain' ? 'text/plain; charset=utf-8' : f.mime,
    // Affichage direct seulement pour les types sûrs ; tout le reste est téléchargé.
    'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    'Content-Length': end - start + 1,
  })
  return sendStream(event, Readable.from(readRange(orgId, f.versionId, start, end)))
})
