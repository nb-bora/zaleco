// Annule un envoi en cours et libère la place réservée.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const uploadId = uuidParam(event, 'uploadId')
  const { user } = await requireMember(event, orgId)
  await withOrg(orgId, tx => tx`DELETE FROM drive_versions WHERE id = ${uploadId} AND created_by = ${user.id} AND status = 'uploading'`)
  return { ok: true }
})
