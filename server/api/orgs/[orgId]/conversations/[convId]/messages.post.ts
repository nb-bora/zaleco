import { z } from 'zod'

const Body = z.object({
  clientMsgId: z.string().uuid(),
  body: z.string().trim().min(1, 'Message vide').max(8000, 'Message trop long (8000 caractères max.)'),
})

/**
 * Envoi idempotent : renvoyer le même clientMsgId (nouvel essai après coupure réseau)
 * rend le message déjà enregistré, sans doublon.
 * Ordre : la ligne de la conversation est verrouillée (FOR UPDATE) avant toute lecture,
 * ce qui sérialise les envois d'une conversation et garantit des seq contigus.
 */
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const { user } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  const clientMsgId = body.clientMsgId.toLowerCase()

  const { message, duplicate } = await withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    await tx`SELECT 1 FROM conversations WHERE id = ${convId} FOR UPDATE`

    const select = (extra: ReturnType<typeof tx>) => tx`
      SELECT m.id, m.seq, m.sender_id, u.display_name AS sender_name, m.client_msg_id, m.body, m.created_at
        FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ${convId} ${extra}`

    const [existing] = await select(tx`AND m.sender_id = ${user.id} AND m.client_msg_id = ${clientMsgId}`)
    if (existing) return { message: toMessage(existing), duplicate: true }

    const [c] = await tx`
      UPDATE conversations SET last_seq = last_seq + 1, updated_at = now()
       WHERE id = ${convId} RETURNING last_seq`
    const seq = c!.last_seq
    await tx`
      INSERT INTO messages (org_id, conversation_id, seq, sender_id, client_msg_id, body)
      VALUES (${orgId}, ${convId}, ${seq}, ${user.id}, ${clientMsgId}, ${body.body})`
    // L'expéditeur a forcément lu son propre message.
    await tx`UPDATE conversation_members SET last_read_seq = ${seq} WHERE conversation_id = ${convId} AND user_id = ${user.id}`
    const [inserted] = await select(tx`AND m.seq = ${seq}`)
    return { message: toMessage(inserted!), duplicate: false }
  })

  setResponseStatus(event, duplicate ? 200 : 201)
  return { message, duplicate }
})
