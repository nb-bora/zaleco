// Retire MA réaction sur un message (sans effet si je n'en avais pas).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    // Ordre des verrous identique à l'envoi d'un message : la conversation d'abord (sinon interblocage possible).
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE`
    const [msg] = await tx`SELECT seq FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!msg) throw createError({ statusCode: 404, message: 'Message introuvable' })
    const gone = await tx`DELETE FROM message_reactions WHERE conversation_id = ${convId} AND message_seq = ${seq} AND user_id = ${user.id} RETURNING 1`
    const rev = gone.length ? await bumpRev(tx, convId, seq) : Number((await tx`SELECT last_rev FROM conversations WHERE id = ${convId}`)[0]!.last_rev)
    const [m] = await withReactions(tx, convId, user.id, [{ seq }])
    return { seq, reactions: m!.reactions, rev }
  })
})
