import { z } from 'zod'

const Body = z.object({
  agenda: z.string().trim().max(5000).nullable().optional(),
  minutes: z.string().trim().max(20000).nullable().optional(),
}).refine(b => Object.keys(b).length > 0, { message: 'Rien à enregistrer.' })

// Enregistre l'ordre du jour ou le compte rendu (organisateur, co-organisateur ou administrateur).
//  - ordre du jour : jusqu'à la fin de la réunion (figé ensuite) ;
//  - compte rendu : à partir de l'heure prévue, ou une fois la réunion terminée.
// Une réunion annulée ne se modifie plus. Envoyer null ou une chaîne vide efface le champ.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)

  await withOrg(orgId, async (tx) => {
    const [c] = await tx`SELECT * FROM calls WHERE id = ${callId} FOR UPDATE`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur ou un co-organisateur rédige l'ordre du jour et le compte rendu." })
    if (c.cancelled_at) throw createError({ statusCode: 409, message: 'Cette réunion est annulée.' })

    if (body.agenda !== undefined) {
      if (c.ended_at) throw createError({ statusCode: 409, message: "La réunion est terminée : l'ordre du jour est figé." })
      await tx`UPDATE calls SET agenda = ${body.agenda || null} WHERE id = ${callId}`
    }
    if (body.minutes !== undefined) {
      const started = !c.scheduled_at || !!c.ended_at || new Date(c.scheduled_at as string).getTime() <= Date.now()
      if (!started) throw createError({ statusCode: 409, message: "Le compte rendu s'ouvre au début de la réunion." })
      await tx`UPDATE calls SET minutes = ${body.minutes || null}, minutes_updated_at = ${body.minutes ? new Date() : null} WHERE id = ${callId}`
    }
    await audit(tx, { orgId, actorId: user.id, action: 'call.notes_updated', target: callId, meta: { agenda: body.agenda !== undefined, minutes: body.minutes !== undefined } })
  })
  return { ok: true }
})
