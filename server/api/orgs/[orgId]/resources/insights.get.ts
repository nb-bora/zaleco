import { z } from 'zod'

const DAY = 86_400_000
const Query = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Dernier jour inclus. */
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  buildingId: z.string().uuid().optional(),
  category: z.enum(['conference_room', 'other']).optional(),
  format: z.enum(['json', 'csv']).default('json'),
})

// Statistiques d'usage des ressources sur une période (366 jours au plus), au format JSON ou CSV. Réservé aux administrateurs.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId, ['owner', 'admin'])
  const q = parseQuery(event, Query)
  const from = new Date(`${q.from}T00:00:00Z`)
  const to = new Date(new Date(`${q.to}T00:00:00Z`).getTime() + DAY)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw createError({ statusCode: 400, message: 'Période invalide.' })
  if (to.getTime() - from.getTime() > 366 * DAY) throw createError({ statusCode: 400, message: 'La période ne dépasse pas 366 jours.' })
  const rows = await withOrg(orgId, tx => roomInsights(tx, from, to, { buildingId: q.buildingId, category: q.category }))
  if (q.format === 'csv') {
    setResponseHeaders(event, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="statistiques-salles-${q.from}-${q.to}.csv"`, 'Cache-Control': 'private, no-store' })
    return insightsCsv(rows)
  }
  return rows
})
