// Retire le message de MES favoris. Sans effet s'il n'y est pas.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE`
    const [m] = await tx`SELECT 1 FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!m) throw createError({ statusCode: 404, message: 'Message introuvable' })
    const removed = await tx`DELETE FROM message_stars WHERE conversation_id = ${convId} AND message_seq = ${seq} AND user_id = ${user.id} RETURNING 1`
    if (removed.length) await bumpRev(tx, convId, seq)
    return { seq, starred: false }
  })
})
