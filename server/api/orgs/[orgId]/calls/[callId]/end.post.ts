// Termine la réunion pour tout le monde (organisateur ou administrateur) et ferme la salle.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const ended = await withOrg(orgId, async (tx) => {
    const [c] = await tx`SELECT created_by, ended_at FROM calls WHERE id = ${callId}`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    if (c.created_by !== user.id && role === 'member') throw createError({ statusCode: 403, message: 'Seul l\'organisateur peut terminer la réunion.' })
    if (!c.ended_at) {
      await tx`UPDATE calls SET ended_at = now() WHERE id = ${callId}`
      await audit(tx, { orgId, actorId: user.id, action: 'call.ended', target: callId })
    }
    return true
  })
  await closeRoom(callId)
  return { ok: ended }
})
