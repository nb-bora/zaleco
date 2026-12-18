import { timingSafeEqual } from 'node:crypto'

// Rappels de réunion (15 min avant). À appeler chaque minute par un planificateur (cron Vercel, cron système…) avec
//   Authorization: Bearer <NUXT_CRON_SECRET>
// En local, un plugin Nitro l'exécute lui-même (voir server/plugins/reminders.ts).
export default defineEventHandler(async (event) => {
  // Vercel envoie lui-même « Authorization: Bearer $CRON_SECRET » : on accepte cette variable en plus de NUXT_CRON_SECRET.
  const secret = String(useRuntimeConfig().cronSecret || process.env.CRON_SECRET || '')
  const got = (getHeader(event, 'authorization') ?? '').replace(/^Bearer\s+/i, '')
  const a = Buffer.from(got)
  const b = Buffer.from(secret)
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) throw createError({ statusCode: 401, message: 'Non autorisé' })
  const q = getQuery(event)
  const hour = Number(q.dailyAfterHour)
  const base = appUrl(event)
  return {
    reminders: await sendDueReminders(base),
    released: await releaseUnusedRooms(base),
    daily: await sendDailySchedules(Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 5),
  }
})
