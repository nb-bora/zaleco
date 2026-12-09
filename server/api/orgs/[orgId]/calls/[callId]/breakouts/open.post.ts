import { z } from 'zod'

const Body = z.object({ durationMin: z.number().int().min(1).max(240).optional() })

// Ouvre les salles : les personnes assignées sont invitées à les rejoindre. Une durée facultative programme la fermeture.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur gère les salles de groupe." })
    await settleBreakouts(tx, callId)
    const [c] = await tx`SELECT breakouts_status FROM calls WHERE id = ${callId} FOR UPDATE`
    if (c!.breakouts_status === 'open') throw createError({ statusCode: 409, message: 'Les salles sont déjà ouvertes.' })
    const [{ n }] = await tx`SELECT count(*)::int AS n FROM call_breakouts WHERE call_id = ${callId}` as unknown as [{ n: number }]
    if (!n) throw createError({ statusCode: 409, message: "Définissez d'abord les salles." })
    await tx`UPDATE calls SET breakouts_status = 'open', breakouts_message = NULL, breakouts_message_at = NULL,
                    breakouts_closing_at = ${body.durationMin ? new Date(Date.now() + body.durationMin * 60_000) : null} WHERE id = ${callId}`
    await audit(tx, { orgId, actorId: user.id, action: 'breakouts.opened', target: callId })
    return breakoutState(tx, callId, user.id, true)
  })
})
