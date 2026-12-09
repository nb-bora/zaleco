/**
 * Téléversement d'une pièce jointe (corps binaire brut, pas de multipart) vers une conversation.
 * En-têtes : Content-Type (annoncé), x-file-name (encodeURIComponent), x-duration-ms, x-waveform, x-width, x-height.
 * Le fichier reste « en attente » jusqu'à l'envoi du message qui le référence.
 */
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const { user } = await requireMember(event, orgId)

  const declared = Number(getHeader(event, 'content-length'))
  if (Number.isFinite(declared) && declared > MAX_ATTACHMENT_BYTES + 1024)
    attachmentError(413, 'TOO_LARGE', `Fichier trop volumineux (${MAX_ATTACHMENT_BYTES / 1024 / 1024} Mo maximum).`)
  const buf = await readRawBody(event, false)
  if (!buf || !Buffer.isBuffer(buf) || !buf.length) attachmentError(400, 'EMPTY_FILE', 'Aucun fichier reçu.')
  if (buf.length > MAX_ATTACHMENT_BYTES) attachmentError(413, 'TOO_LARGE', `Fichier trop volumineux (${MAX_ATTACHMENT_BYTES / 1024 / 1024} Mo maximum).`)

  let name = getHeader(event, 'x-file-name') ?? ''
  try { name = decodeURIComponent(name) } catch { /* nom brut conservé puis nettoyé */ }
  name = cleanFileName(name)
  const { kind, mime } = classifyUpload(buf, getHeader(event, 'content-type') ?? '', name)

  const duration = kind === 'audio' ? intHeader(event, 'x-duration-ms', 3_600_000) : null
  const waveform = kind === 'audio' ? waveformHeader(event) : null
  const width = kind === 'image' ? intHeader(event, 'x-width', 20000) : null
  const height = kind === 'image' ? intHeader(event, 'x-height', 20000) : null

  const row = await withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    // Fichiers jamais joints à un message : supprimés au bout d'une heure.
    await tx`DELETE FROM attachments WHERE message_seq IS NULL AND created_at < now() - interval '1 hour'`
    const [q] = await tx`
      SELECT count(*) FILTER (WHERE uploader_id = ${user.id} AND created_at > now() - interval '1 hour')::int AS recent,
             coalesce(sum(size), 0)::bigint AS total
        FROM attachments`
    if (q!.recent >= UPLOADS_PER_HOUR) attachmentError(429, 'RATE_LIMIT', 'Trop de fichiers envoyés en peu de temps. Réessayez dans un moment.')
    if (Number(q!.total) + buf.length > ORG_QUOTA_BYTES) attachmentError(507, 'ORG_QUOTA', 'L\'espace de stockage de cette organisation est plein.')
    const [r] = await tx`
      INSERT INTO attachments (org_id, conversation_id, uploader_id, kind, name, mime, size, width, height, duration_ms, waveform, data)
      VALUES (${orgId}, ${convId}, ${user.id}, ${kind}, ${name}, ${mime}, ${buf.length}, ${width}, ${height}, ${duration},
              ${waveform ? tx.array(waveform) : null}::smallint[], ${buf})
      RETURNING id, kind, name, mime, size, width, height, duration_ms, waveform`
    return r!
  })
  setResponseStatus(event, 201)
  return toAttachment(row)
})
