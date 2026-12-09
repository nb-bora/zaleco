// Lien d'abonnement de l'utilisateur : indique seulement s'il existe (le lien complet n'est jamais relu).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const [f] = await useDb()`SELECT created_at FROM calendar_feeds WHERE user_id = ${user.id}`
  return { active: !!f, createdAt: f ? new Date(f.created_at as string).toISOString() : null }
})
