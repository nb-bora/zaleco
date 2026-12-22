export default defineEventHandler(async (event) => {
  const user = await requireUser(event, { allowUnverified: true })
  const orgs = await useDb()`
    SELECT o.id, o.name, o.kind, m.role,
           (SELECT count(*)::int FROM memberships x WHERE x.org_id = o.id) AS member_count
      FROM memberships m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = ${user.id}
     ORDER BY o.kind = 'personal' DESC, o.created_at`
  const [av] = await useDb()`SELECT updated_at FROM user_avatars WHERE user_id = ${user.id}`
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName, emailVerified: user.emailVerified, timezone: user.timezone, sharePresence: user.sharePresence, shareReceipts: user.shareReceipts, avatarUrl: avatarUrl(user.id, av?.updated_at) },
    orgs: orgs.map(o => ({ id: o.id, name: o.name, kind: o.kind, role: o.role, memberCount: o.member_count })),
  }
})
