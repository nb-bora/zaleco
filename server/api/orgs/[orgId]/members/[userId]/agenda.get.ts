import { z } from 'zod'

const MAX_RANGE_MS = 62 * 86_400_000
const Query = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) })
  .refine(q => new Date(q.to).getTime() > new Date(q.from).getTime() && new Date(q.to).getTime() - new Date(q.from).getTime() <= MAX_RANGE_MS, { message: 'Plage invalide (62 jours au maximum).' })

// Agenda d'un autre membre, selon ce qu'il partage : rien (403), libre/occupé seulement, ou tous les détails.
// Les administrateurs voient toujours tout ; chacun voit toujours son propre agenda.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const target = uuidParam(event, 'userId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const from = new Date(q.from)
  const to = new Date(q.to)
  return withOrg(orgId, async (tx) => {
    const [m] = await tx`SELECT 1 AS x FROM memberships WHERE user_id = ${target}`
    if (!m) throw createError({ statusCode: 404, message: 'Membre introuvable.' })
    const level = (await sharingOf(tx, [target], await calendarSettings(tx))).get(target)!
    const admin = role !== 'member' || target === user.id
    if (level === 'none' && !admin) throw createError({ statusCode: 403, message: "Cette personne ne partage pas son agenda.", data: { code: 'AGENDA_NOT_SHARED' } })
    const rows = await tx`
      SELECT c.id, c.title, c.scheduled_at, COALESCE(c.duration_min, 60) AS dur
        FROM calls c
       WHERE c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.scheduled_at < ${to} AND c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' > ${from}
         AND (c.created_by = ${target} OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${target} AND i.rsvp <> 'no'))
       ORDER BY c.scheduled_at LIMIT 500`
    const detail = admin || level === 'all'
    return { level: admin ? 'all' : level, events: rows.map((r) => {
      const start = new Date(r.scheduled_at)
      return { start: start.toISOString(), end: new Date(start.getTime() + Number(r.dur) * 60_000).toISOString(), ...(detail ? { title: (r.title ?? 'Réunion ZALEKO') as string } : {}) }
    }) }
  })
})
