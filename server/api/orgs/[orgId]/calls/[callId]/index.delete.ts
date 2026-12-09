// Annule une réunion planifiée (organisateur ou administrateur). Les invités reçoivent une annulation qui retire l'événement de leur agenda.
// Une réunion déjà commencée se termine par « Terminer pour tous » (end), pas par une annulation.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)

  const out = await withOrg(orgId, async (tx) => {
    const [c] = await tx`SELECT * FROM calls WHERE id = ${callId} FOR UPDATE`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut annuler la réunion." })
    if (!c.scheduled_at) throw createError({ statusCode: 400, message: 'Seules les réunions planifiées peuvent être annulées.' })
    if (c.ended_at || c.cancelled_at) return null
    await tx`UPDATE calls SET cancelled_at = now() WHERE id = ${callId}`
    const invitees = await tx`SELECT user_id FROM call_invitees WHERE call_id = ${callId}`
    const who = await orgPeople(tx, orgId, invitees.map(r => r.user_id as string))
    const organizer = await personById(tx, c.created_by)
    await audit(tx, { orgId, actorId: user.id, action: 'call.cancelled', target: callId })
    return { call: c as unknown as MeetingRow, who, organizer }
  })
  if (out) mailInvitees(event, out.call, out.organizer, out.who, 'cancel')
  await closeRoom(callId)
  return { ok: true }
})
