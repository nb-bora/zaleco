// Réunions en cours visibles par l'utilisateur (publiques à l'organisation, ou issues de ses discussions).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const rows = await tx`
      SELECT c.*, u.display_name AS creator_name, cv.title AS conversation_title, cv.kind AS conversation_kind
        FROM calls c
        JOIN users u ON u.id = c.created_by
        LEFT JOIN conversations cv ON cv.id = c.conversation_id AND cv.org_id = c.org_id
       WHERE c.ended_at IS NULL AND c.cancelled_at IS NULL
         AND (
           -- réunion instantanée : récente ; réunion planifiée : dans sa fenêtre (ouverture 10 min avant, jusqu'à 2 h après la fin prévue)
           (c.scheduled_at IS NULL AND c.created_at > now() - interval '12 hours')
           OR (c.scheduled_at IS NOT NULL AND c.scheduled_at - interval '10 minutes' <= now()
               AND c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' + interval '2 hours' > now()
               AND (c.created_by = ${user.id} OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id})
                    OR c.conversation_id IS NOT NULL))
         )
         AND (c.conversation_id IS NULL OR EXISTS (
               SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id}))
       ORDER BY c.created_at DESC LIMIT 20`
    return rows.map(r => ({ ...toCall(r), creatorName: r.creator_name as string, conversationTitle: r.conversation_title as string | null }))
  })
})
