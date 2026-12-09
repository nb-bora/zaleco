// Lance un sondage (organisateur) : une question, 2 à 6 choix, un seul sondage ouvert à la fois.
import { z } from 'zod'

const Body = z.object({
  question: z.string().trim().min(1).max(200),
  options: z.array(z.string().trim().min(1).max(120)).min(2).max(6),
})

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  if (new Set(body.options.map(o => o.toLowerCase())).size !== body.options.length)
    throw createError({ statusCode: 400, message: 'Les choix doivent être différents.', data: { field: 'options' } })
  return withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut lancer un sondage." })
    const [open] = await tx`SELECT id FROM call_polls WHERE call_id = ${callId} AND status = 'open'`
    if (open) throw createError({ statusCode: 409, message: 'Un sondage est déjà ouvert. Clôturez-le avant d\'en lancer un autre.', data: { code: 'POLL_OPEN' } })
    const [poll] = await tx`INSERT INTO call_polls (org_id, call_id, question, created_by) VALUES (${orgId}, ${callId}, ${body.question}, ${user.id}) RETURNING id`
    const options = body.options.map((label, position) => ({ org_id: orgId, poll_id: poll!.id as string, position, label }))
    await tx`INSERT INTO call_poll_options ${tx(options, 'org_id', 'poll_id', 'position', 'label')}`
    return { id: poll!.id as string }
  })
})
