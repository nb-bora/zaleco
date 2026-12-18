import { z } from 'zod'
import { bannerVisible, DEFAULT_BANNER_TEXT } from '../../../../../shared/utils/calendar-settings.ts'

const Query = z.object({ today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })

// Faut-il rappeler à la personne de renseigner son lieu de travail aujourd'hui ? `today` : la date du jour dans son fuseau.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const { today } = parseQuery(event, Query)
  return withOrg(orgId, async (tx) => {
    const s = await calendarSettings(tx)
    if (!s.workingLocation) return { show: false }
    const [has] = await tx`SELECT 1 FROM working_locations WHERE user_id = ${user.id} AND day = ${today}::date`
    const [p] = await tx`SELECT wl_dismissed_at FROM user_calendar_prefs WHERE user_id = ${user.id}`
    const show = bannerVisible({ enabled: true, mode: s.wlBanner, repeatDays: s.wlRepeatDays, hasToday: !!has, dismissedAt: p?.wl_dismissed_at ? new Date(p.wl_dismissed_at as string) : null, now: new Date() })
    return { show, text: s.wlBannerText ?? DEFAULT_BANNER_TEXT, mode: s.wlBanner }
  })
})
