import { z } from 'zod'

const Query = z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming'), limit: z.coerce.number().int().min(1).max(100).default(50) })

// Réunions de l'utilisateur : celles qu'il organise, auxquelles il est invité, ou issues de ses discussions.
//  - upcoming : planifiées, ni annulées ni terminées, pas encore échues (jusqu'à 2 h après la fin prévue : on peut rejoindre en retard) ;
//  - past     : terminées, annulées ou échues, avec le nombre d'enregistrements disponibles.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)

  return withOrg(orgId, async (tx) => {
    const visible = tx`(c.created_by = ${user.id}
      OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id})
      OR (c.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id})))`
    const over = tx`(c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' + interval '2 hours' <= now())`
    const rows = await tx`
      SELECT c.*, u.display_name AS creator_name,
             (SELECT json_agg(json_build_object('id', iu.id, 'displayName', iu.display_name, 'rsvp', i.rsvp) ORDER BY iu.display_name)
                FROM call_invitees i JOIN users iu ON iu.id = i.user_id WHERE i.call_id = c.id) AS invitees,
             (SELECT i.rsvp FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id}) AS my_rsvp,
             (SELECT count(*)::int FROM call_recordings r WHERE r.call_id = c.id AND r.status = 'ready' AND r.deleted_at IS NULL) AS recordings
        FROM calls c JOIN users u ON u.id = c.created_by
       WHERE ${visible}
         AND ${q.scope === 'upcoming'
    ? tx`c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND NOT ${over}`
    : tx`(c.ended_at IS NOT NULL OR c.cancelled_at IS NOT NULL OR (c.scheduled_at IS NOT NULL AND ${over}))`}
       ORDER BY ${q.scope === 'upcoming' ? tx`c.scheduled_at ASC` : tx`COALESCE(c.scheduled_at, c.created_at) DESC`}
       LIMIT ${q.limit}`
    return rows.map(r => ({
      ...toCall(r),
      creatorName: r.creator_name as string,
      invitees: (r.invitees ?? []) as { id: string, displayName: string, rsvp: string }[],
      myRsvp: (r.my_rsvp ?? null) as string | null,
      recordings: r.recordings as number,
      mine: r.created_by === user.id,
    }))
  })
})
