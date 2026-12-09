// Délivre le jeton d'entrée dans la salle, après contrôle d'accès (appartenance à l'organisation, puis à la discussion,
// puis admission : salle d'attente, verrouillage, personnes retirées).
// callId peut être l'identifiant ou le code « abc-defg-hij ».
// Réponse 202 { status: 'waiting' } : la personne attend l'accord de l'organisateur ; le client redemande le jeton.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const ref = String(getRouterParam(event, 'callId') ?? '')
  if (!/^[0-9a-f-]{36}$/.test(ref) && !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(ref)) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
  const { publicUrl } = livekitConfig()
  const result = await withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, ref, user.id)
    const isHost = isCallHost(call, user.id, role)
    assertStarted(call, isHost)
    const admission = await admitToRoom(tx, call, user.id, isHost)
    if (admission === 'admitted') {
      // Présence : une entrée par connexion, fermée par POST /presence/leave (ou à la fin de la réunion).
      await tx`UPDATE call_presence SET left_at = now() WHERE call_id = ${call.id} AND user_id = ${user.id} AND left_at IS NULL`
      await tx`INSERT INTO call_presence (org_id, call_id, user_id) VALUES (${orgId}, ${call.id}, ${user.id})`
    }
    return { call, isHost, admission }
  })
  if (result.admission === 'waiting') {
    setResponseStatus(event, 202)
    return { status: 'waiting' as const }
  }
  const { call, isHost } = result
  return {
    status: 'admitted' as const,
    url: publicUrl,
    token: await roomToken(call.id, user, isHost, policyOf(call)),
    call: toCall(call),
    me: { id: user.id, name: user.displayName, host: isHost },
  }
})
