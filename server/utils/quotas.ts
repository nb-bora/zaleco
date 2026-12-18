import type { Tx } from './db'
import { QUOTA_WINDOW_HOURS, quotaExceeded, type Usage } from '../../shared/utils/quotas.ts'

/** Réunions créées et invitations envoyées par la personne sur la période glissante. */
export async function usageOf(tx: Tx, userId: string): Promise<Usage> {
  const [e] = await tx`SELECT count(*)::int AS n FROM calls WHERE created_by = ${userId} AND created_at > now() - make_interval(hours => ${QUOTA_WINDOW_HOURS})`
  const [i] = await tx`
    SELECT count(*)::int AS n FROM call_invitees i JOIN calls c ON c.org_id = i.org_id AND c.id = i.call_id
     WHERE c.created_by = ${userId} AND i.invited_at > now() - make_interval(hours => ${QUOTA_WINDOW_HOURS})`
  return { events: e!.n, invitations: i!.n }
}

/** Refuse (429) une demande qui dépasserait les limites d'usage ; tout le monde est soumis aux mêmes limites. */
export async function assertQuota(tx: Tx, userId: string, add: Usage) {
  const msg = quotaExceeded(await usageOf(tx, userId), add)
  if (msg) throw createError({ statusCode: 429, message: msg })
}
