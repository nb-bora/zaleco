// Mes statuts programmés (absence, concentration) à venir ou en cours.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const rows = await withOrg(orgId, tx => tx`
    SELECT id, kind, starts_at, ends_at, message FROM user_status_blocks
     WHERE user_id = ${user.id} AND ends_at > now() ORDER BY starts_at LIMIT 200`)
  return rows.map(r => ({ id: r.id as string, kind: r.kind as string, startsAt: new Date(r.starts_at as string).toISOString(), endsAt: new Date(r.ends_at as string).toISOString(), message: (r.message ?? null) as string | null }))
})
