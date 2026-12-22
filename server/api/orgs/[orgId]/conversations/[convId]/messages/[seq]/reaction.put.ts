import { z } from 'zod'

// Pose ou remplace MA réaction sur un message (une seule par personne). Renvoie l'état des réactions du message.
const Body = z.object({ emoji: z.string().max(32) })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)
  const { emoji } = await parseBody(event, Body)
  if (!isSingleEmoji(emoji)) throw createError({ statusCode: 400, message: 'Choisissez un seul emoji.', data: { code: 'BAD_EMOJI' } })

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    // Ordre des verrous identique à l'envoi d'un message : la conversation d'abord (sinon interblocage possible).
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE`
    const [msg] = await tx`SELECT seq FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!msg) throw createError({ statusCode: 404, message: 'Message introuvable' })
    const [same] = await tx`SELECT 1 FROM message_reactions WHERE conversation_id = ${convId} AND message_seq = ${seq} AND user_id = ${user.id} AND emoji = ${emoji}`
    if (!same) {
      await tx`
        INSERT INTO message_reactions (org_id, conversation_id, message_seq, user_id, emoji)
        VALUES (${orgId}, ${convId}, ${seq}, ${user.id}, ${emoji})
        ON CONFLICT (conversation_id, message_seq, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, updated_at = now()`
    }
    const rev = same ? Number((await tx`SELECT last_rev FROM conversations WHERE id = ${convId}`)[0]!.last_rev) : await bumpRev(tx, convId, seq)
    const [m] = await withReactions(tx, convId, user.id, [{ seq }])
    return { seq, reactions: m!.reactions, rev }
  })
})
