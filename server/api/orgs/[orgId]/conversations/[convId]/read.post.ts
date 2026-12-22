import { z } from 'zod'

const Body = z.object({ seq: z.number().int().min(0) })

// Marqueur de lecture : ne recule jamais (GREATEST), borné au dernier seq existant.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const { user } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    const [r] = await tx`
      UPDATE conversation_members cm
         SET last_read_seq = GREATEST(cm.last_read_seq, LEAST(${body.seq}, c.last_seq)),
             delivered_seq = GREATEST(cm.delivered_seq, cm.last_read_seq, LEAST(${body.seq}, c.last_seq))
        FROM conversations c
       WHERE c.id = cm.conversation_id AND cm.conversation_id = ${convId} AND cm.user_id = ${user.id}
       RETURNING cm.last_read_seq`
    return { lastReadSeq: Number(r!.last_read_seq) }
  })
})
