// Lecture commune des messages : même forme pour l'envoi (POST) et la lecture (GET).
// Chaque fonction de la messagerie (réponse, réactions, modification…) ajoute ses champs ici, à un seul endroit.

/** Colonnes lues pour un message. */
export const messageColumns = (tx: Tx) => tx`
  m.id, m.seq, m.sender_id, u.display_name AS sender_name, m.client_msg_id, m.body, m.ciphertext, m.created_at, m.reply_to_seq`

/** Aperçu court du message cité (le contenu chiffré n'est jamais lu par le serveur : le navigateur complète). */
export interface ReplyPreview { seq: number, id: string, senderId: string, senderName: string, body: string, encrypted: boolean, attachment: 'image' | 'audio' | 'file' | null }

export async function withReplies<T extends { replyToSeq: number | null }>(tx: Tx, conversationId: string, messages: T[]) {
  const wanted = [...new Set(messages.map(m => m.replyToSeq).filter((s): s is number => s !== null))]
  const rows = wanted.length
    ? await tx`
        SELECT m.seq, m.id, m.sender_id, u.display_name AS sender_name, left(m.body, 160) AS body, (m.ciphertext IS NOT NULL) AS encrypted,
               (SELECT kind FROM attachments a WHERE a.conversation_id = m.conversation_id AND a.message_seq = m.seq ORDER BY a.created_at, a.id LIMIT 1) AS att
          FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE m.conversation_id = ${conversationId} AND m.seq = ANY(${wanted}::bigint[])`
    : []
  const by = new Map<number, ReplyPreview>(rows.map(r => [Number(r.seq), {
    seq: Number(r.seq), id: r.id as string, senderId: r.sender_id as string, senderName: r.sender_name as string,
    body: r.body as string, encrypted: !!r.encrypted, attachment: (r.att as ReplyPreview['attachment']) ?? null,
  }]))
  return messages.map(m => ({ ...m, replyTo: m.replyToSeq === null ? null : (by.get(m.replyToSeq) ?? null) }))
}
