// Masque une question : l'organisateur peut masquer toute question, l'auteur la sienne.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const qid = uuidParam(event, 'qid')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    const host = isCallHost(c, user.id, role)
    const [q] = await tx`SELECT user_id FROM call_questions WHERE id = ${qid} AND call_id = ${callId} AND hidden_at IS NULL`
    if (!q) throw createError({ statusCode: 404, message: 'Question introuvable.' })
    if (!host && q.user_id !== user.id) throw createError({ statusCode: 403, message: 'Vous ne pouvez masquer que vos questions.' })
    await tx`UPDATE call_questions SET hidden_at = now() WHERE id = ${qid}`
    return { ok: true }
  })
})
