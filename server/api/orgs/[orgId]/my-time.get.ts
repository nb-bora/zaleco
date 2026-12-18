import { z } from 'zod'
import { addDays, weekdayIndex } from '../../../../shared/utils/calendar.ts'
import { zonedParts } from '../../../../shared/utils/timezone.ts'

const MAX_RANGE_MS = 92 * 86_400_000
const Query = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) })
  .refine(q => new Date(q.to).getTime() > new Date(q.from).getTime() && new Date(q.to).getTime() - new Date(q.from).getTime() <= MAX_RANGE_MS, { message: 'Plage invalide (92 jours au maximum).' })

// « Time insights » : temps passé en réunion par semaine (réunions que j'organise ou auxquelles je n'ai pas répondu « non »).
// Personnel : ni l'organisation ni les autres membres ne voient ces chiffres. Désactivable par l'organisation et par chacun.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const from = new Date(q.from)
  const to = new Date(q.to)
  return withOrg(orgId, async (tx) => {
    const prefs = await userPrefs(tx, user.id)
    if (!prefs.timeInsights) return { enabled: false as const }
    const rows = await tx`
      SELECT c.scheduled_at, COALESCE(c.duration_min, 60) AS dur
        FROM calls c
       WHERE c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.scheduled_at >= ${from} AND c.scheduled_at < ${to}
         AND (c.created_by = ${user.id} OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id} AND i.rsvp <> 'no'))`
    const weeks = new Map<string, { minutes: number, meetings: number }>()
    for (const r of rows) {
      const day = zonedParts(new Date(r.scheduled_at), user.timezone).date
      const monday = addDays(day, -weekdayIndex(day))
      const w = weeks.get(monday) ?? { minutes: 0, meetings: 0 }
      w.minutes += Number(r.dur); w.meetings++
      weeks.set(monday, w)
    }
    const list = [...weeks].sort(([a], [b]) => a.localeCompare(b)).map(([start, w]) => ({ start, hours: Math.round(w.minutes / 6) / 10, meetings: w.meetings }))
    return { enabled: true as const, weeks: list, totalHours: Math.round(list.reduce((a, w) => a + w.hours, 0) * 10) / 10, totalMeetings: list.reduce((a, w) => a + w.meetings, 0) }
  })
})
