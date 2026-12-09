// État « en direct » d'une réunion, interrogé toutes les 4 s par la page d'appel (comme les messages : pas de WebSocket sur Vercel).
// Contient l'enregistrement en cours (que tout participant doit voir) et l'état des salles de groupe.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    const host = isCallHost(call, user.id, role)
    const [rec] = await tx`SELECT id, started_at FROM call_recordings WHERE call_id = ${callId} AND status = 'recording' AND COALESCE(last_chunk_at, started_at) > now() - interval '2 minutes'`
    // Salle d'attente : visible de l'organisateur seulement (noms et heures de demande).
    const waiting = host ? await tx`SELECT a.user_id, u.display_name, a.requested_at FROM call_admissions a JOIN users u ON u.id = a.user_id WHERE a.call_id = ${callId} AND a.status = 'waiting' ORDER BY a.requested_at` : []
    return {
      host,
      settings: { locked: !!call.locked, waitingRoom: !!call.waiting_room, allowScreen: !!call.allow_screen, allowChat: !!call.allow_chat, coHosts: (call.co_hosts ?? []) as string[] },
      waiting: waiting.map(w => ({ id: w.user_id as string, name: w.display_name as string, requestedAt: new Date(w.requested_at).toISOString() })),
      recording: rec ? { id: rec.id as string, startedAt: rec.started_at as string } : null,
      breakouts: await breakoutState(tx, callId, user.id, host),
      ...(await interactiveState(tx, callId, user.id)),
    }
  })
})
