import { z } from 'zod'

// Import CSV des bâtiments, tout ou rien. Un « Building Id » connu met le bâtiment à jour, un nouveau le crée.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const { csv } = await parseBody(event, z.object({ csv: z.string().min(1).max(5_000_000) }))
  return withOrg(orgId, async (tx) => {
    const r = await importBuildings(tx, orgId, csv)
    await audit(tx, { orgId, actorId: user.id, action: 'building.imported', meta: { created: r.created, updated: r.updated } })
    return r
  })
})
