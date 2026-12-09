import { z } from 'zod'

const Body = z.object({ userId: z.string().uuid(), breakoutId: z.string().uuid().nullable() })

// Déplace une personne d'une salle à l'autre (ou la retire), y compris pendant que les salles sont ouvertes.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur gère les salles de groupe." })
    const target = body.userId.toLowerCase()
    if ((await orgPeople(tx, orgId, [target])).length !== 1) throw createError({ statusCode: 400, message: "Cette personne n'est pas membre de l'organisation." })
    if (body.breakoutId) {
      const [b] = await tx`SELECT 1 FROM call_breakouts WHERE id = ${body.breakoutId} AND call_id = ${callId}`
      if (!b) throw createError({ statusCode: 404, message: 'Salle introuvable.' })
      await tx`INSERT INTO call_breakout_members (org_id, call_id, breakout_id, user_id) VALUES (${orgId}, ${callId}, ${body.breakoutId}, ${target})
               ON CONFLICT (call_id, user_id) DO UPDATE SET breakout_id = EXCLUDED.breakout_id`
    } else {
      await tx`DELETE FROM call_breakout_members WHERE call_id = ${callId} AND user_id = ${target}`
    }
    return breakoutState(tx, callId, user.id, true)
  })
})
