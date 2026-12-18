import { z } from 'zod'
import { isValidTimeZone } from '../../../../../shared/utils/timezone'
import { MAX_GROUPS_PER_USER, MAX_GROUP_MEMBERS } from '../../../../utils/groups'

const Body = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullish(),
  timezone: z.string().refine(isValidTimeZone, { message: 'Fuseau horaire inconnu.' }).optional(),
  visibility: z.enum(['org', 'members']).default('members'),
  memberIds: z.array(z.string().uuid()).max(MAX_GROUP_MEMBERS).default([]),
})

// Crée un agenda de groupe ; le créateur en est le gestionnaire. Chacun peut en créer jusqu'à 60.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const ids = [...new Set(b.memberIds)].filter(id => id !== user.id)
  return withOrg(orgId, async (tx) => {
    const [n] = await tx`SELECT count(*)::int AS n FROM calendar_groups WHERE created_by = ${user.id}`
    if (n!.n >= MAX_GROUPS_PER_USER) throw createError({ statusCode: 409, message: `Vous avez déjà créé ${MAX_GROUPS_PER_USER} agendas de groupe.` })
    const people = ids.length ? await tx`SELECT DISTINCT user_id FROM memberships WHERE user_id = ANY(${ids}::uuid[])` : []
    if (people.length !== ids.length) throw createError({ statusCode: 400, message: 'Certains membres ne font pas partie de l\'organisation.', data: { field: 'memberIds' } })
    let g
    try {
      [g] = await tx.savepoint(sp => sp`
        INSERT INTO calendar_groups (org_id, name, description, timezone, visibility, created_by)
        VALUES (${orgId}, ${b.name}, ${b.description || null}, ${b.timezone ?? user.timezone}, ${b.visibility}, ${user.id}) RETURNING id`)
    } catch (e: any) {
      if (e?.code === '23505') throw createError({ statusCode: 409, message: 'Un agenda de groupe porte déjà ce nom.', data: { field: 'name' } })
      throw e
    }
    await tx`INSERT INTO calendar_group_members (org_id, group_id, user_id, role) VALUES (${orgId}, ${g!.id}, ${user.id}, 'manager')`
    if (ids.length) await tx`INSERT INTO calendar_group_members ${tx(ids.map(user_id => ({ org_id: orgId, group_id: g!.id, user_id, role: 'member' })))}`
    await audit(tx, { orgId, actorId: user.id, action: 'group.created', target: g!.id as string, meta: { members: ids.length + 1 } })
    setResponseStatus(event, 201)
    return { id: g!.id as string }
  })
})
