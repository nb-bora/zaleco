import { z } from 'zod'
import { DEFAULT_DURATION_MIN } from '../../../../utils/meetings'

const Query = z.object({
  start: z.string().datetime({ offset: true }),
  durationMin: z.coerce.number().int().min(5).max(720).default(DEFAULT_DURATION_MIN),
  /** Réunion en cours de modification : ses propres réservations ne comptent pas comme un conflit. */
  ignoreCallId: z.string().uuid().optional(),
})

// Ressources déjà prises (réservation acceptée) ou demandées (en attente) sur un créneau : pour griser les salles dans le sélecteur.
// Informe seulement : la décision se prend à la réservation, sous verrou.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const start = new Date(q.start)
  const end = new Date(start.getTime() + q.durationMin * 60_000)
  const rows = await withOrg(orgId, tx => tx`
    SELECT cr.resource_id, cr.status FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id
     WHERE cr.resource_id IS NOT NULL AND cr.status IN ('accepted', 'pending')
       AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND c.scheduled_at IS NOT NULL
       AND (${q.ignoreCallId ?? null}::uuid IS NULL OR c.id <> ${q.ignoreCallId ?? null}::uuid)
       AND c.scheduled_at < ${end} AND c.scheduled_at + COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) * interval '1 minute' > ${start}`)
  return {
    busy: [...new Set(rows.filter(r => r.status === 'accepted').map(r => r.resource_id as string))],
    pending: [...new Set(rows.filter(r => r.status === 'pending').map(r => r.resource_id as string))],
  }
})
