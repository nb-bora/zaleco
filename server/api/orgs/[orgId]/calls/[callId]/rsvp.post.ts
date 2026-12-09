import { z } from 'zod'

const Body = z.object({ rsvp: z.enum(['yes', 'no', 'maybe']) })

// Réponse d'un invité : participe, ne participe pas, peut-être.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user } = await requireMember(event, orgId)
  const { rsvp } = await parseBody(event, Body)
  const r = await withOrg(orgId, tx => tx`UPDATE call_invitees SET rsvp = ${rsvp} WHERE call_id = ${callId} AND user_id = ${user.id} RETURNING rsvp`)
  if (!r.length) throw createError({ statusCode: 404, message: "Vous n'êtes pas invité(e) à cette réunion." })
  return { rsvp }
})
