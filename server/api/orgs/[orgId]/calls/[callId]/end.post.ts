// Termine la réunion pour tout le monde (organisateur ou administrateur) et ferme la salle.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const ended = await withOrg(orgId, async (tx) => {
    const [c] = await tx`SELECT created_by, co_hosts, ended_at FROM calls WHERE id = ${callId}`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur ou un co-organisateur peut terminer la réunion." })
    if (!c.ended_at) {
      await tx`UPDATE calls SET ended_at = now() WHERE id = ${callId}`
      // Un enregistrement encore ouvert est clos avec la réunion (les morceaux reçus restent lisibles).
      await tx`UPDATE call_presence SET left_at = now() WHERE call_id = ${callId} AND left_at IS NULL`
      await tx`UPDATE call_recordings SET status = CASE WHEN chunk_count > 0 THEN 'ready' ELSE 'failed' END, stopped_at = now() WHERE call_id = ${callId} AND status = 'recording'`
      await audit(tx, { orgId, actorId: user.id, action: 'call.ended', target: callId })
    }
    return true
  })
  await closeRoom(callId)
  // Les salles de groupe se ferment avec la réunion principale.
  await withOrg(orgId, tx => closeBreakoutRooms(tx, callId)).catch(() => {})
  return { ok: ended }
})
