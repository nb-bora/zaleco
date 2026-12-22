import { MAX_PINNED_MESSAGES } from '../../../../../../../../shared/utils/messages.ts'

// Épingle un message pour tous les participants (MAX_PINNED_MESSAGES au plus). Sans effet s'il l'est déjà.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE` // la conversation d'abord, comme partout (et sérialise le décompte)
    const [m] = await tx`SELECT deleted_at, pinned_at FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!m) throw createError({ statusCode: 404, message: 'Message introuvable' })
    if (m.deleted_at) throw createError({ statusCode: 409, message: 'Ce message a été supprimé.', data: { code: 'MESSAGE_DELETED' } })
    if (!m.pinned_at) {
      const [{ n }] = await tx`SELECT count(*)::int AS n FROM messages WHERE conversation_id = ${convId} AND pinned_at IS NOT NULL` as [{ n: number }]
      if (n >= MAX_PINNED_MESSAGES)
        throw createError({ statusCode: 409, message: `Vous pouvez épingler ${MAX_PINNED_MESSAGES} messages au plus. Détachez-en un d'abord.`, data: { code: 'TOO_MANY_PINS' } })
      await tx`UPDATE messages SET pinned_at = now(), pinned_by = ${user.id} WHERE conversation_id = ${convId} AND seq = ${seq}`
    }
    return { seq, pins: await loadPins(tx, convId, user.id) }
  })
})
