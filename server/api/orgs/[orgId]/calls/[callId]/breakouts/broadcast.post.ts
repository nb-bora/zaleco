import { z } from 'zod'

const Body = z.object({ message: z.string().trim().min(1).max(300) })

// Message de l'organisateur à toutes les salles ouvertes (les participants l'affichent en bandeau).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const { message } = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur gère les salles de groupe." })
    const r = await tx`UPDATE calls SET breakouts_message = ${message}, breakouts_message_at = now() WHERE id = ${callId} AND breakouts_status = 'open' RETURNING id`
    if (!r.length) throw createError({ statusCode: 409, message: "Les salles ne sont pas ouvertes." })
    return { ok: true }
  })
})
