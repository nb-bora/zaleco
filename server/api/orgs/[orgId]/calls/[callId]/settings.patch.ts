// Réglages de l'hôte : partage d'écran et chat pour les participants. Appliqués aussi aux personnes déjà connectées.
import { z } from 'zod'
import { RoomServiceClient } from 'livekit-server-sdk'

const Body = z.object({ allowScreen: z.boolean().optional(), allowChat: z.boolean().optional() })
  .refine(b => b.allowScreen !== undefined || b.allowChat !== undefined, { message: 'Rien à modifier.' })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)

  const call = await withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut changer ces réglages." })
    if (c.ended_at) throw createError({ statusCode: 409, message: 'La réunion est terminée.' })
    const [u] = await tx`UPDATE calls SET allow_screen = ${body.allowScreen ?? c.allow_screen}, allow_chat = ${body.allowChat ?? c.allow_chat} WHERE id = ${callId} RETURNING *`
    if (!u) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    await audit(tx, { orgId, actorId: user.id, action: 'call.settings', target: callId, meta: body })
    return u
  })

  // Personnes connectées : on applique tout de suite, sans attendre leur prochaine entrée. Les hôtes ne sont jamais restreints.
  const { key, secret, serverUrl } = livekitConfig()
  const present = (await new RoomServiceClient(serverUrl.replace(/^ws/, 'http'), key, secret).listParticipants(callId).catch(() => [])).map(p => p.identity)
  const hosts = await withOrg(orgId, tx => hostIdsOf(tx, call, present))
  const policy = policyOf(call)
  await Promise.all(present.filter(id => !hosts.has(id)).map(id => applyPolicy(callId, id, policy)))
  return { allowScreen: policy.allowScreen, allowChat: policy.allowChat }
})
