// Désigne les co-organisateurs (membres de l'organisation). Seuls l'organisateur, un propriétaire ou un administrateur le font.
// Un co-organisateur peut modérer, répondre aux questions, lancer des sondages et terminer la réunion.
import { z } from 'zod'

const Body = z.object({ userIds: z.array(z.string().uuid()).max(10) })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    const manager = c.created_by === user.id || role === 'owner' || role === 'admin'
    if (!manager) throw createError({ statusCode: 403, message: "Seul l'organisateur ou un administrateur peut désigner des co-organisateurs." })
    if (c.ended_at) throw createError({ statusCode: 409, message: 'La réunion est terminée.' })
    const ids = [...new Set(body.userIds)].filter(id => id !== c.created_by)
    if (ids.length) {
      const members = await tx`SELECT user_id FROM memberships WHERE org_id = ${orgId} AND user_id = ANY(${ids}::uuid[])`
      if (members.length !== ids.length) throw createError({ statusCode: 400, message: "Seuls les membres de l'organisation peuvent être co-organisateurs." })
    }
    await tx`UPDATE calls SET co_hosts = ${ids}::uuid[] WHERE id = ${callId}`
    await audit(tx, { orgId, actorId: user.id, action: 'call.cohosts', target: callId, meta: { count: ids.length } })
    return { coHosts: ids }
  })
})
