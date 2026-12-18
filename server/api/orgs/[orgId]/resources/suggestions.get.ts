import { z } from 'zod'
import { rankBuildings } from '../../../../../shared/utils/calendar-settings.ts'

const Query = z.object({
  /** Jour de la réunion (date locale AAAA-MM-JJ). */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Participants (organisateur compris), séparés par des virgules. */
  userIds: z.string().max(4000).default(''),
})

// Salles suggérées d'après les lieux de travail déclarés ce jour-là : les bâtiments où le plus de participants sont « au bureau »
// passent en premier. Informe seulement : rien n'est réservé. Les personnes qui ne partagent pas leur agenda ne comptent pas
// (sauf pour un administrateur), pour ne pas révéler leur présence par ce biais.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const ids = [...new Set([user.id, ...q.userIds.split(',').map(s => s.trim()).filter(Boolean)])]
  if (!z.array(z.string().uuid()).max(MAX_INVITEES + 1).safeParse(ids).success) throw createError({ statusCode: 400, message: 'Identifiants de personnes invalides.' })
  return withOrg(orgId, async (tx) => {
    const s = await calendarSettings(tx)
    if (!s.workingLocation) return { buildings: [], resourceIds: [] as string[] }
    const levels = await sharingOf(tx, ids, s)
    const counted = ids.filter(id => id === user.id || role !== 'member' || levels.get(id) !== 'none')
    const rows = await tx`SELECT building_id FROM working_locations WHERE user_id = ANY(${counted}::uuid[]) AND day = ${q.day}::date AND kind = 'office' AND building_id IS NOT NULL`
    const counts = new Map<string, number>()
    for (const r of rows) counts.set(r.building_id as string, (counts.get(r.building_id as string) ?? 0) + 1)
    if (!counts.size) return { buildings: [], resourceIds: [] as string[] }
    const bs = await tx`SELECT id, code, name FROM buildings WHERE id = ANY(${[...counts.keys()]}::uuid[])`
    const ranked = rankBuildings(counts, new Map(bs.map(b => [b.id as string, { code: b.code as string, name: (b.name ?? null) as string | null }])))
    const order = ranked.map(b => b.buildingId)
    const res = await tx`SELECT id, building_id FROM resources WHERE building_id = ANY(${order}::uuid[]) ORDER BY id`
    const resourceIds = [...res].sort((a, b) => order.indexOf(a.building_id as string) - order.indexOf(b.building_id as string)).map(r => r.id as string)
    return { buildings: ranked.map(b => ({ buildingId: b.buildingId, code: b.code, name: b.name, people: b.people })), resourceIds }
  })
})
