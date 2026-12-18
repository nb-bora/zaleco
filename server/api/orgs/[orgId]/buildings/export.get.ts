// Export CSV des bâtiments (réservé aux administrateurs).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId, ['owner', 'admin'])
  const csv = await withOrg(orgId, tx => exportBuildings(tx))
  setResponseHeaders(event, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="batiments.csv"', 'Cache-Control': 'private, no-store' })
  return csv
})
