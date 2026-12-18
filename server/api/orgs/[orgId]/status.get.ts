import { z } from 'zod'

const Query = z.object({ userIds: z.string().max(4000).default('') })

// Statut actuel de personnes : absent du bureau, concentration, ou en réunion (sinon null). Les personnes qui ne partagent pas leur
// agenda n'ont pas de statut visible (sauf pour les administrateurs).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const ids = [...new Set(q.userIds.split(',').map(s => s.trim()).filter(Boolean))]
  if (!z.array(z.string().uuid()).max(MAX_INVITEES).safeParse(ids).success) throw createError({ statusCode: 400, message: 'Identifiants de personnes invalides.' })
  if (!ids.length) return []
  return withOrg(orgId, async (tx) => {
    const levels = await sharingOf(tx, ids, await calendarSettings(tx))
    const shown = ids.filter(id => id === user.id || role !== 'member' || levels.get(id) !== 'none')
    const blocks = shown.length ? await tx`
      SELECT DISTINCT ON (user_id) user_id, kind, ends_at, message FROM user_status_blocks
       WHERE user_id = ANY(${shown}::uuid[]) AND starts_at <= now() AND ends_at > now()
       ORDER BY user_id, (kind = 'ooo') DESC, ends_at DESC` : []
    const byUser = new Map(blocks.map(b => [b.user_id as string, b]))
    const free = shown.filter(id => !byUser.has(id))
    const meet = free.length ? await tx`
      SELECT p.uid AS user_id, max(c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute') AS until
        FROM calls c
        JOIN LATERAL (SELECT c.created_by AS uid UNION SELECT i.user_id FROM call_invitees i WHERE i.call_id = c.id) p ON p.uid = ANY(${free}::uuid[])
       WHERE c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.ended_at IS NULL
         AND c.scheduled_at <= now() AND c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' > now()
       GROUP BY p.uid` : []
    const inMeeting = new Map(meet.map(m => [m.user_id as string, m.until as string | Date]))
    return shown.flatMap((id) => {
      const b = byUser.get(id)
      if (b) return [{ userId: id, kind: b.kind as string, until: new Date(b.ends_at as string).toISOString(), message: (b.message ?? null) as string | null }]
      const m = inMeeting.get(id)
      return m ? [{ userId: id, kind: 'meeting', until: new Date(m).toISOString(), message: null }] : []
    })
  })
})
