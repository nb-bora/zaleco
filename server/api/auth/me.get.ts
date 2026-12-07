export default defineEventHandler(async (event) => {
  const user = await requireUser(event, { allowUnverified: true })
  const orgs = await useDb()`
    SELECT o.id, o.name, o.kind, m.role,
           (SELECT count(*)::int FROM memberships x WHERE x.org_id = o.id) AS member_count
      FROM memberships m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = ${user.id}
     ORDER BY o.kind = 'personal' DESC, o.created_at`
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName, emailVerified: user.emailVerified },
    orgs: orgs.map(o => ({ id: o.id, name: o.name, kind: o.kind, role: o.role, memberCount: o.member_count })),
  }
})
