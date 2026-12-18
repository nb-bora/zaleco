// Supprime un de ses statuts programmés.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'blockId')
  const { user } = await requireMember(event, orgId)
  const rows = await withOrg(orgId, tx => tx`DELETE FROM user_status_blocks WHERE id = ${id} AND user_id = ${user.id} RETURNING id`)
  if (!rows.length) throw createError({ statusCode: 404, message: 'Statut introuvable.' })
  return { ok: true }
})
