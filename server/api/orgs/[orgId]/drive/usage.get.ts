// Espace occupé : l'organisation, la personne, et — pour les administrateurs — le détail par membre (tailles seulement, jamais les noms de fichiers).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const u = await driveUsage(tx, orgId, user.id)
    const [t] = await tx`SELECT coalesce(sum(v.size), 0)::bigint AS bytes FROM drive_versions v JOIN drive_items i ON i.id = v.item_id
                          WHERE drive_trashed(i.id) AND drive_role(i.id, ${user.id}) = ${OWNER}`
    const members = role === 'member'
      ? null
      : (await tx`SELECT u.id, u.display_name, a.updated_at AS avatar_at, sum(v.size)::bigint AS bytes FROM drive_versions v JOIN users u ON u.id = v.created_by
                  LEFT JOIN user_avatars a ON a.user_id = u.id GROUP BY u.id, u.display_name, a.updated_at ORDER BY bytes DESC LIMIT 200`)
          .map(r => ({ id: r.id as string, name: r.display_name as string, avatarUrl: avatarUrl(r.id, r.avatar_at), bytes: Number(r.bytes) }))
    return { ...u, trash: Number(t!.bytes), canManage: role !== 'member', members }
  })
})
