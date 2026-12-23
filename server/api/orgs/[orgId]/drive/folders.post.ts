import { z } from 'zod'

const Body = z.object({ name: z.string().max(500), parentId: z.string().uuid().nullish() })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const name = checkedName(b.name, 'folder')
  const parentId = b.parentId ?? null
  const item = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    await requireTargetFolder(tx, parentId, user.id)
    assertDepth(await depthOf(tx, parentId) + 1)
    const same = await itemNamed(tx, parentId, user.id, name)
    if (same) nameTaken(same)
    const [r] = await tx`INSERT INTO drive_items (org_id, kind, parent_id, name, owner_id, updated_by) VALUES (${orgId}, 'folder', ${parentId}, ${name}, ${user.id}, ${user.id}) RETURNING id`
    return driveItem(tx, r!.id, user.id)
  })
  setResponseStatus(event, 201)
  return item
})
