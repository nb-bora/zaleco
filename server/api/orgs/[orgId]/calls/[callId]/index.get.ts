import { RoomServiceClient } from 'livekit-server-sdk'

// Aperçu avant d'entrer : titre, et qui est déjà dans la salle (comme la salle d'attente de Google Meet).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const ref = String(getRouterParam(event, 'callId') ?? '')
  if (!/^[0-9a-f-]{36}$/.test(ref) && !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(ref)) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
  const call = await withOrg(orgId, tx => loadJoinableCall(tx, ref, user.id))
  let inside: string[] = []
  try {
    const { key, secret, serverUrl } = livekitConfig()
    const list = await new RoomServiceClient(serverUrl.replace(/^ws/, 'http'), key, secret).listParticipants(call.id)
    inside = list.map(p => p.name || 'Participant')
  } catch { /* salle pas encore créée = personne dedans */ }
  return { call: toCall(call), inside }
})
