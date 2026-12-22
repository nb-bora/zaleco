import { ONLINE_WINDOW_S } from '../../../../../shared/utils/receipts'

// Conversations de l'utilisateur dans l'organisation, les plus récentes d'abord.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const rows = await withOrg(orgId, async (tx) => {
    // Cette synchronisation vaut remise : tout ce qui existe dans mes conversations est arrivé sur mon appareil.
    await tx`
      UPDATE conversation_members cm SET delivered_seq = c.last_seq
        FROM conversations c
       WHERE c.id = cm.conversation_id AND cm.user_id = ${user.id} AND cm.delivered_seq < c.last_seq`
    return tx`
    SELECT c.id, c.kind, c.title, c.e2ee, c.last_seq, c.updated_at, cm.last_read_seq,
           lm.body AS last_body, lm.encrypted AS last_encrypted, lm.seq AS last_msg_seq, lm.sender_id AS last_sender_id, lm.created_at AS last_at, lm.att AS last_att, lm.deleted AS last_deleted,
           (SELECT json_agg(json_build_object('id', u.id, 'displayName', u.display_name,
                      'online', (${user.sharePresence} AND u.share_presence AND u.last_seen_at > now() - make_interval(secs => ${ONLINE_WINDOW_S})),
                      'lastSeenAt', CASE WHEN ${user.sharePresence} AND u.share_presence THEN u.last_seen_at END) ORDER BY u.display_name)
              FROM conversation_members m2 JOIN users u ON u.id = m2.user_id
             WHERE m2.conversation_id = c.id) AS members,
           (SELECT min(m3.delivered_seq) FROM conversation_members m3 WHERE m3.conversation_id = c.id AND m3.user_id <> ${user.id}) AS peers_delivered,
           (SELECT min(CASE WHEN u3.share_receipts THEN m3.last_read_seq END) FROM conversation_members m3 JOIN users u3 ON u3.id = m3.user_id
             WHERE m3.conversation_id = c.id AND m3.user_id <> ${user.id}) AS peers_read
      FROM conversation_members cm
      JOIN conversations c ON c.id = cm.conversation_id
      LEFT JOIN LATERAL (
        SELECT body, sender_id, created_at, seq, (ciphertext IS NOT NULL) AS encrypted, (deleted_at IS NOT NULL) AS deleted,
               (SELECT kind FROM attachments a WHERE a.conversation_id = m.conversation_id AND a.message_seq = m.seq ORDER BY a.created_at LIMIT 1) AS att
          FROM messages m
         WHERE m.conversation_id = c.id ORDER BY seq DESC LIMIT 1) lm ON true
     WHERE cm.user_id = ${user.id}
     ORDER BY c.updated_at DESC
     LIMIT 200`
  })
  return rows.map(r => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    e2ee: !!r.e2ee,
    lastSeq: Number(r.last_seq),
    lastReadSeq: Number(r.last_read_seq),
    updatedAt: r.updated_at,
    members: r.members ?? [],
    // Accusés pour mes messages : jusqu'à quel numéro tous les autres ont reçu / lu (lecture inconnue si l'un des deux masque ses confirmations).
    peersDelivered: Number(r.peers_delivered ?? 0),
    peersRead: user.shareReceipts && r.peers_read != null ? Number(r.peers_read) : null,
    last: r.last_body == null ? null : { body: r.last_body, senderId: r.last_sender_id, at: r.last_at, seq: Number(r.last_msg_seq), encrypted: !!r.last_encrypted, deleted: !!r.last_deleted, attachment: r.last_att ?? null },
  }))
})
