import { z } from 'zod'
import { handoverCalendar } from '../../../../../utils/handover'
import { mails } from '../../../../../utils/mail-templates'

const Body = z.object({
  /** Nouvel organisateur des réunions confiées (par défaut : la personne qui fait la demande). */
  transferTo: z.string().uuid().optional(),
})

// Reprise de l'agenda d'une personne qui part (propriétaires et administrateurs) : ses réunions à venir avec invités ou salles sont
// confiées à un nouvel organisateur, les autres annulées sans bruit ; ses salles, statuts et lieux de travail sont supprimés.
// La personne reste membre : ZALEKO n'a pas de suppression de membre, cette reprise sert aux départs et aux suspensions décidés hors de l'application.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const fromId = uuidParam(event, 'userId')
  const { user, role } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, Body)
  const toId = b.transferTo ?? user.id
  if (toId === fromId) throw createError({ statusCode: 400, message: 'Choisissez un autre organisateur que la personne qui part.', data: { field: 'transferTo' } })

  const out = await withOrg(orgId, async (tx) => {
    const [target] = await tx`SELECT DISTINCT role FROM memberships WHERE org_id = ${orgId} AND user_id = ${fromId}`
    if (!target) throw createError({ statusCode: 404, message: 'Membre introuvable.' })
    if (target.role === 'owner') throw createError({ statusCode: 409, message: 'L\'agenda d\'un propriétaire ne se reprend pas : transférez d\'abord la propriété.' })
    if (target.role === 'admin' && role !== 'owner') throw createError({ statusCode: 403, message: 'Seul un propriétaire peut reprendre l\'agenda d\'un administrateur.' })
    const [dest] = await tx`SELECT DISTINCT user_id FROM memberships WHERE org_id = ${orgId} AND user_id = ${toId}`
    if (!dest) throw createError({ statusCode: 400, message: 'Le nouvel organisateur doit être membre de l\'organisation.', data: { field: 'transferTo' } })
    const r = await handoverCalendar(tx, orgId, fromId, toId)
    const [from] = await tx`SELECT display_name FROM users WHERE id = ${fromId}`
    await audit(tx, { orgId, actorId: user.id, action: 'member.calendar_handover', target: fromId, meta: { to: toId, transferred: r.transferred, cancelled: r.cancelled, left: r.left } })
    return { r, fromName: from!.display_name as string }
  })
  if (out.r.transferred && toId !== user.id) {
    runAfterResponse(event, (async () => {
      const [p] = await useDb()`SELECT email, display_name, timezone FROM users WHERE id = ${toId}`
      if (p) await sendMail(p.email as string, mails.calendarHandover(p.display_name as string, out.fromName, out.r.items, out.r.transferred, p.timezone as string), { userId: toId, template: 'calendar_handover' })
    })())
  }
  const { items: _items, ...summary } = out.r
  return summary
})
