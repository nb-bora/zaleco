import { groupAccess, canSeeGroup } from '../../../../../utils/groups'

// Supprime un agenda de groupe. Les réunions rattachées ne sont pas supprimées : elles quittent simplement le groupe.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'groupId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const a = await groupAccess(tx, id, user.id, role)
    if (!canSeeGroup(a)) throw createError({ statusCode: 404, message: 'Agenda de groupe introuvable.' })
    if (!a.manager) throw createError({ statusCode: 403, message: 'Seuls les gestionnaires du groupe peuvent le supprimer.' })
    const detached = await tx`UPDATE calls SET group_id = NULL WHERE group_id = ${id} RETURNING id`
    await tx`DELETE FROM calendar_groups WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'group.deleted', target: id, meta: { meetings: detached.length } })
    return { ok: true, meetings: detached.length }
  })
})
