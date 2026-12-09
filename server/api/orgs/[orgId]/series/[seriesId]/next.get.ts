// Lien stable d'une série (invitation d'agenda) : renvoie la prochaine occurrence que l'utilisateur peut rejoindre.
// La page /serie/[orgId]/[seriesId] s'en sert pour l'y envoyer.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const seriesId = uuidParam(event, 'seriesId')
  const { user } = await requireMember(event, orgId)

  return withOrg(orgId, async (tx) => {
    const s = await loadSeries(tx, seriesId)
    if (!s) throw createError({ statusCode: 404, message: 'Série introuvable.' })
    const [c] = await tx`
      SELECT c.id, c.code, c.scheduled_at FROM calls c
       WHERE c.series_id = ${seriesId} AND c.cancelled_at IS NULL AND c.ended_at IS NULL
         AND c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' + interval '2 hours' > now()
         AND (c.created_by = ${user.id}
              OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id})
              OR (c.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id})))
       ORDER BY c.scheduled_at LIMIT 1`
    if (!c) throw createError({ statusCode: 404, message: 'Aucune réunion à venir dans cette série.', data: { code: 'NO_UPCOMING' } })
    return { id: c.id as string, code: c.code as string, scheduledAt: new Date(c.scheduled_at).toISOString() }
  })
})
