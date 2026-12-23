import { z } from 'zod'

const Role = z.enum(['viewer', 'editor'])
const Body = z.object({
  shares: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('user'), id: z.string().uuid(), role: Role }),
    z.object({ type: z.literal('group'), id: z.string().uuid(), role: Role }),
    z.object({ type: z.literal('everyone'), role: Role }),
  ])).max(200),
})

// Remplace la liste des accès d'un élément. Réservé au propriétaire (ou à celui d'un dossier parent).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user, role } = await requireMember(event, orgId)
  const { shares } = await parseBody(event, Body)
  const list = [...new Map(shares.map(s => [s.type === 'everyone' ? 'everyone' : `${s.type}:${s.id}`, s])).values()]
  const result = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const it = await requireItem(tx, id, user.id, OWNER)
    const users = list.flatMap(s => (s.type === 'user' ? [s.id] : []))
    if (users.includes(it.owner_id)) attachmentError(400, 'IS_OWNER', 'Cette personne est déjà propriétaire de l\'élément.')
    // memberships n'a pas de RLS : on filtre explicitement sur l'organisation.
    const known = await tx`SELECT user_id FROM memberships WHERE org_id = ${orgId} AND user_id = ANY(${users}::uuid[])`
    if (known.length !== users.length) attachmentError(400, 'NOT_A_MEMBER', 'Certaines personnes ne font pas partie de l\'organisation.')
    // Un groupe déjà choisi par un autre propriétaire reste accepté ; un nouveau groupe doit être visible de la personne.
    const before = new Set((await tx`SELECT group_id FROM drive_shares WHERE item_id = ${id} AND group_id IS NOT NULL`).map(r => r.group_id as string))
    for (const s of list) {
      if (s.type === 'group' && !before.has(s.id) && !canSeeGroup(await groupAccess(tx, s.id, user.id, role))) attachmentError(400, 'NO_GROUP', 'Ce groupe est introuvable.')
    }
    await tx`DELETE FROM drive_shares WHERE item_id = ${id}`
    if (list.length) {
      await tx`INSERT INTO drive_shares ${tx(list.map(s => ({
        org_id: orgId, item_id: id, user_id: s.type === 'user' ? s.id : null, group_id: s.type === 'group' ? s.id : null, everyone: s.type === 'everyone', role: s.role, created_by: user.id,
      })))}`
    }
    await audit(tx, { orgId, actorId: user.id, action: 'drive.share', target: id, meta: { accesses: list.length, everyone: list.some(s => s.type === 'everyone') } })
    return { shares: await driveShares(tx, id) }
  })
  await dropLostEditors(orgId, id)
  return result
})
