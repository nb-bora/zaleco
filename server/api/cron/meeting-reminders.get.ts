import { timingSafeEqual } from 'node:crypto'

// Rappels de réunion (15 min avant). À appeler chaque minute par un planificateur (cron Vercel, cron système…) avec
//   Authorization: Bearer <NUXT_CRON_SECRET>
// En local, un plugin Nitro l'exécute lui-même (voir server/plugins/reminders.ts).
export default defineEventHandler(async (event) => {
  const secret = String(useRuntimeConfig().cronSecret ?? '')
  const got = (getHeader(event, 'authorization') ?? '').replace(/^Bearer\s+/i, '')
  const a = Buffer.from(got)
  const b = Buffer.from(secret)
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) throw createError({ statusCode: 401, message: 'Non autorisé' })
  return { reminders: await sendDueReminders(appUrl(event)) }
})
