import { z } from 'zod'
import { DEFAULT_DURATION_MIN } from '../../../../../utils/meetings'
import { managersOf } from '../../../../../utils/bookings'

const MAX_RANGE_MS = 62 * 86_400_000
const Query = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) })
  .refine(q => new Date(q.to).getTime() > new Date(q.from).getTime() && new Date(q.to).getTime() - new Date(q.from).getTime() <= MAX_RANGE_MS, { message: 'Plage invalide (62 jours au maximum).' })

// Occupation d'une ressource sur une plage. Niveau « libre / occupé » : on ne voit que les créneaux pris ; niveau « détails » : aussi le titre
// et l'organisateur. Les administrateurs et gestionnaires voient toujours les détails, ainsi que les demandes en attente.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'resourceId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  return withOrg(orgId, async (tx) => {
    const [r] = await tx`SELECT share_level FROM resources WHERE id = ${id}`
    if (!r) throw createError({ statusCode: 404, message: 'Ressource introuvable.' })
    const managers = await managersOf(tx, orgId, id, false)
    const privileged = role !== 'member' || managers.some(m => m.id === user.id)
    const from = new Date(q.from)
    const to = new Date(q.to)
    const rows = await tx`
      SELECT cr.id, cr.status, c.id AS call_id, c.title, c.scheduled_at, COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) AS dur, u.display_name
        FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id JOIN users u ON u.id = c.created_by
       WHERE cr.resource_id = ${id} AND cr.status IN ('accepted', 'pending') AND c.cancelled_at IS NULL AND c.scheduled_at IS NOT NULL
         AND c.scheduled_at < ${to} AND c.scheduled_at + COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) * interval '1 minute' > ${from}
       ORDER BY c.scheduled_at LIMIT 500`
    const detail = privileged || r.share_level === 'details'
    return rows.filter(b => privileged || b.status === 'accepted').map(b => ({
      id: b.id as string, status: b.status as string, start: new Date(b.scheduled_at).toISOString(),
      end: new Date(new Date(b.scheduled_at).getTime() + Number(b.dur) * 60_000).toISOString(),
      ...(detail ? { title: (b.title ?? 'Réunion ZALEKO') as string, organizer: b.display_name as string } : {}),
    }))
  })
})
