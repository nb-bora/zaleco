import { z } from 'zod'
import { decideBooking, mailNotices, type Notice } from '../../../../../utils/bookings'

const Body = z.object({
  decision: z.enum(['accept', 'decline']),
  reason: z.string().trim().max(300).nullish().transform(v => v || null),
  /** « series » : toutes les dates en attente de la même série pour cette ressource (les dates en conflit sont refusées). */
  scope: z.enum(['occurrence', 'series']).default('occurrence'),
})

// Accepte ou refuse une demande de réservation. L'organisateur est prévenu.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const bookingId = uuidParam(event, 'bookingId')
  const { user, role } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const notices: Notice[] = []
  const out = await withOrg(orgId, async (tx) => {
    const me = await personById(tx, user.id)
    const r = await decideBooking(tx, orgId, me, role, bookingId, b.decision, b.reason, b.scope, notices)
    await audit(tx, { orgId, actorId: user.id, action: b.decision === 'accept' ? 'booking.accepted' : 'booking.declined', target: bookingId, meta: r })
    return r
  })
  mailNotices(event, notices)
  return out
})
