import { z } from 'zod'
import { isValidTimeZone } from '../../../../../../shared/utils/timezone'
import { groupAccess, canSeeGroup } from '../../../../../utils/groups'

const Body = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable(),
  timezone: z.string().refine(isValidTimeZone, { message: 'Fuseau horaire inconnu.' }),
  visibility: z.enum(['org', 'members']),
}).partial().refine(b => Object.keys(b).length > 0, { message: 'Rien à modifier.' })

// Modifie un agenda de groupe (gestionnaires du groupe et administrateurs).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'groupId')
  const { user, role } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const a = await groupAccess(tx, id, user.id, role)
    if (!canSeeGroup(a)) throw createError({ statusCode: 404, message: 'Agenda de groupe introuvable.' })
    if (!a.manager) throw createError({ statusCode: 403, message: 'Seuls les gestionnaires du groupe peuvent le modifier.' })
    const [cur] = await tx`SELECT * FROM calendar_groups WHERE id = ${id} FOR UPDATE`
    try {
      await tx.savepoint(sp => sp`
        UPDATE calendar_groups SET name = ${b.name ?? cur!.name}, description = ${b.description === undefined ? cur!.description : (b.description || null)},
               timezone = ${b.timezone ?? cur!.timezone}, visibility = ${b.visibility ?? cur!.visibility} WHERE id = ${id}`)
    } catch (e: any) {
      if (e?.code === '23505') throw createError({ statusCode: 409, message: 'Un agenda de groupe porte déjà ce nom.', data: { field: 'name' } })
      throw e
    }
    await audit(tx, { orgId, actorId: user.id, action: 'group.updated', target: id, meta: { fields: Object.keys(b) } })
    return { ok: true }
  })
})
