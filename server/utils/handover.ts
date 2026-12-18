// Départ d'une personne : que deviennent ses réunions à venir ? (adapté de la gestion des événements d'un utilisateur supprimé dans Google Agenda)
//  - une réunion à venir qui compte au moins un invité ou une salle est confiée à un nouvel organisateur ;
//  - une réunion à venir sans invité ni salle est annulée, sans prévenir personne (il n'y a personne à prévenir) ;
//  - une série est confiée entière dès qu'une de ses occurrences à venir a un invité ou une salle, sinon annulée entière ;
//  - les réunions passées ne bougent pas ; la personne est retirée des réunions à venir des autres ;
//  - ses salles gérées, ses statuts et lieux de travail sont supprimés ; ses agendas de groupe sont confiés au nouvel organisateur s'ils n'ont plus de gestionnaire.
import type { Tx } from './db'

export interface HandoverResult {
  transferred: number, cancelled: number, series: number, left: number, managedResources: number, groups: number
  /** Réunions confiées (pour prévenir le nouvel organisateur). */
  items: { title: string, start: Date }[]
}

export async function handoverCalendar(tx: Tx, orgId: string, fromId: string, toId: string): Promise<HandoverResult> {
  const future = await tx`
    SELECT id, series_id, title, scheduled_at FROM calls
     WHERE created_by = ${fromId} AND scheduled_at > now() AND cancelled_at IS NULL AND ended_at IS NULL ORDER BY scheduled_at FOR UPDATE`
  const ids = future.map(r => r.id as string)
  const guarded = new Set<string>()
  if (ids.length) {
    for (const r of await tx`SELECT DISTINCT call_id FROM call_invitees WHERE call_id = ANY(${ids}::uuid[])`) guarded.add(r.call_id as string)
    for (const r of await tx`SELECT DISTINCT call_id FROM call_resources WHERE call_id = ANY(${ids}::uuid[]) AND status <> 'declined'`) guarded.add(r.call_id as string)
  }
  const keptSeries = new Set(future.filter(r => r.series_id && guarded.has(r.id as string)).map(r => r.series_id as string))
  const keep = future.filter(r => (r.series_id ? keptSeries.has(r.series_id as string) : guarded.has(r.id as string)))
  const drop = future.filter(r => !keep.includes(r))
  const keepIds = keep.map(r => r.id as string)
  const dropIds = drop.map(r => r.id as string)

  if (keepIds.length) {
    await tx`UPDATE calls SET created_by = ${toId}, co_hosts = array_remove(co_hosts, ${fromId}::uuid) WHERE id = ANY(${keepIds}::uuid[])`
    await tx`DELETE FROM call_invitees WHERE call_id = ANY(${keepIds}::uuid[]) AND user_id = ${toId}`
    if (keptSeries.size) await tx`UPDATE call_series SET created_by = ${toId} WHERE id = ANY(${[...keptSeries]}::uuid[])`
  }
  const droppedSeries = [...new Set(drop.filter(r => r.series_id).map(r => r.series_id as string))]
  if (dropIds.length) await tx`UPDATE calls SET cancelled_at = now() WHERE id = ANY(${dropIds}::uuid[])`
  if (droppedSeries.length) await tx`UPDATE call_series SET cancelled_at = now() WHERE id = ANY(${droppedSeries}::uuid[]) AND cancelled_at IS NULL`

  // Dans les réunions des autres : la personne ne vient plus.
  const left = await tx`
    DELETE FROM call_invitees i USING calls c WHERE c.org_id = i.org_id AND c.id = i.call_id AND i.user_id = ${fromId}
       AND c.scheduled_at > now() AND c.cancelled_at IS NULL AND c.ended_at IS NULL RETURNING i.call_id`
  await tx`UPDATE calls SET co_hosts = array_remove(co_hosts, ${fromId}::uuid) WHERE ${fromId}::uuid = ANY(co_hosts) AND scheduled_at > now() AND cancelled_at IS NULL AND ended_at IS NULL`

  const managed = await tx`DELETE FROM resource_managers WHERE user_id = ${fromId} RETURNING resource_id`
  await tx`DELETE FROM user_status_blocks WHERE user_id = ${fromId}`
  await tx`DELETE FROM working_locations WHERE user_id = ${fromId}`
  await tx`DELETE FROM user_calendar_prefs WHERE user_id = ${fromId}`

  // Groupes : la personne en sort ; un groupe sans gestionnaire est confié au nouvel organisateur.
  const mine = await tx`SELECT group_id FROM calendar_group_members WHERE user_id = ${fromId}`
  let groups = 0
  for (const g of mine) {
    await tx`DELETE FROM calendar_group_members WHERE group_id = ${g.group_id} AND user_id = ${fromId}`
    const [m] = await tx`SELECT count(*)::int AS n FROM calendar_group_members WHERE group_id = ${g.group_id} AND role = 'manager'`
    if (m!.n === 0) {
      await tx`INSERT INTO calendar_group_members (org_id, group_id, user_id, role) VALUES (${orgId}, ${g.group_id}, ${toId}, 'manager')
               ON CONFLICT (group_id, user_id) DO UPDATE SET role = 'manager'`
      groups++
    }
  }
  return {
    transferred: keepIds.length, cancelled: dropIds.length, series: keptSeries.size + droppedSeries.length, left: left.length,
    managedResources: managed.length, groups, items: keep.map(r => ({ title: (r.title ?? 'Réunion ZALEKO') as string, start: new Date(r.scheduled_at as string) })),
  }
}
