// Révocation d'un appareil (session). Effet immédiat : la session est vérifiée à chaque requête.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = uuidParam(event, 'id')
  const rows = await useDb()`
    UPDATE sessions SET revoked_at = now()
     WHERE id = ${id} AND user_id = ${user.id} AND revoked_at IS NULL
     RETURNING id`
  if (!rows.length) throw createError({ statusCode: 404, message: 'Session introuvable' })
  await audit(useDb(), { actorId: user.id, action: 'session.revoke', target: id })
  if (id === user.sessionId) deleteCookie(event, SESSION_COOKIE, { path: '/' })
  return { ok: true }
})
