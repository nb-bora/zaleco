// Ferme la présence de la personne connectée (appelé à la sortie de la salle).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user } = await requireMember(event, orgId)
  await withOrg(orgId, tx => tx`UPDATE call_presence SET left_at = now() WHERE call_id = ${callId} AND user_id = ${user.id} AND left_at IS NULL`)
  return { ok: true }
})
