import { z } from 'zod'

const MAX_AHEAD_MS = 366 * 86_400_000

const Body = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().uuid().optional(),
  // Planification : si scheduledAt est présent, la réunion est planifiée (sinon instantanée).
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  description: z.string().trim().max(2000).optional(),
  inviteeIds: z.array(z.string().uuid()).max(MAX_INVITEES).optional(),
})

// Crée une réunion : instantanée, rattachée à une discussion, ou planifiée (date, durée, invités, e-mails avec agenda).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  livekitConfig()

  const scheduled = body.scheduledAt ? new Date(body.scheduledAt) : null
  if (scheduled) {
    if (scheduled.getTime() < Date.now() - 5 * 60_000) throw createError({ statusCode: 400, message: 'La date de la réunion est déjà passée.', data: { field: 'scheduledAt' } })
    if (scheduled.getTime() > Date.now() + MAX_AHEAD_MS) throw createError({ statusCode: 400, message: 'Planifiez au plus un an à l\'avance.', data: { field: 'scheduledAt' } })
    if (!body.title) throw createError({ statusCode: 400, message: 'Donnez un titre à la réunion planifiée.', data: { field: 'title' } })
  } else if (body.inviteeIds?.length || body.description || body.durationMin) {
    throw createError({ statusCode: 400, message: 'Invités, durée et description ne concernent que les réunions planifiées.' })
  }

  const result = await withOrg(orgId, async (tx) => {
    if (body.conversationId) await assertParticipant(tx, body.conversationId, user.id)
    // Un seul appel instantané actif par discussion : on rejoint celui qui existe plutôt que d'en créer un second.
    if (body.conversationId && !scheduled) {
      const [open] = await tx`SELECT * FROM calls WHERE conversation_id = ${body.conversationId} AND ended_at IS NULL AND scheduled_at IS NULL ORDER BY created_at DESC LIMIT 1`
      if (open) return { call: open, existing: true, invited: [] as Person[] }
    }
    for (let i = 0; i < 5; i++) {
      try {
        const [r] = await tx.savepoint(sp => sp`
          INSERT INTO calls (org_id, code, title, conversation_id, created_by, scheduled_at, duration_min, description)
          VALUES (${orgId}, ${meetingCode()}, ${body.title ?? null}, ${body.conversationId ?? null}, ${user.id},
                  ${scheduled}, ${scheduled ? (body.durationMin ?? DEFAULT_DURATION_MIN) : null}, ${scheduled ? (body.description || null) : null}) RETURNING *`)
        let invited: Person[] = []
        if (scheduled) {
          const ids = [...new Set((body.inviteeIds ?? []).map(s => s.toLowerCase()))].filter(id => id !== user.id)
          invited = await orgPeople(tx, orgId, ids)
          if (invited.length) await tx`INSERT INTO call_invitees ${tx(invited.map(p => ({ org_id: orgId, call_id: r!.id, user_id: p.id })))}`
        }
        await audit(tx, { orgId, actorId: user.id, action: scheduled ? 'call.scheduled' : 'call.created', target: r!.id, meta: scheduled ? { at: scheduled.toISOString(), invitees: invited.length } : {} })
        return { call: r!, existing: false, invited }
      } catch (e: any) {
        if (e?.code !== '23505') throw e // collision de code (très improbable) : on retente
      }
    }
    throw createError({ statusCode: 503, message: 'Impossible de créer la réunion, réessayez.' })
  })

  if (!result.existing) setResponseStatus(event, 201)
  if (scheduled && !result.existing) {
    const organizer = await personById(useDb() as any, user.id)
    mailInvitees(event, result.call as unknown as MeetingRow, organizer, result.invited, 'new')
  }
  return { ...toCall(result.call), existing: result.existing, invited: result.invited.length }
})
