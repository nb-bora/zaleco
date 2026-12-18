import { z } from 'zod'
import { MAX_GROUP_MEMBERS, groupAccess, canSeeGroup } from '../../../../../utils/groups'

const Body = z.object({
  members: z.array(z.object({ userId: z.string().uuid(), role: z.enum(['manager', 'member']) })).min(1).max(MAX_GROUP_MEMBERS),
})

// Remplace la liste des membres du groupe (gestionnaires du groupe et administrateurs). Il faut garder au moins un gestionnaire.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'groupId')
  const { user, role } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const list = [...new Map(b.members.map(m => [m.userId, m])).values()]
  if (!list.some(m => m.role === 'manager')) throw createError({ statusCode: 400, message: 'Gardez au moins un gestionnaire.', data: { field: 'members' } })
  return withOrg(orgId, async (tx) => {
    const a = await groupAccess(tx, id, user.id, role)
    if (!canSeeGroup(a)) throw createError({ statusCode: 404, message: 'Agenda de groupe introuvable.' })
    if (!a.manager) throw createError({ statusCode: 403, message: 'Seuls les gestionnaires du groupe peuvent changer ses membres.' })
    const ids = list.map(m => m.userId)
    const known = await tx`SELECT DISTINCT user_id FROM memberships WHERE user_id = ANY(${ids}::uuid[])`
    if (known.length !== ids.length) throw createError({ statusCode: 400, message: 'Certains membres ne font pas partie de l\'organisation.', data: { field: 'members' } })
    await tx`DELETE FROM calendar_group_members WHERE group_id = ${id} AND user_id <> ALL(${ids}::uuid[])`
    await tx`INSERT INTO calendar_group_members ${tx(list.map(m => ({ org_id: orgId, group_id: id, user_id: m.userId, role: m.role })))}
             ON CONFLICT (group_id, user_id) DO UPDATE SET role = EXCLUDED.role`
    await audit(tx, { orgId, actorId: user.id, action: 'group.members', target: id, meta: { members: list.length } })
    return { ok: true, members: list.length }
  })
})
