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
       WHERE c.ended_at IS NULL AND c.created_at > now() - interval '12 hours'
         AND (c.conversation_id IS NULL OR EXISTS (
               SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id}))
       ORDER BY c.created_at DESC LIMIT 20`
    return rows.map(r => ({ ...toCall(r), creatorName: r.creator_name as string, conversationTitle: r.conversation_title as string | null }))
  })
})
