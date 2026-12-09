// Révoque le lien d'abonnement : il répond 404 dès maintenant.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const done = await useDb()`DELETE FROM calendar_feeds WHERE user_id = ${user.id}`
  return { ok: true, revoked: done.count > 0 }
})
