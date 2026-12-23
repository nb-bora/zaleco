import { freeName } from '../../../../../../../shared/utils/drive'

// Termine un envoi : contrôle que tout est arrivé, reconnaît le type d'après le contenu, puis crée le fichier (ou sa nouvelle version).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const uploadId = uuidParam(event, 'uploadId')
  const { user } = await requireMember(event, orgId)
  const item = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const [v] = await tx`SELECT * FROM drive_versions WHERE id = ${uploadId} AND created_by = ${user.id} FOR UPDATE`
    if (!v) return attachmentError(404, 'NO_UPLOAD', 'Cet envoi n\'existe plus. Recommencez.')
    // Réponse perdue puis nouvel essai : le fichier existe déjà, on le renvoie tel quel.
    if (v.status === 'ready') { await requireItem(tx, v.item_id, user.id); return driveItem(tx, v.item_id, user.id) }
    const size = Number(v.size)
    if (Number(v.received) !== size) {
      const missing = await missingChunks(tx, uploadId, size)
      throw createError({ statusCode: 409, message: 'L\'envoi n\'est pas terminé.', data: { code: 'INCOMPLETE', message: 'L\'envoi n\'est pas terminé.', missing } })
    }

    const t = v.target as { parentId: string | null, name: string, mode: 'ask' | 'rename' | 'replace' }
    // Le dossier a pu être supprimé ou son partage retiré pendant l'envoi : on revérifie.
    await requireTargetFolder(tx, t.parentId, user.id)
    const mime = driveMime(await readHead(tx, uploadId), t.name)
    const same = await itemNamed(tx, t.parentId, user.id, t.name)

    let itemId: string
    if (t.mode === 'replace' && same?.kind === 'file') {
      await requireItem(tx, same.id, user.id, EDITOR)
      itemId = same.id
      const [last] = await tx`SELECT max(n) AS n FROM drive_versions WHERE item_id = ${itemId}`
      await tx`UPDATE drive_versions SET item_id = ${itemId}, n = ${Number(last!.n) + 1}, status = 'ready', mime = ${mime}, target = NULL, created_at = now() WHERE id = ${uploadId}`
      await tx`UPDATE drive_items SET version_id = ${uploadId}, mime = ${mime}, size = ${size}, updated_at = now(), updated_by = ${user.id} WHERE id = ${itemId}`
      await pruneVersions(tx, itemId)
      // Le contenu a changé : la prochaine ouverture dans l'éditeur doit repartir de cette version.
      await tx`DELETE FROM drive_edit_sessions WHERE item_id = ${itemId}`
    } else {
      const name = freeName(t.name, await takenNames(tx, t.parentId, user.id))
      const [r] = await tx`INSERT INTO drive_items (org_id, kind, parent_id, name, owner_id, mime, size, version_id, updated_by)
                           VALUES (${orgId}, 'file', ${t.parentId}, ${name}, ${user.id}, ${mime}, ${size}, ${uploadId}, ${user.id}) RETURNING id`
      itemId = r!.id as string
      await tx`UPDATE drive_versions SET item_id = ${itemId}, status = 'ready', mime = ${mime}, target = NULL WHERE id = ${uploadId}`
    }
    return driveItem(tx, itemId, user.id)
  })
  setResponseStatus(event, 201)
  return item
})
