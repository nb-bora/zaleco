// Agendas de groupe visibles par la personne : ceux dont elle est membre, ceux ouverts à toute l'organisation (et tous, pour un administrateur).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const admin = role !== 'member'
  const rows = await withOrg(orgId, tx => tx`
    SELECT g.id, g.name, g.description, g.timezone, g.visibility, g.created_by,
           (SELECT count(*)::int FROM calendar_group_members m WHERE m.group_id = g.id) AS member_count,
           (SELECT m.role FROM calendar_group_members m WHERE m.group_id = g.id AND m.user_id = ${user.id}) AS my_role
      FROM calendar_groups g
     WHERE ${admin} OR g.visibility = 'org' OR EXISTS (SELECT 1 FROM calendar_group_members m WHERE m.group_id = g.id AND m.user_id = ${user.id})
     ORDER BY lower(g.name)`)
  return rows.map(r => ({
    id: r.id as string, name: r.name as string, description: (r.description ?? null) as string | null, timezone: r.timezone as string,
    visibility: r.visibility as string, memberCount: r.member_count as number, myRole: (r.my_role ?? null) as string | null,
    canManage: admin || r.my_role === 'manager', canAdd: admin || !!r.my_role,
  }))
})
