// Délivre le jeton d'entrée dans la salle, après contrôle d'accès (appartenance à l'organisation, puis à la discussion).
// callId peut être l'identifiant ou le code « abc-defg-hij ».
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const ref = String(getRouterParam(event, 'callId') ?? '')
  if (!/^[0-9a-f-]{36}$/.test(ref) && !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(ref)) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
  const { publicUrl } = livekitConfig()
  const call = await withOrg(orgId, tx => loadJoinableCall(tx, ref, user.id))
  const isHost = call.created_by === user.id || role === 'owner' || role === 'admin'
  return {
    url: publicUrl,
    token: await roomToken(call.id, user, isHost),
    call: toCall(call),
    me: { id: user.id, name: user.displayName, host: isHost },
  }
})
