// Mes messages favoris dans l'organisation, les plus récemment ajoutés d'abord (privé : seuls les miens).
// Le texte des messages chiffrés de bout en bout n'est pas lisible ici : le navigateur n'affiche que l'expéditeur et la date.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const rows = await withOrg(orgId, tx => tx`
    SELECT s.conversation_id, s.message_seq AS seq, s.starred_at, m.sender_id, u.display_name AS sender_name, left(m.body, 300) AS body,
           (m.ciphertext IS NOT NULL) AS encrypted, m.created_at,
           (SELECT kind FROM attachments a WHERE a.conversation_id = m.conversation_id AND a.message_seq = m.seq ORDER BY a.created_at, a.id LIMIT 1) AS att
      FROM message_stars s
      JOIN messages m ON m.conversation_id = s.conversation_id AND m.seq = s.message_seq
      JOIN users u ON u.id = m.sender_id
      JOIN conversation_members cm ON cm.conversation_id = s.conversation_id AND cm.user_id = ${user.id}
     WHERE s.user_id = ${user.id} AND m.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.conversation_id = m.conversation_id AND h.message_seq = m.seq AND h.user_id = ${user.id})
     ORDER BY s.starred_at DESC, s.message_seq DESC
     LIMIT 200`)
  return rows.map(r => ({
    conversationId: r.conversation_id as string,
    seq: Number(r.seq),
    senderId: r.sender_id as string,
    senderName: r.sender_name as string,
    body: r.body as string,
    encrypted: !!r.encrypted,
    attachment: (r.att as 'image' | 'audio' | 'file' | null) ?? null,
    createdAt: r.created_at as string,
    starredAt: r.starred_at as string,
  }))
})
