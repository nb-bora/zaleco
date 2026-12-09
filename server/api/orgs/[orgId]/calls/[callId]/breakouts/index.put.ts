import { z } from 'zod'

const Body = z.object({
  selfSelect: z.boolean().default(false),
  rooms: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    memberIds: z.array(z.string().uuid()).max(200).default([]),
  })).min(1, 'Créez au moins une salle.').max(MAX_BREAKOUTS),
})

// Définit les salles de groupe et leurs participants (organisateur / administrateur). Impossible pendant que les salles sont ouvertes :
// pour déplacer quelqu'un à ce moment-là, on utilise « assign ».
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)

  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur gère les salles de groupe." })
    await settleBreakouts(tx, callId)
    const [cur] = await tx`SELECT breakouts_status FROM calls WHERE id = ${callId} FOR UPDATE`
    if (cur!.breakouts_status === 'open') throw createError({ statusCode: 409, message: 'Les salles sont ouvertes : fermez-les avant de les redéfinir.' })

    const all = body.rooms.flatMap(r => r.memberIds.map(s => s.toLowerCase()))
    if (new Set(all).size !== all.length) throw createError({ statusCode: 400, message: 'Une personne ne peut être que dans une seule salle.' })
    const people = await orgPeople(tx, orgId, all)
    if (people.length !== all.length) throw createError({ statusCode: 400, message: "Un participant n'est pas membre de l'organisation." })

    await tx`DELETE FROM call_breakouts WHERE call_id = ${callId}` // cascade : affectations
    for (const [i, r] of body.rooms.entries()) {
      const [b] = await tx`INSERT INTO call_breakouts (org_id, call_id, position, name) VALUES (${orgId}, ${callId}, ${i + 1}, ${r.name}) RETURNING id`
      if (r.memberIds.length)
        await tx`INSERT INTO call_breakout_members ${tx(r.memberIds.map(uid => ({ org_id: orgId, call_id: callId, breakout_id: b!.id, user_id: uid.toLowerCase() })))}`
    }
    await tx`UPDATE calls SET breakouts_status = 'draft', breakouts_self_select = ${body.selfSelect}, breakouts_closing_at = NULL WHERE id = ${callId}`
    await audit(tx, { orgId, actorId: user.id, action: 'breakouts.defined', target: callId, meta: { rooms: body.rooms.length } })
    return breakoutState(tx, callId, user.id, true)
  })
})
