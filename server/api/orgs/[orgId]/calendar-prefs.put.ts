import { z } from 'zod'

const Body = z.object({
  margin: z.enum(['none', 'start_later', 'end_earlier']).nullable(),
  autoAdd: z.enum(['all', 'after_response']).nullable(),
  shareLevel: z.enum(['none', 'free_busy', 'all']).nullable(),
  timeInsights: z.boolean().nullable(),
}).partial().refine(b => Object.keys(b).length > 0, { message: 'Rien à modifier.' })

// Préférences d'agenda personnelles. `null` : revenir au réglage de l'organisation.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const s = await calendarSettings(tx)
    if (b.autoAdd === 'all' && s.autoAddLocked) throw createError({ statusCode: 409, message: "Votre organisation impose de répondre avant qu'une invitation entre dans votre agenda.", data: { field: 'autoAdd' } })
    const [cur] = await tx`SELECT * FROM user_calendar_prefs WHERE user_id = ${user.id}`
    const v = (k: keyof typeof b, col: string) => (k in b ? b[k] : (cur?.[col] ?? null)) as string | boolean | null
    await tx`INSERT INTO user_calendar_prefs (org_id, user_id, buffer, auto_add, share_level, time_insights)
             VALUES (${orgId}, ${user.id}, ${v('margin', 'buffer') as string | null}, ${v('autoAdd', 'auto_add') as string | null}, ${v('shareLevel', 'share_level') as string | null}, ${v('timeInsights', 'time_insights') as boolean | null})
             ON CONFLICT (org_id, user_id) DO UPDATE SET buffer = EXCLUDED.buffer, auto_add = EXCLUDED.auto_add, share_level = EXCLUDED.share_level, time_insights = EXCLUDED.time_insights, updated_at = now()`
    return userPrefs(tx, user.id, s)
  })
})
