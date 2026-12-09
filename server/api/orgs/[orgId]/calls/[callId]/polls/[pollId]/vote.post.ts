// Vote (choix unique, modifiable tant que le sondage est ouvert).
import { z } from 'zod'

const Body = z.object({ position: z.number().int().min(0).max(5) })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const pollId = uuidParam(event, 'pollId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    await assertAdmitted(tx, callId, user.id, isCallHost(c, user.id, role))
    const [poll] = await tx`SELECT status FROM call_polls WHERE id = ${pollId} AND call_id = ${callId}`
    if (!poll) throw createError({ statusCode: 404, message: 'Sondage introuvable.' })
    if (poll.status !== 'open') throw createError({ statusCode: 409, message: 'Ce sondage est clôturé.', data: { code: 'POLL_CLOSED' } })
    const [opt] = await tx`SELECT 1 FROM call_poll_options WHERE poll_id = ${pollId} AND position = ${body.position}`
    if (!opt) throw createError({ statusCode: 400, message: 'Choix inconnu.' })
    await tx`INSERT INTO call_poll_votes (org_id, poll_id, user_id, position) VALUES (${orgId}, ${pollId}, ${user.id}, ${body.position})
             ON CONFLICT (poll_id, user_id) DO UPDATE SET position = EXCLUDED.position, voted_at = now()`
    return { ok: true }
  })
})
