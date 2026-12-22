import { z } from 'zod'

// Supprimer un message :
//  - scope=all : pour tout le monde (auteur uniquement). Le message devient une pierre tombale : le contenu, les pièces jointes
//    et les réactions sont effacés définitivement.
//  - scope=me (défaut) : masqué pour moi seul ; les autres le voient toujours.
const Query = z.object({ scope: z.enum(['me', 'all']).default('me') })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)
  const { scope } = parseQuery(event, Query)
  const mine = await myDeviceIds(user.id)

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE`
    const [m] = await tx`SELECT sender_id, deleted_at FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!m) throw createError({ statusCode: 404, message: 'Message introuvable' })

    if (scope === 'me') {
      const added = await tx`
        INSERT INTO message_hidden (org_id, conversation_id, message_seq, user_id) VALUES (${orgId}, ${convId}, ${seq}, ${user.id})
        ON CONFLICT DO NOTHING RETURNING 1`
      if (added.length) await bumpRev(tx, convId, seq) // mes autres appareils retirent le message au prochain passage
      return { seq, hidden: true }
    }

    if (m.sender_id !== user.id) throw createError({ statusCode: 403, message: 'Vous ne pouvez supprimer pour tous que vos propres messages.', data: { code: 'NOT_AUTHOR' } })
    if (!m.deleted_at) {
      await tx`UPDATE messages SET body = '', ciphertext = NULL, deleted_at = now(), deleted_by = ${user.id}, edited_at = NULL, pinned_at = NULL, pinned_by = NULL WHERE conversation_id = ${convId} AND seq = ${seq}`
      await tx`DELETE FROM attachments WHERE conversation_id = ${convId} AND message_seq = ${seq}`
      await tx`DELETE FROM message_reactions WHERE conversation_id = ${convId} AND message_seq = ${seq}`
      await tx`DELETE FROM message_stars WHERE conversation_id = ${convId} AND message_seq = ${seq}`
      await bumpRev(tx, convId, seq)
      await audit(tx, { orgId, actorId: user.id, action: 'message.delete', target: convId, meta: { seq } })
    }
    const [row] = await tx`SELECT ${messageColumns(tx, user.id)} FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ${convId} AND m.seq = ${seq}`
    return { message: (await hydrateMessages(tx, convId, user.id, [toMessage(row!, mine)]))[0]! }
  })
})
