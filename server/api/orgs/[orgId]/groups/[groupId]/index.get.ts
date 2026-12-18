import { groupAccess, canSeeGroup } from '../../../../../utils/groups'

// Détail d'un agenda de groupe, avec ses membres.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'groupId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const a = await groupAccess(tx, id, user.id, role)
    if (!canSeeGroup(a)) throw createError({ statusCode: 404, message: 'Agenda de groupe introuvable.' })
    const [g] = await tx`SELECT id, name, description, timezone, visibility, created_by FROM calendar_groups WHERE id = ${id}`
    const members = await tx`
      SELECT u.id, u.display_name, m.role FROM calendar_group_members m JOIN users u ON u.id = m.user_id
       WHERE m.group_id = ${id} ORDER BY (m.role = 'manager') DESC, u.display_name`
    return {
      id: g!.id as string, name: g!.name as string, description: (g!.description ?? null) as string | null, timezone: g!.timezone as string, visibility: g!.visibility as string,
      canManage: a.manager, canAdd: a.admin || a.member,
      members: members.map(m => ({ id: m.id as string, displayName: m.display_name as string, role: m.role as string })),
    }
  })
})
