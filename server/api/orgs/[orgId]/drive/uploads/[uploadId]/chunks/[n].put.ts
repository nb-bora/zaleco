import { DRIVE_CHUNK_BYTES, chunkLength } from '../../../../../../../../shared/utils/drive'

// Reçoit un morceau (octets bruts). Idempotent : renvoyer le même numéro après une coupure ne change rien.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const uploadId = uuidParam(event, 'uploadId')
  const n = Number(getRouterParam(event, 'n'))
  const { user } = await requireMember(event, orgId)
  if (Number(getHeader(event, 'content-length') ?? 0) > DRIVE_CHUNK_BYTES) attachmentError(413, 'CHUNK_TOO_BIG', 'Morceau trop gros.')
  const body = await readRawBody(event, false)
  if (!body?.length) attachmentError(400, 'EMPTY_CHUNK', 'Morceau vide.')

  return withOrg(orgId, async (tx) => {
    const [v] = await tx`SELECT size FROM drive_versions WHERE id = ${uploadId} AND created_by = ${user.id} AND status = 'uploading' FOR UPDATE`
    if (!v) attachmentError(404, 'NO_UPLOAD', 'Cet envoi n\'existe plus. Recommencez.')
    if (body!.length !== chunkLength(Number(v!.size), n)) attachmentError(400, 'BAD_CHUNK', 'Ce morceau n\'a pas la taille attendue.')
    const added = await putChunk(tx, orgId, uploadId, n, body!)
    if (added) await tx`UPDATE drive_versions SET received = received + ${body!.length} WHERE id = ${uploadId}`
    return { ok: true, duplicate: !added }
  })
})
