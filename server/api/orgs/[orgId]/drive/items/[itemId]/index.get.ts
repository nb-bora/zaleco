// Détail d'un élément : emplacement, versions, et — pour son propriétaire — la liste des accès.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const row = await requireItem(tx, id, user.id)
    const item = await driveItem(tx, id, user.id)
    const { path } = await drivePath(tx, id, user.id)
    const versions = row.kind === 'file'
      ? await tx`SELECT v.id, v.n, v.size, v.created_at, u.display_name FROM drive_versions v LEFT JOIN users u ON u.id = v.created_by WHERE v.item_id = ${id} ORDER BY v.n DESC`
      : []
    return {
      ...item,
      path: path.slice(0, -1),
      versions: versions.map(v => ({ id: v.id as string, n: v.n as number, size: Number(v.size), createdAt: v.created_at as Date, by: v.display_name as string | null, current: v.id === row.version_id })),
      shares: row.rank >= OWNER ? await driveShares(tx, id) : null,
    }
  })
})
