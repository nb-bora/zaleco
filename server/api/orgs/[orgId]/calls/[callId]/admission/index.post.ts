// Demande à rejoindre après avoir été retiré ou refusé : repasse la personne en attente de l'organisateur.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (isCallHost(call, user.id, role)) return { status: 'admitted' as const }
    if (call.locked) throw createError({ statusCode: 423, message: 'La réunion est verrouillée : l\'organisateur n\'accepte plus de nouveaux participants.', data: { code: 'LOCKED' } })
    await tx`INSERT INTO call_admissions (org_id, call_id, user_id, status) VALUES (${orgId}, ${callId}, ${user.id}, 'waiting')
             ON CONFLICT (call_id, user_id) DO UPDATE SET status = 'waiting', requested_at = now(), decided_at = NULL WHERE call_admissions.status IN ('removed', 'denied')`
    return { status: 'waiting' as const }
  })
})
