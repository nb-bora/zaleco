// Lecture d'un enregistrement avec prise en charge des requêtes Range (le lecteur vidéo peut avancer, reprendre).
// Les morceaux sont lus dans la base à la demande : jamais le fichier entier en mémoire.
const WINDOW = 6 * 1024 * 1024

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const recId = uuidParam(event, 'recId')
  const { user, role } = await requireMember(event, orgId)

  const found = await withOrg(orgId, async (tx) => {
    const [r] = await tx`SELECT r.*, c.created_by, c.conversation_id, c.id AS the_call_id, c.title FROM call_recordings r JOIN calls c ON c.id = r.call_id
                          WHERE r.id = ${recId} AND r.deleted_at IS NULL AND r.status = 'ready'`
    if (!r || !(await canViewCall(tx, { id: r.the_call_id, created_by: r.created_by, conversation_id: r.conversation_id }, user.id, role))) throw createError({ statusCode: 404, message: 'Enregistrement introuvable.' })
    const sizes = (await tx`SELECT n, octet_length(data) AS len FROM call_recording_chunks WHERE recording_id = ${recId} AND n < ${r.chunk_count} ORDER BY n`).map(s => Number(s.len))
    return { mime: r.mime as string, title: (r.title as string | null) ?? 'reunion', sizes }
  })
  const total = found.sizes.reduce((a, b) => a + b, 0)
  if (!total) throw createError({ statusCode: 404, message: 'Enregistrement vide.' })

  let start = 0
  let end = Math.min(total - 1, WINDOW - 1)
  let partial = false
  const m = /^bytes=(\d*)-(\d*)$/.exec(getHeader(event, 'range') ?? '')
  if (m && (m[1] || m[2])) {
    partial = true
    if (!m[1]) { start = Math.max(0, total - Number(m[2])); end = total - 1 } // « derniers N octets »
    else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1 }
    if (start > end || start >= total) { setResponseHeader(event, 'Content-Range', `bytes */${total}`); throw createError({ statusCode: 416, message: 'Plage invalide.' }) }
    end = Math.min(end, start + WINDOW - 1)
  }

  // Morceaux couvrant [start, end].
  let offset = 0
  let first = -1
  let last = -1
  let firstOffset = 0
  for (const [i, len] of found.sizes.entries()) {
    if (first < 0 && start < offset + len) { first = i; firstOffset = offset }
    if (end < offset + len) { last = i; break }
    offset += len
  }
  if (last < 0) last = found.sizes.length - 1
  const parts = await withOrg(orgId, tx => tx`SELECT data FROM call_recording_chunks WHERE recording_id = ${recId} AND n BETWEEN ${first} AND ${last} ORDER BY n`)
  const buf = Buffer.concat(parts.map(p => p.data as Buffer)).subarray(start - firstOffset, end - firstOffset + 1)

  const q = getQuery(event)
  const name = `${String(found.title).replace(/[^\w.-]+/g, '-').slice(0, 60)}.webm`
  setResponseHeaders(event, {
    'Content-Type': found.mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(buf.length),
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    ...(q.download ? { 'Content-Disposition': `attachment; filename="${name}"` } : {}),
  })
  if (partial) { setResponseStatus(event, 206); setResponseHeader(event, 'Content-Range', `bytes ${start}-${end}/${total}`) }
  return send(event, buf)
})
