import { z } from 'zod'

// Synchronisation par curseur : after=<seq> (nouveaux messages, ordre croissant),
// before=<seq> (historique plus ancien) ou rien (les plus récents).
const Query = z.object({
  after: z.coerce.number().int().min(0).optional(),
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const { user } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)

  return withOrg(orgId, async (tx) => {
    const { lastReadSeq } = await assertParticipant(tx, convId, user.id)
    const base = tx`
      SELECT m.id, m.seq, m.sender_id, u.display_name AS sender_name, m.client_msg_id, m.body, m.created_at
        FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ${convId}`
    let rows
    if (q.after !== undefined) {
      rows = await tx`${base} AND m.seq > ${q.after} ORDER BY m.seq ASC LIMIT ${q.limit + 1}`
    } else {
      rows = await tx`${base} ${q.before ? tx`AND m.seq < ${q.before}` : tx``} ORDER BY m.seq DESC LIMIT ${q.limit + 1}`
    }
    const hasMore = rows.length > q.limit
    const page = rows.slice(0, q.limit).map(toMessage)
    if (q.after === undefined) page.reverse()
    const [c] = await tx`SELECT last_seq FROM conversations WHERE id = ${convId}`
    return { messages: page, hasMore, lastSeq: Number(c!.last_seq), lastReadSeq }
  })
})
