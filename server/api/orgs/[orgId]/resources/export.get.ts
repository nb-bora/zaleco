// Export CSV des ressources (modifiable dans un tableur puis réimportable). Réservé aux administrateurs.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId, ['owner', 'admin'])
  const csv = await withOrg(orgId, tx => exportResources(tx))
  setResponseHeaders(event, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="ressources.csv"', 'Cache-Control': 'private, no-store' })
  return csv
})
