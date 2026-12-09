import { z } from 'zod'

const Body = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('direct'), userId: z.string().uuid() }),
  z.object({
    kind: z.literal('group'),
    title: z.string().trim().min(1, 'Titre requis').max(80),
    memberIds: z.array(z.string().uuid()).max(500).default([]),
  }),
])

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)

  const others = body.kind === 'direct' ? [body.userId] : body.memberIds
  const memberIds = [...new Set([user.id, ...others.map(s => s.toLowerCase())])]
  if (body.kind === 'direct' && memberIds.length !== 2)
    throw createError({ statusCode: 400, message: 'Choisissez une autre personne' })

  // Tous les participants doivent appartenir à l'organisation (la clé étrangère composite le garantit aussi).
  const found = await useDb()`SELECT user_id FROM memberships WHERE org_id = ${orgId} AND user_id IN ${useDb()(memberIds)}`
  if (found.length !== memberIds.length)
    throw createError({ statusCode: 400, message: 'Un participant n\'est pas membre de l\'organisation' })

  const result = await withOrg(orgId, async (tx) => {
    if (body.kind === 'direct') {
      const dmKey = [...memberIds].sort().join(':')
      // Chiffrée de bout en bout si les deux personnes ont déjà un appareil de chiffrement ; sinon en clair (et affichée comme telle).
      const withDevice = await tx`SELECT DISTINCT user_id FROM e2ee_devices WHERE user_id IN ${tx(memberIds)} AND revoked_at IS NULL`
      const e2ee = withDevice.length === 2
      const [c] = await tx`
        INSERT INTO conversations (org_id, kind, dm_key, created_by, e2ee)
        VALUES (${orgId}, 'direct', ${dmKey}, ${user.id}, ${e2ee})
        ON CONFLICT (org_id, dm_key) WHERE dm_key IS NOT NULL DO NOTHING
        RETURNING id`
      if (!c) {
        const [existing] = await tx`SELECT id FROM conversations WHERE org_id = ${orgId} AND dm_key = ${dmKey}`
        return { id: existing!.id as string, created: false }
      }
      await tx`INSERT INTO conversation_members ${tx(memberIds.map(id => ({ org_id: orgId, conversation_id: c.id, user_id: id, role: 'member' })))}`
      return { id: c.id as string, created: true }
    }
    const [c] = await tx`
      INSERT INTO conversations (org_id, kind, title, created_by)
      VALUES (${orgId}, 'group', ${body.title}, ${user.id}) RETURNING id`
    await tx`INSERT INTO conversation_members ${tx(memberIds.map(id => ({
      org_id: orgId, conversation_id: c!.id, user_id: id, role: id === user.id ? 'admin' : 'member',
    })))}`
    return { id: c!.id as string, created: true }
  })

  if (result.created) {
    await audit(useDb(), { orgId, actorId: user.id, action: 'conversation.create', target: result.id, meta: { kind: body.kind, members: memberIds.length } })
    setResponseStatus(event, 201)
  }
  return result
})
