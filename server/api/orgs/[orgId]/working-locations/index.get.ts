import { z } from 'zod'
import { WL_MAX_DAYS } from '../../../../../shared/utils/calendar-settings.ts'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Query = z.object({ from: day, to: day, userIds: z.string().max(4000).default('') })
  .refine(q => q.to >= q.from && (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < WL_MAX_DAYS, { message: `Plage invalide (${WL_MAX_DAYS} jours au maximum).` })

// Lieux de travail déclarés sur une plage de jours (par défaut ceux de la personne connectée). Les personnes qui ne partagent pas
// leur agenda n'apparaissent pas, sauf pour les administrateurs.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const asked = [...new Set(q.userIds.split(',').map(s => s.trim()).filter(Boolean))]
  if (!z.array(z.string().uuid()).max(MAX_INVITEES).safeParse(asked).success) throw createError({ statusCode: 400, message: 'Identifiants de personnes invalides.' })
  const ids = asked.length ? asked : [user.id]
  return withOrg(orgId, async (tx) => {
    const s = await calendarSettings(tx)
    if (!s.workingLocation) return { enabled: false, days: [] }
    const levels = await sharingOf(tx, ids, s)
    const visible = ids.filter(id => id === user.id || role !== 'member' || levels.get(id) !== 'none')
    const rows = visible.length ? await tx`
      SELECT w.user_id, w.day::text AS day, w.kind, w.building_id, w.label, b.name AS building_name, b.code AS building_code
        FROM working_locations w LEFT JOIN buildings b ON b.org_id = w.org_id AND b.id = w.building_id
       WHERE w.user_id = ANY(${visible}::uuid[]) AND w.day BETWEEN ${q.from}::date AND ${q.to}::date
       ORDER BY w.day, w.user_id` : []
    return {
      enabled: true,
      days: rows.map(r => ({ userId: r.user_id as string, day: r.day as string, kind: r.kind as string, buildingId: r.building_id as string | null, buildingName: (r.building_name ?? null) as string | null, label: (r.label ?? null) as string | null })),
    }
  })
})
