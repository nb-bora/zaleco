// Enregistrements d'une réunion (prêts à lire), pour ceux qui ont le droit de la voir.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const [call] = await tx`SELECT * FROM calls WHERE id = ${callId}`
    if (!call || !(await canViewCall(tx, call, user.id, role))) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    const rows = await tx`
      SELECT r.id, r.started_at, r.stopped_at, r.status, r.mime, r.size, r.duration_ms, u.display_name AS by_name
        FROM call_recordings r JOIN users u ON u.id = r.started_by
       WHERE r.call_id = ${callId} AND r.deleted_at IS NULL AND r.status = 'ready' ORDER BY r.started_at DESC`
    const host = isCallHost(call, user.id, role)
    return rows.map(r => ({
      id: r.id as string, startedAt: r.started_at as string, stoppedAt: r.stopped_at as string | null, mime: r.mime as string,
      size: Number(r.size), durationMs: r.duration_ms as number | null, startedBy: r.by_name as string, canDelete: host,
    }))
  })
})
