// Rappels de réunion hors Vercel (serveur Node, développement) : une vérification par minute.
// Sur Vercel il n'y a pas de processus durable : c'est le cron de vercel.json qui appelle /api/cron/meeting-reminders.
export default defineNitroPlugin(() => {
  if (process.env.VERCEL) return
  const g = globalThis as { __zkReminders?: ReturnType<typeof setInterval> }
  if (g.__zkReminders) clearInterval(g.__zkReminders) // rechargement à chaud : pas deux minuteurs
  g.__zkReminders = setInterval(() => {
    if (!useRuntimeConfig().databaseUrl) return
    sendDueReminders().catch((e) => { console.warn('[rappels] échec :', (e as Error).message) })
    releaseUnusedRooms().catch((e) => { console.warn('[salles] libération en échec :', (e as Error).message) })
    sendDailySchedules().catch((e) => { console.warn('[salles] planning quotidien en échec :', (e as Error).message) })
  }, 60_000)
  g.__zkReminders.unref?.()
})
