import { z } from 'zod'
import { freeName } from '../../../../../../../shared/utils/drive'

const Body = z.object({ name: z.string().max(500).optional(), parentId: z.string().uuid().nullable().optional() })
  .refine(b => b.name !== undefined || b.parentId !== undefined, 'Rien à modifier')

// Renomme ou déplace un élément. En cas de nom déjà pris : refus pour un renommage, numéro ajouté pour un déplacement.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const item = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    let it = await requireItem(tx, id, user.id, EDITOR)

    if (b.name !== undefined) {
      const name = checkedName(b.name, it.kind)
      const same = await itemNamed(tx, it.parent_id, it.owner_id, name)
      if (same && same.id !== id) nameTaken(same)
      await tx`UPDATE drive_items SET name = ${name}, updated_at = now(), updated_by = ${user.id} WHERE id = ${id}`
      it = { ...it, name }
    }

    if (b.parentId !== undefined && b.parentId !== it.parent_id) {
      if (!await canRemove(tx, it, user.id)) attachmentError(403, 'FORBIDDEN', 'Seul le propriétaire peut déplacer cet élément.')
      const target = await requireTargetFolder(tx, b.parentId, user.id)
      // Un élément sans dossier est rangé chez son propriétaire : on ne peut pas le mettre à la racine de quelqu'un d'autre.
      if (!target && it.owner_id !== user.id) attachmentError(403, 'NOT_YOURS', 'Seule la personne qui a ajouté cet élément peut le placer dans « Mes fichiers ».')
      if (target) {
        const s = await subtree(tx, id, target.id)
        if (s.contains) attachmentError(400, 'INTO_ITSELF', 'Un dossier ne peut pas être déplacé dans lui-même.')
        assertDepth(await depthOf(tx, target.id) + s.height)
        // Un simple éditeur ne change pas qui a accès à un élément : il ne le déplace qu'à l'intérieur du même dossier partagé.
        if (it.rank < OWNER && await rootOf(tx, id) !== await rootOf(tx, target.id))
          attachmentError(403, 'OTHER_TREE', 'Seul le propriétaire peut déplacer cet élément hors de ce dossier partagé.')
      }
      const name = freeName(it.name, await takenNames(tx, b.parentId, it.owner_id, id), it.kind === 'folder')
      await tx`UPDATE drive_items SET parent_id = ${b.parentId}, name = ${name}, updated_at = now(), updated_by = ${user.id} WHERE id = ${id}`
    }
    return driveItem(tx, id, user.id)
  })
  if (b.name !== undefined) await renameInEditors(orgId, id, item.name)
  if (b.parentId !== undefined) await dropLostEditors(orgId, id)
  return item
})
