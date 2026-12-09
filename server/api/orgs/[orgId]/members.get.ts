export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId)
  const rows = await useDb()`
    SELECT u.id, u.display_name, u.email, m.role, m.created_at, a.updated_at AS avatar_at
      FROM memberships m JOIN users u ON u.id = m.user_id
      LEFT JOIN user_avatars a ON a.user_id = u.id
     WHERE m.org_id = ${orgId}
     ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name`
  return rows.map(r => ({ id: r.id, displayName: r.display_name, email: r.email, role: r.role, joinedAt: r.created_at, avatarUrl: avatarUrl(r.id, r.avatar_at) }))
})
