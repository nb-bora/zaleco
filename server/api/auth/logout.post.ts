export default defineEventHandler(async (event) => {
  const token = getCookie(event, SESSION_COOKIE)
  if (token) await useDb()`UPDATE sessions SET revoked_at = now() WHERE token_hash = ${hashToken(token)} AND revoked_at IS NULL`
  deleteCookie(event, SESSION_COOKIE, { path: '/' })
  return { ok: true }
})
