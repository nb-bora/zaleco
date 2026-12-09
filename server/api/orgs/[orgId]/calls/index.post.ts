import { z } from 'zod'

const Body = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().uuid().optional(),
})

// Crée une réunion (instantanée, ou rattachée à une discussion).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  livekitConfig()
  return withOrg(orgId, async (tx) => {
    if (body.conversationId) await assertParticipant(tx, body.conversationId, user.id)
    // Un seul appel actif par discussion : on rejoint celui qui existe plutôt que d'en créer un second.
    if (body.conversationId) {
      const [open] = await tx`SELECT * FROM calls WHERE conversation_id = ${body.conversationId} AND ended_at IS NULL ORDER BY created_at DESC LIMIT 1`
      if (open) return { ...toCall(open), existing: true }
    }
    for (let i = 0; i < 5; i++) {
      try {
        const [r] = await tx.savepoint(sp => sp`
          INSERT INTO calls (org_id, code, title, conversation_id, created_by)
          VALUES (${orgId}, ${meetingCode()}, ${body.title ?? null}, ${body.conversationId ?? null}, ${user.id}) RETURNING *`)
        await audit(tx, { orgId, actorId: user.id, action: 'call.created', target: r!.id })
        setResponseStatus(event, 201)
        return { ...toCall(r!), existing: false }
      } catch (e: any) {
        if (e?.code !== '23505') throw e // collision de code (très improbable) : on retente
      }
    }
    throw createError({ statusCode: 503, message: 'Impossible de créer la réunion, réessayez.' })
  })
})
