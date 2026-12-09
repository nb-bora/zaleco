// Annule sa propre demande d'entrée tant qu'elle est en attente.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user } = await requireMember(event, orgId)
  await withOrg(orgId, tx => tx`DELETE FROM call_admissions WHERE call_id = ${callId} AND user_id = ${user.id} AND status = 'waiting'`)
  return { ok: true }
})
