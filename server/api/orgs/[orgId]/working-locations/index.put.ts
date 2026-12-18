import { z } from 'zod'
import { WL_MAX_DAYS } from '../../../../../shared/utils/calendar-settings.ts'

const Body = z.object({
  days: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(WL_MAX_DAYS),
  /** null : effacer le lieu de ces jours. */
  kind: z.enum(['home', 'office', 'other']).nullable(),
  buildingId: z.string().uuid().nullish(),
  label: z.string().trim().max(100).nullish(),
})

// Définit (ou efface) son propre lieu de travail pour une ou plusieurs dates.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const days = [...new Set(b.days)]
  if (days.some(d => Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)) throw createError({ statusCode: 400, message: 'Date invalide.' })
  if (b.kind !== 'office' && b.buildingId) throw createError({ statusCode: 400, message: 'Un bâtiment ne se choisit que pour « Au bureau ».' })
  return withOrg(orgId, async (tx) => {
    if (!(await calendarSettings(tx)).workingLocation) throw createError({ statusCode: 409, message: 'Le lieu de travail n\'est pas activé dans cette organisation.' })
    if (b.kind === null) {
      await tx`DELETE FROM working_locations WHERE user_id = ${user.id} AND day = ANY(${days}::date[])`
      return { ok: true, days: days.length }
    }
    if (b.buildingId) {
      const [bl] = await tx`SELECT id FROM buildings WHERE id = ${b.buildingId}`
      if (!bl) throw createError({ statusCode: 404, message: 'Bâtiment introuvable.' })
    }
    for (const d of days) {
      await tx`INSERT INTO working_locations (org_id, user_id, day, kind, building_id, label)
               VALUES (${orgId}, ${user.id}, ${d}::date, ${b.kind}, ${b.buildingId ?? null}, ${b.label || null})
               ON CONFLICT (org_id, user_id, day) DO UPDATE SET kind = EXCLUDED.kind, building_id = EXCLUDED.building_id, label = EXCLUDED.label, updated_at = now()`
    }
    return { ok: true, days: days.length }
  })
})
