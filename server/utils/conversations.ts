// Vérifie, DANS la transaction d'organisation, que l'utilisateur participe à la conversation.
// 404 si la conversation n'existe pas, appartient à une autre organisation (invisible via RLS) ou n'inclut pas l'utilisateur.
export async function assertParticipant(tx: Tx, conversationId: string, userId: string) {
  const [m] = await tx`
    SELECT last_read_seq FROM conversation_members WHERE conversation_id = ${conversationId} AND user_id = ${userId}`
  if (!m) throw createError({ statusCode: 404, message: 'Conversation introuvable' })
  return { lastReadSeq: Number(m.last_read_seq) }
}

/** Appareils de chiffrement de l'utilisateur : le serveur ne renvoie que les chiffrés qui leur sont destinés. */
export async function myDeviceIds(userId: string): Promise<Set<string>> {
  const rows = await useDb()`SELECT id FROM e2ee_devices WHERE user_id = ${userId}`
  return new Set(rows.map(r => r.id as string))
}

export function toMessage(r: Record<string, any>, mine?: Set<string>) {
  const env = r.ciphertext as { v: number, sender: string, ct: Record<string, unknown> } | null
  return {
    id: r.id as string,
    seq: Number(r.seq),
    senderId: r.sender_id as string,
    senderName: r.sender_name as string,
    clientMsgId: r.client_msg_id as string,
    body: r.body as string,
    ciphertext: env ? { v: env.v, sender: env.sender, ct: Object.fromEntries(Object.entries(env.ct).filter(([id]) => mine?.has(id))) } : null,
    createdAt: r.created_at as string,
    replyToSeq: r.reply_to_seq == null ? null : Number(r.reply_to_seq),
    rev: Number(r.rev ?? 0),
    editedAt: (r.edited_at as string | null) ?? null,
    deletedAt: (r.deleted_at as string | null) ?? null,
    hidden: !!r.hidden,
    forwarded: !!r.forwarded,
    starred: !!r.starred,
  }
}
