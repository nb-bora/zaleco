// Automatisations des salles, exécutées par la tâche planifiée (chaque minute) : libération des salles inutilisées, planning quotidien.
import { RELEASE_RULES } from '../../shared/utils/bookings.ts'
import { withOrg } from './db'
import { DEFAULT_DURATION_MIN, personById, type Person } from './meetings'
import { managersOf, sendNotices, type Notice } from './bookings'
import { mails } from './mail-templates'

/**
 * Libère les salles dont la réunion n'a plus personne : toutes les personnes invitées ont décliné (il ne reste que l'organisateur).
 * Écartés : salles exemptées, salles de 20 places ou plus, réunions de plus de 4 h, réunions sans invité, réunions qui commencent
 * dans moins de 10 minutes (trop tard pour que quelqu'un d'autre en profite) ou déjà commencées.
 * Seules les organisations qui ont activé l'option sont traitées. Retourne le nombre de réservations libérées.
 */
export async function releaseUnusedRooms(base = appUrl()): Promise<number> {
  const db = useDb()
  const orgs = await db.begin(async (tx) => {
    await tx`SELECT set_config('app.cron', 'on', true)`
    return (await tx`SELECT org_id FROM calendar_settings WHERE release_unused`).map(r => r.org_id as string)
  })
  let released = 0
  for (const orgId of orgs) {
    const notices: Notice[] = []
    released += await withOrg(orgId, async (tx) => {
      const rows = await tx`
        UPDATE call_resources cr SET status = 'declined', decline_reason = 'Libérée automatiquement : tous les invités ont décliné.',
               decided_at = now(), auto_action = 'released'
          FROM calls c, resources r
         WHERE c.org_id = cr.org_id AND c.id = cr.call_id AND r.org_id = cr.org_id AND r.id = cr.resource_id
           AND cr.status = 'accepted' AND r.exempt_release = false AND r.capacity <= ${RELEASE_RULES.maxCapacity}
           AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND c.scheduled_at > now() + ${RELEASE_RULES.minLeadMin} * interval '1 minute'
           AND COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) <= ${RELEASE_RULES.maxDurationMin}
           AND EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id)
           AND NOT EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.rsvp <> 'no')
        RETURNING cr.name_snapshot, c.title, c.scheduled_at, c.created_by`
      const groups = new Map<string, { by: string, name: string, title: string | null, dates: Date[] }>()
      for (const r of rows) {
        const k = `${r.created_by}|${r.name_snapshot}|${r.title}`
        const g = groups.get(k) ?? { by: r.created_by as string, name: r.name_snapshot as string, title: r.title as string | null, dates: [] as Date[] }
        g.dates.push(new Date(r.scheduled_at)); groups.set(k, g)
      }
      for (const g of groups.values()) {
        const organizer = await personById(tx, g.by)
        notices.push({ kind: 'declined', to: [organizer], resource: g.name, label: g.title ?? 'Réunion ZALEKO', dates: g.dates.sort((a, b) => a.getTime() - b.getTime()), by: organizer, reason: 'Libérée automatiquement : tous les invités ont décliné.' })
        await audit(tx, { orgId, actorId: null, action: 'booking.released', target: null, meta: { resource: g.name, dates: g.dates.length } })
      }
      return rows.length
    })
    await sendNotices(notices, base).catch((e) => { console.warn('[salles] avis de libération non envoyés :', (e as Error).message) })
  }
  return released
}

/**
 * Planning du jour (jour UTC) des ressources abonnées, envoyé une fois par jour aux gestionnaires, à partir de `afterHourUtc`.
 * Une ressource sans réservation ce jour-là n'envoie rien. Retourne le nombre d'e-mails envoyés.
 */
export async function sendDailySchedules(afterHourUtc = 5): Promise<number> {
  const now = new Date()
  if (now.getUTCHours() < afterHourUtc) return 0
  const db = useDb()
  const due = await db.begin(async (tx) => {
    await tx`SELECT set_config('app.cron', 'on', true)`
    return await tx`
      UPDATE resources SET daily_sent_on = (now() AT TIME ZONE 'UTC')::date
       WHERE id IN (SELECT id FROM resources WHERE notify_daily AND daily_sent_on IS DISTINCT FROM (now() AT TIME ZONE 'UTC')::date FOR UPDATE SKIP LOCKED)
      RETURNING id, org_id`
  })
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const to = new Date(from.getTime() + 86_400_000)
  let sent = 0
  for (const r of due) {
    const { items, managers, name } = await withOrg(r.org_id, async (tx) => {
      const rows = await tx`
        SELECT cr.name_snapshot, c.title, c.scheduled_at, COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) AS dur, u.display_name
          FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id JOIN users u ON u.id = c.created_by
         WHERE cr.resource_id = ${r.id} AND cr.status = 'accepted' AND c.cancelled_at IS NULL AND c.scheduled_at >= ${from} AND c.scheduled_at < ${to}
         ORDER BY c.scheduled_at`
      return {
        name: (rows[0]?.name_snapshot ?? '') as string,
        managers: await managersOf(tx, r.org_id, r.id, false) as Person[],
        items: rows.map(x => ({ start: new Date(x.scheduled_at), end: new Date(new Date(x.scheduled_at).getTime() + Number(x.dur) * 60_000), title: (x.title ?? 'Réunion ZALEKO') as string, organizer: x.display_name as string })),
      }
    })
    if (!items.length) continue
    for (const m of managers) {
      await sendMail(m.email, mails.resourceDaily(m.display_name, name, items, m.timezone), { userId: m.id, template: 'resource_daily' })
      sent++
    }
  }
  return sent
}
