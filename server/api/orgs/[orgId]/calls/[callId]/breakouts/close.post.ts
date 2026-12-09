import { z } from 'zod'

const Body = z.object({ graceSec: z.number().int().min(0).max(300).default(60) })

// Ferme les salles après un compte à rebours (60 s par défaut) : tout le monde revient alors dans la salle principale.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const { graceSec } = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur gère les salles de groupe." })
    const r = await tx`UPDATE calls SET breakouts_closing_at = now() + ${graceSec} * interval '1 second' WHERE id = ${callId} AND breakouts_status = 'open' RETURNING id`
    if (!r.length) throw createError({ statusCode: 409, message: "Les salles ne sont pas ouvertes." })
    await audit(tx, { orgId, actorId: user.id, action: 'breakouts.closing', target: callId })
    return breakoutState(tx, callId, user.id, true)
  })
})
