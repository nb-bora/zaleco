import { z } from 'zod'

const MAX_RANGE_MS = 48 * 3_600_000 // on choisit un créneau, pas une semaine

const Query = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  /** Personnes à contrôler, séparées par des virgules (par défaut côté interface : les invités). */
  userIds: z.string().max(4000).default(''),
  /** Réunion à ignorer (celle qu'on est en train de modifier). */
  exclude: z.string().uuid().optional(),
}).refine(q => new Date(q.to).getTime() > new Date(q.from).getTime() && new Date(q.to).getTime() - new Date(q.from).getTime() <= MAX_RANGE_MS, { message: 'Plage invalide (48 heures au maximum).' })

const Ids = z.array(z.string().uuid()).max(MAX_INVITEES)

// Disponibilité des personnes données : renvoie seulement les plages occupées (réunions planifiées dont elles sont
// l'organisateur ou un invité, annulées et terminées exclues). Aucun titre ni détail d'une autre réunion n'est révélé.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const ids = [...new Set(q.userIds.split(',').map(s => s.trim()).filter(Boolean))]
  if (!Ids.safeParse(ids).success) throw createError({ statusCode: 400, message: 'Identifiants de personnes invalides.' })
  if (!ids.length) return { busy: [] }

  return withOrg(orgId, async (tx) => {
    const rows = await tx`
      SELECT p.uid AS user_id, c.scheduled_at, COALESCE(c.duration_min, 60) AS duration_min
        FROM calls c
        JOIN LATERAL (
          SELECT c.created_by AS uid
          UNION
          SELECT i.user_id AS uid FROM call_invitees i WHERE i.call_id = c.id
        ) p ON p.uid = ANY(${ids}::uuid[])
       WHERE c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.ended_at IS NULL
         AND c.scheduled_at < ${q.to} AND c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' > ${q.from}
         AND (${q.exclude ?? null}::uuid IS NULL OR c.id <> ${q.exclude ?? null}::uuid)
       ORDER BY c.scheduled_at`
    return {
      busy: rows.map((r) => {
        const start = new Date(r.scheduled_at as string | Date)
        return {
          userId: r.user_id as string,
          start: start.toISOString(),
          end: new Date(start.getTime() + Number(r.duration_min) * 60_000).toISOString(),
        }
      }),
    }
  })
})
