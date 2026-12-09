// Lecture d'une pièce jointe, réservée aux participants de la conversation. Prend en charge Range (lecture audio avec avance rapide).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const id = uuidParam(event, 'id')
  const { user } = await requireMember(event, orgId)
  const forceDownload = getQuery(event).download === '1'

  const found = await withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    // Un fichier non encore envoyé n'est visible que par celui qui l'a téléversé.
    const [meta] = await tx`SELECT name, mime, size FROM attachments
                             WHERE id = ${id} AND conversation_id = ${convId} AND (message_seq IS NOT NULL OR uploader_id = ${user.id})`
    if (!meta) return null
    const size = Number(meta.size)
    const m = /^bytes=(\d*)-(\d*)$/.exec(getHeader(event, 'range') ?? '')
    let start = 0
    let end = size - 1
    let partial = false
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 }
      else { start = Math.max(0, size - Number(m[2])) }
      partial = true
      if (start > end || start >= size) return { meta, unsatisfiable: true as const, size }
    }
    const [d] = await tx`SELECT substring(data FROM ${start + 1}::int FOR ${end - start + 1}::int) AS chunk FROM attachments WHERE id = ${id}`
    return { meta, chunk: d!.chunk as Buffer, start, end, size, partial, unsatisfiable: false as const }
  })
  if (!found) throw createError({ statusCode: 404, message: 'Fichier introuvable' })
  if (found.unsatisfiable) {
    setResponseHeader(event, 'Content-Range', `bytes */${found.size}`)
    throw createError({ statusCode: 416, message: 'Plage non satisfaisable' })
  }

  const { meta } = found
  const mime = meta.mime as string
  // Affichage direct seulement pour les types sûrs (image raster, audio, PDF, texte brut) ; sinon téléchargement forcé.
  const inline = !forceDownload && (mime.startsWith('image/') || mime.startsWith('audio/') || mime === 'application/pdf' || mime === 'text/plain')
  const ascii = String(meta.name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  setResponseHeaders(event, {
    'Content-Type': mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(found.chunk.length),
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    // Même origine seulement (aperçu PDF dans la page) ; aucun script ni ressource externe dans un fichier servi.
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': mime === 'application/pdf' ? 'frame-ancestors \'self\'' : 'default-src \'none\'; style-src \'unsafe-inline\'; frame-ancestors \'self\'; sandbox',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  if (found.partial) {
    setResponseStatus(event, 206)
    setResponseHeader(event, 'Content-Range', `bytes ${found.start}-${found.end}/${found.size}`)
  }
  return found.chunk
})
