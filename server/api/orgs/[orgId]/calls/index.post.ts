import { z } from 'zod'
import { MAX_OCCURRENCES } from '../../../../../shared/utils/recurrence.ts'
import { MAX_RESOURCES_PER_MEETING } from '../../../../../shared/utils/bookings.ts'
import { mailNotices, slotOf, syncBookings, type Notice } from '../../../../utils/bookings'
import { assertQuota } from '../../../../utils/quotas'
import { assertCanUseGroup } from '../../../../utils/groups'
import { MAX_AHEAD_MS, insertSeries, planSeries, mailSeries } from '../../../../utils/series'

// Règle de répétition : une fin obligatoire, soit une date, soit un nombre de réunions.
const Recurrence = z.object({
  freq: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.number().int().min(1).max(12).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  count: z.number().int().min(2).max(MAX_OCCURRENCES).optional(),
}).refine(r => (r.until === undefined) !== (r.count === undefined), { message: 'Choisissez une fin : une date ou un nombre de réunions.' })

const Body = z.object({
  recurrence: Recurrence.optional(),
  title: z.string().trim().min(1).max(80).optional(),
  conversationId: z.string().uuid().optional(),
  // Planification : si scheduledAt est présent, la réunion est planifiée (sinon instantanée).
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  description: z.string().trim().max(2000).optional(),
  inviteeIds: z.array(z.string().uuid()).max(MAX_INVITEES).optional(),
  /** Salles et ressources à réserver (réunions planifiées). Chaque ressource applique sa propre politique d'acceptation. */
  resourceIds: z.array(z.string().uuid()).max(MAX_RESOURCES_PER_MEETING).optional(),
  /** Agenda de groupe auquel rattacher la réunion (il faut en être membre). */
  groupId: z.string().uuid().optional(),
})

