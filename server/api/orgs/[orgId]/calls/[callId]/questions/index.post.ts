// Pose une question (tout participant admis). Les questions se votent et l'organisateur y répond.
import { z } from 'zod'

const Body = z.object({ body: z.string().trim().min(1).max(500) })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    await assertAdmitted(tx, callId, user.id, isCallHost(c, user.id, role))
    const [q] = await tx`INSERT INTO call_questions (org_id, call_id, user_id, body) VALUES (${orgId}, ${callId}, ${user.id}, ${body.body}) RETURNING id`
    return { id: q!.id as string }
  })
})
