// Conversations de l'utilisateur dans l'organisation, les plus récentes d'abord.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const rows = await withOrg(orgId, tx => tx`
    SELECT c.id, c.kind, c.title, c.last_seq, c.updated_at, cm.last_read_seq,
           lm.body AS last_body, lm.sender_id AS last_sender_id, lm.created_at AS last_at,
           (SELECT json_agg(json_build_object('id', u.id, 'displayName', u.display_name) ORDER BY u.display_name)
              FROM conversation_members m2 JOIN users u ON u.id = m2.user_id
             WHERE m2.conversation_id = c.id) AS members
      FROM conversation_members cm
      JOIN conversations c ON c.id = cm.conversation_id
      LEFT JOIN LATERAL (
        SELECT body, sender_id, created_at FROM messages m
         WHERE m.conversation_id = c.id ORDER BY seq DESC LIMIT 1) lm ON true
     WHERE cm.user_id = ${user.id}
     ORDER BY c.updated_at DESC
     LIMIT 200`)
  return rows.map(r => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    lastSeq: Number(r.last_seq),
    lastReadSeq: Number(r.last_read_seq),
    updatedAt: r.updated_at,
    members: r.members ?? [],
    last: r.last_body == null ? null : { body: r.last_body, senderId: r.last_sender_id, at: r.last_at },
  }))
})