// Crée une réunion : instantanée, rattachée à une discussion, ou planifiée (date, durée, invités, e-mails avec agenda).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  livekitConfig()

  const scheduled = body.scheduledAt ? new Date(body.scheduledAt) : null
  if (scheduled) {
    if (scheduled.getTime() < Date.now() - 5 * 60_000) throw createError({ statusCode: 400, message: 'La date de la réunion est déjà passée.', data: { field: 'scheduledAt' } })
    if (scheduled.getTime() > Date.now() + MAX_AHEAD_MS) throw createError({ statusCode: 400, message: 'Planifiez au plus un an à l\'avance.', data: { field: 'scheduledAt' } })
    if (!body.title) throw createError({ statusCode: 400, message: 'Donnez un titre à la réunion planifiée.', data: { field: 'title' } })
  } else if (body.inviteeIds?.length || body.description || body.durationMin || body.recurrence || body.resourceIds?.length || body.groupId) {
    throw createError({ statusCode: 400, message: 'Invités, durée, description, récurrence et salles ne concernent que les réunions planifiées.' })
  }
  if (body.recurrence && !scheduled) throw createError({ statusCode: 400, message: 'La récurrence exige une date de début.', data: { field: 'scheduledAt' } })
  const tz = user.timezone
  const settings = scheduled ? await withOrg(orgId, tx => calendarSettings(tx)) : null
  const durationMin = body.durationMin ?? settings?.defaultDurationMin ?? DEFAULT_DURATION_MIN
  const plan = body.recurrence && scheduled ? planSeries(body.recurrence, scheduled, tz) : null
  if (body.recurrence && (!plan || !plan.instants.length)) throw createError({ statusCode: 400, message: 'Aucune réunion ne tombe dans cette période.', data: { field: 'recurrence' } })

  const notices: Notice[] = []
  if (plan) {
    const made = await withOrg(orgId, async (tx) => {
      if (body.conversationId) await assertParticipant(tx, body.conversationId, user.id)
      if (body.groupId) await assertCanUseGroup(tx, body.groupId, user.id, role)
      const ids = [...new Set((body.inviteeIds ?? []).map(s => s.toLowerCase()))].filter(id => id !== user.id)
      await assertQuota(tx, user.id, { events: plan.instants.length, invitations: ids.length * plan.instants.length })
      const out = await insertSeries(tx, {
        orgId, userId: user.id, plan, tz, title: body.title ?? null, description: body.description || null,
        durationMin, conversationId: body.conversationId ?? null, inviteeIds: ids,
        code: meetingCode,
      })
      if (body.groupId) await tx`UPDATE calls SET group_id = ${body.groupId} WHERE series_id = ${out.series.id}`
      const me = await personById(tx, user.id)
      const booked = await syncBookings(tx, orgId, me, out.calls.map(slotOf), notices, { wanted: body.resourceIds ?? [] })
      await audit(tx, { orgId, actorId: user.id, action: 'call.series_created', target: out.series.id, meta: { occurrences: out.calls.length, invitees: out.invited.length, resources: booked.length } })
      return { ...out, booked }
    })
    setResponseStatus(event, 201)
    const organizer = await personById(useDb() as any, user.id)
    mailNotices(event, notices)
    archiveSeries(event, orgId, made.series, made.calls, organizer, 'new')
    mailSeries(event, made.series, made.calls, organizer, made.invited, 'new')
    const first = [...made.calls].sort((a, b) => new Date(a.original_start).getTime() - new Date(b.original_start).getTime())[0]
    return { ...toCall(first), existing: false, invited: made.invited.length, seriesId: made.series.id, occurrences: made.calls.length, bookings: made.booked }
  }

  const result = await withOrg(orgId, async (tx) => {
    if (body.conversationId) await assertParticipant(tx, body.conversationId, user.id)
    if (body.groupId) await assertCanUseGroup(tx, body.groupId, user.id, role)
    await assertQuota(tx, user.id, { events: 1, invitations: scheduled ? new Set((body.inviteeIds ?? []).filter(id => id !== user.id)).size : 0 })
    // Un seul appel instantané actif par discussion : on rejoint celui qui existe plutôt que d'en créer un second.
    if (body.conversationId && !scheduled) {
      const [open] = await tx`SELECT * FROM calls WHERE conversation_id = ${body.conversationId} AND ended_at IS NULL AND scheduled_at IS NULL ORDER BY created_at DESC LIMIT 1`
      if (open) return { call: open, existing: true, invited: [] as Person[], booked: [] as Awaited<ReturnType<typeof syncBookings>> }
    }
    for (let i = 0; i < 5; i++) {
      try {
        const [r] = await tx.savepoint(sp => sp`
          INSERT INTO calls (org_id, code, title, conversation_id, created_by, scheduled_at, duration_min, description, group_id)
          VALUES (${orgId}, ${meetingCode()}, ${body.title ?? null}, ${body.conversationId ?? null}, ${user.id},
                  ${scheduled}, ${scheduled ? durationMin : null}, ${scheduled ? (body.description || null) : null}, ${body.groupId ?? null}) RETURNING *`)
        let invited: Person[] = []
        if (scheduled) {
          const ids = [...new Set((body.inviteeIds ?? []).map(s => s.toLowerCase()))].filter(id => id !== user.id)
          invited = await orgPeople(tx, orgId, ids)
          if (invited.length) await tx`INSERT INTO call_invitees ${tx(invited.map(p => ({ org_id: orgId, call_id: r!.id, user_id: p.id })))}`
        }
        let booked: Awaited<ReturnType<typeof syncBookings>> = []
        if (scheduled && body.resourceIds?.length) booked = await syncBookings(tx, orgId, await personById(tx, user.id), [slotOf(r!)], notices, { wanted: body.resourceIds })
        await audit(tx, { orgId, actorId: user.id, action: scheduled ? 'call.scheduled' : 'call.created', target: r!.id, meta: scheduled ? { at: scheduled.toISOString(), invitees: invited.length, resources: booked.length } : {} })
        return { call: r!, existing: false, invited, booked }
      } catch (e: any) {
        if (e?.code !== '23505') throw e // collision de code (très improbable) : on retente
      }
    }
    throw createError({ statusCode: 503, message: 'Impossible de créer la réunion, réessayez.' })
  })

  if (!result.existing) setResponseStatus(event, 201)
  mailNotices(event, notices)
  if (scheduled && !result.existing) {
    const organizer = await personById(useDb() as any, user.id)
    mailInvitees(event, result.call as unknown as MeetingRow, organizer, result.invited, 'new')
    archiveSingle(event, orgId, result.call as unknown as MeetingRow, organizer, result.invited, 'new')
  }
  return { ...toCall(result.call), existing: result.existing, invited: result.invited.length, bookings: result.booked }
})
