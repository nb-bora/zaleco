import { splitName } from '../../../../../../../shared/utils/drive'
import { officeInfo } from '../../../../../../../shared/utils/office'

// Convertit un ancien format (.doc, .xls, .ppt, OpenDocument, .csv, .rtf) en une copie modifiable. L'original n'est pas touché.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  const o = requireOffice()
  const src = await withOrg(orgId, async (tx) => {
    const it = await requireItem(tx, id, user.id)
    const info = officeInfo(it)
    if (!info?.convertTo) return attachmentError(415, 'NOT_CONVERTIBLE', 'Ce fichier n\'a pas besoin d\'être converti ou ne peut pas l\'être.')
    await assertRoom(tx, orgId, user.id, Number(it.size))
    return { ...it, info, to: info.convertTo }
  })
  // Hors transaction : la conversion peut prendre plusieurs secondes.
  const data = await convertDocument(o, { url: contentUrl(o, orgId, id, src.version_id!), title: src.name, from: src.info.ext, to: src.to })
  const item = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const now = await requireItem(tx, id, user.id)
    await assertRoom(tx, orgId, user.id, data.length)
    // À côté de l'original si la personne peut y ajouter un fichier, sinon dans ses propres fichiers.
    const folder = now.parent_id ? await driveRow(tx, now.parent_id, user.id) : null
    const parentId = folder && folder.rank >= EDITOR ? folder.id : null
    return driveItem(tx, await createFile(tx, { orgId, parentId, userId: user.id, name: `${splitName(now.name)[0]}.${src.to}`, data }), user.id)
  })
  setResponseStatus(event, 201)
  return item
})
