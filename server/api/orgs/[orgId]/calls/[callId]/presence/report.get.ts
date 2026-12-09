// Rapport de présence (organisateur ou administrateur) : une ligne par personne, durée cumulée. CSV, séparateur « ; » pour Excel.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const rows = await withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: 'Seul l\'organisateur peut télécharger le rapport.' })
    return tx`
      SELECT u.display_name, min(p.joined_at) AS first_in, max(COALESCE(p.left_at, now())) AS last_out,
             sum(EXTRACT(epoch FROM COALESCE(p.left_at, now()) - p.joined_at))::int AS seconds, count(*)::int AS entries
        FROM call_presence p JOIN users u ON u.id = p.user_id
       WHERE p.call_id = ${callId}
       GROUP BY p.user_id, u.display_name
       ORDER BY min(p.joined_at)`
  })
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const fmt = (d: unknown) => (d ? new Date(d as string).toISOString() : '')
  const lines = [['Nom', 'Première entrée', 'Dernière sortie', 'Durée (min)', 'Entrées'].map(cell).join(';')]
  for (const r of rows) lines.push([cell(r.display_name), cell(fmt(r.first_in)), cell(fmt(r.last_out)), cell(Math.round((r.seconds as number) / 60)), r.entries].join(';'))
  setHeader(event, 'content-type', 'text/csv; charset=utf-8')
  setHeader(event, 'content-disposition', `attachment; filename="presence-${callId}.csv"`)
  return '\ufeff' + lines.join('\r\n') + '\r\n'
})
