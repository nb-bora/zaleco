// Lecture commune des messages : même forme pour l'envoi (POST) et la lecture (GET).
// Chaque fonction de la messagerie (réponse, réactions, modification…) ajoute ses champs ici, à un seul endroit.

/** Colonnes lues pour un message. */
export const messageColumns = (tx: Tx, userId: string) => tx`
  m.id, m.seq, m.sender_id, u.display_name AS sender_name, m.client_msg_id, m.body, m.ciphertext, m.created_at, m.reply_to_seq, m.rev,
  m.edited_at, m.deleted_at, m.forwarded,
  EXISTS (SELECT 1 FROM message_hidden h WHERE h.conversation_id = m.conversation_id AND h.message_seq = m.seq AND h.user_id = ${userId}) AS hidden,
  EXISTS (SELECT 1 FROM message_stars st WHERE st.conversation_id = m.conversation_id AND st.message_seq = m.seq AND st.user_id = ${userId}) AS starred`

/** Aperçu court du message cité (le contenu chiffré n'est jamais lu par le serveur : le navigateur complète). */
export interface ReplyPreview { seq: number, id: string, senderId: string, senderName: string, body: string, encrypted: boolean, deleted: boolean, attachment: 'image' | 'audio' | 'file' | null }

export async function withReplies<T extends { replyToSeq: number | null }>(tx: Tx, conversationId: string, messages: T[]) {
  const wanted = [...new Set(messages.map(m => m.replyToSeq).filter((s): s is number => s !== null))]
  const rows = wanted.length
    ? await tx`
        SELECT m.seq, m.id, m.sender_id, u.display_name AS sender_name, left(m.body, 160) AS body, (m.ciphertext IS NOT NULL) AS encrypted, (m.deleted_at IS NOT NULL) AS deleted,
               (SELECT kind FROM attachments a WHERE a.conversation_id = m.conversation_id AND a.message_seq = m.seq ORDER BY a.created_at, a.id LIMIT 1) AS att
          FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE m.conversation_id = ${conversationId} AND m.seq = ANY(${wanted}::bigint[])`
    : []
  const by = new Map<number, ReplyPreview>(rows.map(r => [Number(r.seq), {
    seq: Number(r.seq), id: r.id as string, senderId: r.sender_id as string, senderName: r.sender_name as string,
    body: r.body as string, encrypted: !!r.encrypted, deleted: !!r.deleted, attachment: (r.att as ReplyPreview['attachment']) ?? null,
  }]))
  return messages.map(m => ({ ...m, replyTo: m.replyToSeq === null ? null : (by.get(m.replyToSeq) ?? null) }))
}

// ---------------------------------------------------------------- messages épinglés
export type PinnedMessage = ReplyPreview & { pinnedAt: string, pinnedBy: string | null }

/** Messages épinglés de la conversation (les plus récemment épinglés d'abord), sauf ceux que j'ai supprimés pour moi. */
export async function loadPins(tx: Tx, conversationId: string, userId: string): Promise<PinnedMessage[]> {
  const rows = await tx`
    SELECT m.seq, m.id, m.sender_id, u.display_name AS sender_name, left(m.body, 160) AS body, (m.ciphertext IS NOT NULL) AS encrypted, m.pinned_at, m.pinned_by,
           (SELECT kind FROM attachments a WHERE a.conversation_id = m.conversation_id AND a.message_seq = m.seq ORDER BY a.created_at, a.id LIMIT 1) AS att
      FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE m.conversation_id = ${conversationId} AND m.pinned_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.conversation_id = m.conversation_id AND h.message_seq = m.seq AND h.user_id = ${userId})
     ORDER BY m.pinned_at DESC, m.seq DESC`
  return rows.map(r => ({
    seq: Number(r.seq), id: r.id as string, senderId: r.sender_id as string, senderName: r.sender_name as string,
    body: r.body as string, encrypted: !!r.encrypted, deleted: false, attachment: (r.att as ReplyPreview['attachment']) ?? null,
    pinnedAt: r.pinned_at as string, pinnedBy: (r.pinned_by as string | null) ?? null,
  }))
}

// ---------------------------------------------------------------- réactions
export interface ReactionGroup { emoji: string, count: number, mine: boolean, names: string[] }

export async function withReactions<T extends { seq: number }>(tx: Tx, conversationId: string, userId: string, messages: T[]) {
  const seqs = messages.map(m => m.seq)
  const rows = seqs.length
    ? await tx`
        SELECT r.message_seq, r.emoji, r.user_id, u.display_name
          FROM message_reactions r JOIN users u ON u.id = r.user_id
         WHERE r.conversation_id = ${conversationId} AND r.message_seq = ANY(${seqs}::bigint[])
         ORDER BY r.created_at, r.user_id`
    : []
  const by = new Map<number, ReactionGroup[]>()
  for (const r of rows) {
    const k = Number(r.message_seq)
    const groups = by.get(k) ?? []
    let g = groups.find(x => x.emoji === r.emoji)
    if (!g) { g = { emoji: r.emoji as string, count: 0, mine: false, names: [] }; groups.push(g) }
    g.count++
    g.mine ||= r.user_id === userId
    if (g.names.length < 8) g.names.push(r.display_name as string)
    by.set(k, groups)
  }
  return messages.map(m => ({ ...m, reactions: by.get(m.seq) ?? [] }))
}

/** Une modification de message : nouvelle révision de la conversation, posée sur le message. Dans la transaction d'organisation. */
export async function bumpRev(tx: Tx, conversationId: string, seq: number): Promise<number> {
  const [c] = await tx`UPDATE conversations SET last_rev = last_rev + 1 WHERE id = ${conversationId} RETURNING last_rev`
  const rev = Number(c!.last_rev)
  await tx`UPDATE messages SET rev = ${rev} WHERE conversation_id = ${conversationId} AND seq = ${seq}`
  return rev
}

/** Un seul emoji (un seul « caractère » affiché) : pas de texte libre dans les réactions. */
export function isSingleEmoji(s: string) {
  if (!s || s.length > 32) return false
  const seg = [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(s)]
  return seg.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(s)
}

// ---------------------------------------------------------------- assemblage
/** Un message complet : pièces jointes, citation, réactions. Utilisé par la lecture ET l'envoi, pour une forme unique. */
export async function hydrateMessages(tx: Tx, conversationId: string, userId: string, messages: ReturnType<typeof toMessage>[]) {
  return withReactions(tx, conversationId, userId, await withReplies(tx, conversationId, await withAttachments(tx, conversationId, messages)))
}
