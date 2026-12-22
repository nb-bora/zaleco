import { z } from 'zod'
import { MESSAGE_EDIT_WINDOW_MIN } from '../../../../../../../../shared/utils/messages.ts'

// Modifier le texte d'un de MES messages, pendant MESSAGE_EDIT_WINDOW_MIN minutes.
// Impossible dans une conversation chiffrée de bout en bout : le serveur ne peut pas réécrire un chiffré.
const Body = z.object({ body: z.string().trim().min(1, 'Un message ne peut pas être vide.').max(8000, 'Message trop long (8000 caractères max.)') })

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const seq = Number(getRouterParam(event, 'seq'))
  if (!Number.isInteger(seq) || seq < 1) throw createError({ statusCode: 400, message: 'Message invalide' })
  const { user } = await requireMember(event, orgId)
  const { body } = await parseBody(event, Body)
  const mine = await myDeviceIds(user.id)

  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    const [conv] = await tx`SELECT e2ee FROM conversations WHERE id = ${convId} FOR UPDATE` // verrou de la conversation en premier (comme l'envoi)
    const [m] = await tx`
      SELECT sender_id, body, deleted_at, (now() - created_at) > make_interval(mins => ${MESSAGE_EDIT_WINDOW_MIN}) AS expired
        FROM messages WHERE conversation_id = ${convId} AND seq = ${seq}`
    if (!m) throw createError({ statusCode: 404, message: 'Message introuvable' })
    if (m.sender_id !== user.id) throw createError({ statusCode: 403, message: 'Vous ne pouvez modifier que vos propres messages.', data: { code: 'NOT_AUTHOR' } })
    if (m.deleted_at) throw createError({ statusCode: 409, message: 'Ce message a été supprimé.', data: { code: 'MESSAGE_DELETED' } })
    if (conv!.e2ee) throw createError({ statusCode: 409, message: 'Dans une conversation chiffrée de bout en bout, un message envoyé ne peut pas être modifié : supprimez-le puis renvoyez-le.', data: { code: 'E2EE_EDIT_UNSUPPORTED' } })
    if (m.expired) throw createError({ statusCode: 403, message: `Un message ne peut être modifié que pendant ${MESSAGE_EDIT_WINDOW_MIN} minutes après son envoi.`, data: { code: 'EDIT_WINDOW_EXPIRED' } })
    if (m.body !== body) {
      await tx`UPDATE messages SET body = ${body}, edited_at = now() WHERE conversation_id = ${convId} AND seq = ${seq}`
      await bumpRev(tx, convId, seq)
    }
    const [row] = await tx`SELECT ${messageColumns(tx, user.id)} FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ${convId} AND m.seq = ${seq}`
    return { message: (await hydrateMessages(tx, convId, user.id, [toMessage(row!, mine)]))[0]! }
  })
})
