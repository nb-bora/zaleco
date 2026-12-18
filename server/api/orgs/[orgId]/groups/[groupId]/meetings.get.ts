import { z } from 'zod'
import { groupAccess, canSeeGroup } from '../../../../../utils/groups'

const Query = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) })
  .refine(q => new Date(q.to).getTime() > new Date(q.from).getTime() && new Date(q.to).getTime() - new Date(q.from).getTime() <= 62 * 86_400_000, { message: 'Plage invalide (62 jours au maximum).' })

// Réunions rattachées à l'agenda du groupe sur une plage (annulées comprises, pour les afficher barrées). Visible de ceux qui voient le groupe.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'groupId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  return withOrg(orgId, async (tx) => {
    if (!canSeeGroup(await groupAccess(tx, id, user.id, role))) throw createError({ statusCode: 404, message: 'Agenda de groupe introuvable.' })
    const rows = await tx`
      SELECT c.id, c.title, c.scheduled_at, c.duration_min, c.cancelled_at, c.series_id, u.display_name AS organizer
        FROM calls c JOIN users u ON u.id = c.created_by
       WHERE c.group_id = ${id} AND c.scheduled_at >= ${q.from} AND c.scheduled_at < ${q.to}
       ORDER BY c.scheduled_at LIMIT 500`
    return rows.map(r => ({
      id: r.id as string, title: (r.title ?? 'Réunion ZALEKO') as string, scheduledAt: new Date(r.scheduled_at as string).toISOString(),
      durationMin: (r.duration_min ?? 60) as number, cancelled: !!r.cancelled_at, seriesId: (r.series_id ?? null) as string | null, organizer: r.organizer as string,
    }))
  })
})
