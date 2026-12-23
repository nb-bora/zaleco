import { freeName } from '../../../../../../../shared/utils/drive'

// Sort un élément de la corbeille et le remet à sa place. Si son dossier est lui-même supprimé, il va à la racine de son propriétaire.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const it = await driveRow(tx, id, user.id)
    if (!it || !it.trashed_at || !(it.rank >= OWNER || (it.trashed_by === user.id && it.rank >= EDITOR))) return driveNotFound()
    let parentId = it.parent_id
    let moved = false
    if (parentId) {
      const [p] = await tx`SELECT drive_trashed(${parentId}) AS gone`
      if (p!.gone) { parentId = null; moved = true }
    }
    const name = freeName(it.name, await takenNames(tx, parentId, it.owner_id, id), it.kind === 'folder')
    await tx`UPDATE drive_items SET trashed_at = NULL, trashed_by = NULL, parent_id = ${parentId}, name = ${name} WHERE id = ${id}`
    await audit(tx, { orgId, actorId: user.id, action: 'drive.restore', target: id })
    return { ok: true, name, moved }
  })
})
