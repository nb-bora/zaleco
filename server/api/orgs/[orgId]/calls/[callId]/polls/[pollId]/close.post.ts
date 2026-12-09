// Clôture un sondage (organisateur) : les résultats restent visibles.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const pollId = uuidParam(event, 'pollId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut clôturer un sondage." })
    const r = await tx`UPDATE call_polls SET status = 'closed', closed_at = now() WHERE id = ${pollId} AND call_id = ${callId} AND status = 'open' RETURNING id`
    if (!r.length) throw createError({ statusCode: 409, message: 'Ce sondage est déjà clôturé ou introuvable.' })
    return { ok: true }
  })
})
