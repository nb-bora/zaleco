import { z } from 'zod'

// Synchronisation par curseur : after=<seq> (nouveaux messages, ordre croissant),
// before=<seq> (historique plus ancien) ou rien (les plus récents).
// sinceRev=<révision> : renvoie aussi, dans `changed`, les messages modifiés depuis (réactions, etc.) ;
// `rev` est la révision courante à fournir au prochain appel.
const Query = z.object({
  after: z.coerce.number().int().min(0).optional(),
  before: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  sinceRev: z.coerce.number().int().min(0).optional(),
})

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const { user } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const mine = await myDeviceIds(user.id)

  return withOrg(orgId, async (tx) => {
    const { lastReadSeq } = await assertParticipant(tx, convId, user.id)
    // La révision est lue AVANT les messages : une modification survenue entre les deux sera reprise au prochain appel.
    const [head] = await tx`SELECT last_rev FROM conversations WHERE id = ${convId}`
    const rev = Number(head!.last_rev)
    const base = tx`
      SELECT ${messageColumns(tx, user.id)}
        FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ${convId}`
    // Les messages que j'ai supprimés « pour moi » ne figurent plus dans les pages ; le flux de modifications, lui, les signale (hidden).
    const visible = tx`AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.conversation_id = m.conversation_id AND h.message_seq = m.seq AND h.user_id = ${user.id})`
    let rows
    if (q.after !== undefined) {
      rows = await tx`${base} AND m.seq > ${q.after} ${visible} ORDER BY m.seq ASC LIMIT ${q.limit + 1}`
    } else {
      rows = await tx`${base} ${q.before ? tx`AND m.seq < ${q.before}` : tx``} ${visible} ORDER BY m.seq DESC LIMIT ${q.limit + 1}`
    }
    const hasMore = rows.length > q.limit
    let page = await hydrateMessages(tx, convId, user.id, rows.slice(0, q.limit).map(r => toMessage(r, mine)))
    if (q.after === undefined) page = page.reverse()
    const changedRows = q.sinceRev === undefined ? [] : await tx`${base} AND m.rev > ${q.sinceRev} ORDER BY m.rev ASC LIMIT 200`
    const changed = await hydrateMessages(tx, convId, user.id, changedRows.map(r => toMessage(r, mine)))
    const [c] = await tx`SELECT last_seq FROM conversations WHERE id = ${convId}`
    // Les épinglés accompagnent chaque lecture (3 au plus) : le fil les affiche même si le message est plus ancien que la page chargée.
    const pins = await loadPins(tx, convId, user.id)
    return { messages: page, changed, hasMore, lastSeq: Number(c!.last_seq), lastReadSeq, rev, pins }
  })
})
