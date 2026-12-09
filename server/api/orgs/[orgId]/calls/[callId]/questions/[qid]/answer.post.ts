// Marque une question comme répondue (organisateur) ou la remet en attente.
import { z } from 'zod'

const Body = z.object({ answered: z.boolean() })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const qid = uuidParam(event, 'qid')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut marquer une question comme répondue." })
    const r = await tx`UPDATE call_questions SET answered_at = CASE WHEN ${body.answered}::boolean THEN now() ELSE NULL END WHERE id = ${qid} AND call_id = ${callId} AND hidden_at IS NULL RETURNING id`
    if (!r.length) throw createError({ statusCode: 404, message: 'Question introuvable.' })
    return { ok: true }
  })
})
