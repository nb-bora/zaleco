// Vérifie, DANS la transaction d'organisation, que l'utilisateur participe à la conversation.
// 404 si la conversation n'existe pas, appartient à une autre organisation (invisible via RLS) ou n'inclut pas l'utilisateur.
export async function assertParticipant(tx: Tx, conversationId: string, userId: string) {
  const [m] = await tx`
    SELECT last_read_seq FROM conversation_members WHERE conversation_id = ${conversationId} AND user_id = ${userId}`
  if (!m) throw createError({ statusCode: 404, message: 'Conversation introuvable' })
  return { lastReadSeq: Number(m.last_read_seq) }
}

export function toMessage(r: Record<string, any>) {
  return {
    id: r.id as string,
    seq: Number(r.seq),
    senderId: r.sender_id as string,
    senderName: r.sender_name as string,
    clientMsgId: r.client_msg_id as string,
    body: r.body as string,
    createdAt: r.created_at as string,
  }
}
