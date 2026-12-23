import { z } from 'zod'

const Body = z.object({ name: z.string().max(500), ext: z.enum(['docx', 'xlsx', 'pptx']), parentId: z.string().uuid().nullish() })

// Crée un document vierge (texte, feuille de calcul, présentation).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  requireOffice()
  const typed = b.name.trim()
  const name = checkedName(typed.toLowerCase().endsWith(`.${b.ext}`) ? typed : `${typed}.${b.ext}`, 'file')
  if (name === `.${b.ext}`) attachmentError(400, 'BAD_NAME', 'Donnez un nom.')
  const raw = await useStorage('assets:server').getItemRaw(`office/vierge.${b.ext}`)
  if (!raw) throw createError({ statusCode: 500, message: 'Modèle vierge introuvable.' })
  const data = Buffer.from(raw as Uint8Array)
  const parentId = b.parentId ?? null
  const item = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    await requireTargetFolder(tx, parentId, user.id)
    const taken = await itemNamed(tx, parentId, user.id, name)
    if (taken) nameTaken(taken)
    await assertRoom(tx, orgId, user.id, data.length)
    return driveItem(tx, await createFile(tx, { orgId, parentId, userId: user.id, name, data }), user.id)
  })
  setResponseStatus(event, 201)
  return item
})
