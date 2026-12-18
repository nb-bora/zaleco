import { RESOURCE_LIMITS } from '../../../../../shared/utils/resources.ts'

// Crée un bâtiment (propriétaire ou administrateur). 10 000 bâtiments au plus ; l'identifiant est unique.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, BuildingBody)
  const row = await withOrg(orgId, async (tx) => {
    if (await countOf(tx, 'buildings') >= RESOURCE_LIMITS.buildings) throw createError({ statusCode: 409, message: `Limite atteinte : ${RESOURCE_LIMITS.buildings} bâtiments au plus.` })
    const [dup] = await tx`SELECT 1 FROM buildings WHERE lower(code) = lower(${b.code})`
    if (dup) throw createError({ statusCode: 409, message: `Un bâtiment porte déjà l'identifiant « ${b.code} ».`, data: { field: 'code' } })
    const [r] = await tx`INSERT INTO buildings ${tx({ org_id: orgId, ...buildingColumns(b) })} RETURNING *`
    await audit(tx, { orgId, actorId: user.id, action: 'building.created', target: r!.id as string, meta: { code: b.code } })
    return r!
  })
  setResponseStatus(event, 201)
  return toBuildingView(row, true)
})
