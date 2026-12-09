// Vote pour une question (ou retrait du vote).
import { z } from 'zod'

const Body = z.object({ on: z.boolean() })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const qid = uuidParam(event, 'qid')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    await assertAdmitted(tx, callId, user.id, isCallHost(c, user.id, role))
    const [q] = await tx`SELECT hidden_at FROM call_questions WHERE id = ${qid} AND call_id = ${callId}`
    if (!q || q.hidden_at) throw createError({ statusCode: 404, message: 'Question introuvable.' })
    if (body.on) await tx`INSERT INTO call_question_votes (org_id, question_id, user_id) VALUES (${orgId}, ${qid}, ${user.id}) ON CONFLICT DO NOTHING`
    else await tx`DELETE FROM call_question_votes WHERE question_id = ${qid} AND user_id = ${user.id}`
    return { ok: true }
  })
})
