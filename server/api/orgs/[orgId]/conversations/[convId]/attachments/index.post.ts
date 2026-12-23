/**
 * Téléversement d'une pièce jointe (corps binaire brut, pas de multipart) vers une conversation.
 * En-têtes : Content-Type (annoncé), x-file-name (encodeURIComponent), x-duration-ms, x-waveform, x-width, x-height.
 * Le fichier reste « en attente » jusqu'à l'envoi du message qui le référence.
 *
 * Conversation chiffrée de bout en bout : le navigateur envoie un blob DÉJÀ chiffré (en-tête x-encrypted: 1). Le serveur
 * ne le lit pas, ne connaît ni son nom, ni son type, ni ses dimensions (tout cela est dans le message chiffré) ; il refuse
 * en revanche un fichier en clair dans une telle conversation, et un blob « chiffré » dans une conversation ordinaire.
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

  const encrypted = getHeader(event, 'x-encrypted') === '1'
  let name = 'fichier-chiffre'
  let kind: AttachmentKind = 'file'
  let mime = 'application/octet-stream'
  if (encrypted) {
    if (buf.length < 17) attachmentError(400, 'BAD_ENCRYPTED_FILE', 'Fichier chiffré invalide.') // au moins l'étiquette GCM (16 octets) + 1 octet
  } else {
    let raw = getHeader(event, 'x-file-name') ?? ''
    try { raw = decodeURIComponent(raw) } catch { /* nom brut conservé puis nettoyé */ }
    name = cleanFileName(raw)
    ;({ kind, mime } = classifyUpload(buf, getHeader(event, 'content-type') ?? '', name))
  }

  // Un blob chiffré ne révèle rien : ni durée, ni forme d'onde, ni dimensions côté serveur.
  const duration = kind === 'audio' ? intHeader(event, 'x-duration-ms', 3_600_000) : null
  const waveform = kind === 'audio' ? waveformHeader(event) : null
  const width = kind === 'image' ? intHeader(event, 'x-width', 20000) : null
  const height = kind === 'image' ? intHeader(event, 'x-height', 20000) : null

  const row = await withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    const [cv] = await tx`SELECT e2ee FROM conversations WHERE id = ${convId}`
    if (cv!.e2ee && !encrypted) attachmentError(400, 'E2EE_REQUIRED', 'Cette conversation est chiffrée de bout en bout : le fichier doit être chiffré avant l\'envoi.')
    if (!cv!.e2ee && encrypted) attachmentError(400, 'NOT_E2EE', 'Cette conversation n\'est pas chiffrée de bout en bout.')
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
