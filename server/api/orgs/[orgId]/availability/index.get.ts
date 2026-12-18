import { z } from 'zod'
import { STATUS_LABEL, type StatusKind } from '../../../../../shared/utils/calendar-settings.ts'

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

// Disponibilité des personnes données : plages occupées (réunions planifiées dont elles sont l'organisateur ou un invité, annulées et
// terminées exclues). Le titre n'est donné que si la personne partage « tous les détails » (ou à un administrateur, ou à soi-même) ;
// une personne qui ne partage pas son agenda est listée dans `hidden`.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const ids = [...new Set(q.userIds.split(',').map(s => s.trim()).filter(Boolean))]
  if (!Ids.safeParse(ids).success) throw createError({ statusCode: 400, message: 'Identifiants de personnes invalides.' })
  if (!ids.length) return { busy: [], hidden: [] as string[] }

  return withOrg(orgId, async (tx) => {
    // Partage : chacun choisit ce qu'il montre (rien, libre/occupé, détails) ; les administrateurs voient toujours tout.
    const levels = await sharingOf(tx, ids, await calendarSettings(tx))
    const admin = role !== 'member'
    const hidden = admin ? [] : ids.filter(id => id !== user.id && levels.get(id) === 'none')
    const shown = ids.filter(id => !hidden.includes(id))
    if (!shown.length) return { busy: [], hidden }
    const rows = await tx`
      SELECT p.uid AS user_id, c.title, c.scheduled_at, COALESCE(c.duration_min, 60) AS duration_min
        FROM calls c
        JOIN LATERAL (
          SELECT c.created_by AS uid
          UNION
          SELECT i.user_id AS uid FROM call_invitees i WHERE i.call_id = c.id
        ) p ON p.uid = ANY(${shown}::uuid[])
       WHERE c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL AND c.ended_at IS NULL
         AND c.scheduled_at < ${q.to} AND c.scheduled_at + COALESCE(c.duration_min, 60) * interval '1 minute' > ${q.from}
         AND (${q.exclude ?? null}::uuid IS NULL OR c.id <> ${q.exclude ?? null}::uuid)
       ORDER BY c.scheduled_at`
    // Absences et temps de concentration programmés : occupé aussi (libellé donné aux mêmes personnes que le titre d'une réunion).
    const blocks = await tx`
      SELECT user_id, kind, starts_at, ends_at FROM user_status_blocks
       WHERE user_id = ANY(${shown}::uuid[]) AND starts_at < ${q.to} AND ends_at > ${q.from} ORDER BY starts_at`
    const statusBusy = blocks.map(b => ({
      userId: b.user_id as string,
      start: new Date(b.starts_at as string).toISOString(),
      end: new Date(b.ends_at as string).toISOString(),
      ...((admin || b.user_id === user.id || levels.get(b.user_id as string) === 'all') ? { title: STATUS_LABEL[b.kind as StatusKind] } : {}),
    }))
    return {
      hidden,
      busy: [...statusBusy, ...rows.map((r) => {
        const start = new Date(r.scheduled_at as string | Date)
        return {
          userId: r.user_id as string,
          start: start.toISOString(),
          end: new Date(start.getTime() + Number(r.duration_min) * 60_000).toISOString(),
          ...((admin || r.user_id === user.id || levels.get(r.user_id) === 'all') ? { title: (r.title ?? 'Réunion ZALEKO') as string } : {}),
        }
      })],
    }
  })
})
