// Ajoute le message à MES favoris (privé). Sans effet s'il y est déjà.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE` // la conversation d'abord, comme partout
    const [m] = await tx`SELECT deleted_at FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!m) throw createError({ statusCode: 404, message: 'Message introuvable' })
    if (m.deleted_at) throw createError({ statusCode: 409, message: 'Ce message a été supprimé.', data: { code: 'MESSAGE_DELETED' } })
    const added = await tx`
      INSERT INTO message_stars (org_id, conversation_id, message_seq, user_id) VALUES (${orgId}, ${convId}, ${seq}, ${user.id})
      ON CONFLICT DO NOTHING RETURNING 1`
    if (added.length) await bumpRev(tx, convId, seq) // mes autres appareils le voient au prochain passage
    return { seq, starred: true }
  })
})
