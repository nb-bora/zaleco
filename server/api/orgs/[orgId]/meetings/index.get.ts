import { z } from 'zod'
import { bookingsOf } from '../../../../utils/bookings'

const MAX_RANGE_MS = 62 * 86_400_000 // un mois affiché plus une marge pour la semaine de début et de fin

// Deux modes : « scope » (listes à venir / passées) ou « from » + « to » (plage pour le calendrier, bornes incluses au début, exclues à la fin).
const Query = z.object({
  scope: z.enum(['upcoming', 'past']).default('upcoming'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
}).refine(q => (q.from === undefined) === (q.to === undefined), { message: 'from et to vont ensemble.' })
  .refine(q => !q.from || (new Date(q.to!).getTime() > new Date(q.from).getTime() && new Date(q.to!).getTime() - new Date(q.from).getTime() <= MAX_RANGE_MS), { message: 'Plage invalide (62 jours au maximum).' })

// Réunions de l'utilisateur : celles qu'il organise, auxquelles il est invité, ou issues de ses discussions.
//  - upcoming : planifiées, ni annulées ni terminées, pas encore échues (jusqu'à 2 h après la fin prévue : on peut rejoindre en retard) ;
//  - past     : terminées, annulées ou échues, avec le nombre d'enregistrements disponibles ;
//  - from/to  : toutes les réunions planifiées dont le début tombe dans la plage (annulées comprises, pour les afficher barrées).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const ranged = q.from !== undefined

  return withOrg(orgId, async (tx) => {
    const visible = tx`(c.created_by = ${user.id}
      OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id})
      OR (c.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id})))`
    const over = tx`(c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' + interval '2 hours' <= now())`
    const rows = await tx`
      SELECT c.*, u.display_name AS creator_name, (SELECT g.name FROM calendar_groups g WHERE g.id = c.group_id) AS group_name,
             (SELECT json_agg(json_build_object('id', iu.id, 'displayName', iu.display_name, 'rsvp', i.rsvp) ORDER BY iu.display_name)
                FROM call_invitees i JOIN users iu ON iu.id = i.user_id WHERE i.call_id = c.id) AS invitees,
             (SELECT i.rsvp FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id}) AS my_rsvp,
             (SELECT count(*)::int FROM call_recordings r WHERE r.call_id = c.id AND r.status = 'ready' AND r.deleted_at IS NULL) AS recordings
        FROM calls c JOIN users u ON u.id = c.created_by
       WHERE ${visible}
         AND ${ranged
    ? tx`c.scheduled_at IS NOT NULL AND c.scheduled_at >= ${q.from!} AND c.scheduled_at < ${q.to!}`
    : q.scope === 'upcoming'
      ? tx`c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND NOT ${over}`
      : tx`(c.ended_at IS NOT NULL OR c.cancelled_at IS NOT NULL OR (c.scheduled_at IS NOT NULL AND ${over}))`}
       ORDER BY ${ranged || q.scope === 'upcoming' ? tx`c.scheduled_at ASC` : tx`COALESCE(c.scheduled_at, c.created_at) DESC`}
       LIMIT ${ranged ? 500 : q.limit}`
    const booked = await bookingsOf(tx, rows.map(r => r.id as string))
    return rows.map(r => ({
      ...toCall(r),
      bookings: booked.get(r.id) ?? [],
      creatorName: r.creator_name as string,
      groupId: (r.group_id ?? null) as string | null,
      groupName: (r.group_name ?? null) as string | null,
      invitees: (r.invitees ?? []) as { id: string, displayName: string, rsvp: string }[],
      myRsvp: (r.my_rsvp ?? null) as string | null,
      recordings: r.recordings as number,
      mine: r.created_by === user.id,
    }))
  })
})
