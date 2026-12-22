// Détache un message épinglé (n'importe quel participant). Sans effet s'il ne l'est pas.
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
    await tx`UPDATE messages SET pinned_at = NULL, pinned_by = NULL WHERE conversation_id = ${convId} AND seq = ${seq} AND pinned_at IS NOT NULL`
    return { seq, pins: await loadPins(tx, convId, user.id) }
  })
})
