import { z } from 'zod'

const Envelope = z.object({
  v: z.literal(1),
  sender: z.string().uuid(),
  ct: z.record(z.string().uuid(), z.object({ t: z.union([z.literal(0), z.literal(1)]), b: z.string().min(1).max(20000) })),
})
const Body = z.object({
  clientMsgId: z.string().uuid(),
  // Réponse à un message de la même conversation (numéro d'ordre du message cité).
  replyTo: z.number().int().min(1).optional(),
  // Message transféré depuis une autre conversation (simple mention : le contenu, lui, est envoyé comme n'importe quel message).
  forwarded: z.boolean().default(false),
  // Conversation chiffrée de bout en bout : ciphertext à la place de body (jamais les deux).
  ciphertext: Envelope.optional(),
  body: z.string().trim().max(8000, 'Message trop long (8000 caractères max.)').default(''),
  attachmentIds: z.array(z.string().uuid()).max(MAX_PER_MESSAGE, `${MAX_PER_MESSAGE} pièces jointes au plus par message`).default([]),
}).refine(b => b.body.length > 0 || b.attachmentIds.length > 0 || !!b.ciphertext, { message: 'Message vide', path: ['body'] })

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
  const attachmentIds = [...new Set(body.attachmentIds.map(i => i.toLowerCase()))]
  const mine = await myDeviceIds(user.id)

  const { message, duplicate } = await withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    const [conv] = await tx`SELECT e2ee FROM conversations WHERE id = ${convId} FOR UPDATE`
    if (conv!.e2ee) await checkEnvelope(tx, convId, user.id, body)
    else if (body.ciphertext) throw createError({ statusCode: 400, message: "Cette conversation n'est pas chiffrée de bout en bout." })

    const select = (extra: ReturnType<typeof tx>) => tx`
      SELECT ${messageColumns(tx, user.id)}
        FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ${convId} ${extra}`

    const [existing] = await select(tx`AND m.sender_id = ${user.id} AND m.client_msg_id = ${clientMsgId}`)
    if (existing) return { message: (await hydrateMessages(tx, convId, user.id, [toMessage(existing, mine)]))[0]!, duplicate: true }
    if (body.replyTo) {
      const [target] = await tx`SELECT 1 FROM messages WHERE conversation_id = ${convId} AND seq = ${body.replyTo}`
      if (!target) throw createError({ statusCode: 400, message: 'Le message cité est introuvable dans cette conversation.', data: { code: 'REPLY_TARGET_NOT_FOUND' } })
    }

    const [c] = await tx`
      UPDATE conversations SET last_seq = last_seq + 1, updated_at = now()
       WHERE id = ${convId} RETURNING last_seq`
    const seq = c!.last_seq
    await tx`
      INSERT INTO messages (org_id, conversation_id, seq, sender_id, client_msg_id, body, ciphertext, reply_to_seq, forwarded)
      VALUES (${orgId}, ${convId}, ${seq}, ${user.id}, ${clientMsgId}, ${body.body}, ${body.ciphertext ? tx.json(body.ciphertext) : null}, ${body.replyTo ?? null}, ${body.forwarded})`
    if (attachmentIds.length) {
      // Seules ses propres pièces jointes, de cette conversation, pas encore utilisées : sinon tout est annulé.
      const linked = await tx`
        UPDATE attachments SET message_seq = ${seq}
         WHERE id = ANY(${attachmentIds}::uuid[]) AND conversation_id = ${convId} AND uploader_id = ${user.id} AND message_seq IS NULL
        RETURNING id`
      if (linked.length !== attachmentIds.length) attachmentError(400, 'BAD_ATTACHMENT', 'Une pièce jointe est introuvable ou déjà utilisée. Rajoutez-la puis réessayez.')
    }
    // L'expéditeur a forcément lu son propre message.
    await tx`UPDATE conversation_members SET last_read_seq = ${seq}, delivered_seq = ${seq} WHERE conversation_id = ${convId} AND user_id = ${user.id}`
    const [inserted] = await select(tx`AND m.seq = ${seq}`)
    return { message: (await hydrateMessages(tx, convId, user.id, [toMessage(inserted!, mine)]))[0]!, duplicate: false }
  })

  setResponseStatus(event, duplicate ? 200 : 201)
  return { message, duplicate }
})

/**
 * Conversation chiffrée : l'enveloppe doit venir d'un appareil actif de l'expéditeur, ne cibler que des appareils
 * actifs des participants, et couvrir au moins un appareil de chaque autre participant (sinon le message serait perdu).
 * Le texte ne voyage que dans l'enveloppe (body vide). Les pièces jointes sont autorisées : ce sont des blobs déjà chiffrés
 * par le navigateur (le téléversement vers une conversation chiffrée refuse tout fichier en clair), leur clé est dans l'enveloppe.
 */
async function checkEnvelope(tx: Tx, convId: string, userId: string, body: z.infer<typeof Body>) {
  const env = body.ciphertext
  if (!env || body.body)
    throw createError({ statusCode: 400, message: 'Cette conversation est chiffrée de bout en bout : le message doit être chiffré (texte et clés des fichiers dans l\'enveloppe).', data: { code: 'E2EE_REQUIRED' } })
  const rows = await tx`
    SELECT d.id, d.user_id FROM e2ee_devices d JOIN conversation_members m ON m.user_id = d.user_id
     WHERE m.conversation_id = ${convId} AND d.revoked_at IS NULL`
  const owner = new Map(rows.map(r => [r.id as string, r.user_id as string]))
  if (owner.get(env.sender) !== userId) throw createError({ statusCode: 409, message: 'Appareil expéditeur inconnu.', data: { code: 'E2EE_STALE' } })
  const targets = Object.keys(env.ct)
  if (targets.length > 50 || targets.some(id => !owner.has(id))) throw createError({ statusCode: 409, message: "Liste d'appareils périmée : réessayez.", data: { code: 'E2EE_STALE' } })
  const members = await tx`SELECT user_id FROM conversation_members WHERE conversation_id = ${convId} AND user_id <> ${userId}`
  for (const m of members)
    if (!targets.some(id => owner.get(id) === m.user_id)) throw createError({ statusCode: 409, message: "Un participant n'a aucun appareil de chiffrement.", data: { code: 'E2EE_STALE' } })
}
