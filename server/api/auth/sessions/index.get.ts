export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const rows = await useDb()`
    SELECT id, user_agent, ip, created_at, last_seen_at
      FROM sessions
     WHERE user_id = ${user.id} AND revoked_at IS NULL AND expires_at > now()
     ORDER BY last_seen_at DESC`
  return rows.map(r => ({
    id: r.id,
    userAgent: r.user_agent,
    ip: r.ip,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    current: r.id === user.sessionId,
  }))
})
