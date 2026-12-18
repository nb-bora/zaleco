// Réservation des ressources depuis une réunion : conflits, politique d'acceptation, approbation, avis aux gestionnaires.
// Une réservation = une ligne `call_resources` par réunion (donc par occurrence) et par ressource. Toute décision se prend
// dans la transaction, sous verrou sur la ressource : deux réunions simultanées ne peuvent pas prendre la même salle.
import type { H3Event } from 'h3'
import type { Tx } from './db'
import { MAX_RESOURCES_PER_MEETING, REPLACE_MAX_CAPACITY, RELEASE_RULES, decideSlots, type AutoAccept, type BookingStatus } from '../../shared/utils/bookings.ts'
import { loadResources, toResourceView } from './resources'
import { personById, DEFAULT_DURATION_MIN, type Person } from './meetings'
import { mails } from './mail-templates'

export interface Slot { callId: string, start: Date, end: Date, title: string | null }
export interface BookingView { id: string, resourceId: string | null, name: string, status: BookingStatus, reason: string | null, autoAction: 'released' | 'replaced' | null, replacedName: string | null }
export interface Notice {
  kind: 'declined' | 'approval' | 'accepted' | 'refused' | 'scheduled' | 'changed' | 'cancelled' | 'replaced'
  to: Person[], resource: string, label: string, dates: Date[], by: Person, reason?: string | null
}
export interface ResourceOutcome { resourceId: string, name: string, policy: AutoAccept, outcomes: { callId: string, status: BookingStatus, reason: string | null, replacedBy?: string }[] }

const labelOf = (title: string | null) => title ?? 'Réunion ZALEKO'
export const slotOf = (c: Record<string, any>): Slot => {
  const start = new Date(c.scheduled_at)
  return { callId: c.id, start, end: new Date(start.getTime() + (c.duration_min ?? DEFAULT_DURATION_MIN) * 60_000), title: c.title ?? null }
}

/** Réunions qui occupent déjà la ressource sur ce créneau (réservations acceptées, réunions ni annulées ni terminées). */
export async function conflictingCalls(tx: Tx, resourceId: string, start: Date, end: Date, ignoreCallId?: string) {
  const rows = await tx`
    SELECT c.id FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id
     WHERE cr.resource_id = ${resourceId} AND cr.status = 'accepted'
       AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND c.scheduled_at IS NOT NULL
       AND (${ignoreCallId ?? null}::uuid IS NULL OR c.id <> ${ignoreCallId ?? null}::uuid)
       AND c.scheduled_at < ${end} AND c.scheduled_at + COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) * interval '1 minute' > ${start}`
  return rows.map(r => r.id as string)
}

/** Gestionnaires d'une ressource. Sans gestionnaire désigné, les propriétaires et administrateurs décident (`fallback`). */
export async function managersOf(tx: Tx, orgId: string, resourceId: string, fallback: boolean): Promise<Person[]> {
  const rows = await tx`SELECT u.id, u.email, u.display_name, u.timezone FROM resource_managers rm JOIN users u ON u.id = rm.user_id WHERE rm.resource_id = ${resourceId} ORDER BY u.display_name`
  if (rows.length || !fallback) return rows as unknown as Person[]
  return (await tx`SELECT u.id, u.email, u.display_name, u.timezone FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ${orgId} AND m.role IN ('owner', 'admin')`) as unknown as Person[]
}

/** Avis « réservée / modifiée / annulée » aux gestionnaires qui l'ont demandé (réglage de la ressource). */
async function noticeManagers(tx: Tx, orgId: string, notices: Notice[], kind: 'scheduled' | 'changed' | 'cancelled', resourceId: string, name: string, label: string, dates: Date[], by: Person) {
  const [r] = await tx`SELECT notify_scheduled, notify_changed, notify_cancelled FROM resources WHERE id = ${resourceId}`
  if (!r || !r[`notify_${kind}`] || !dates.length) return
  const to = (await managersOf(tx, orgId, resourceId, false)).filter(p => p.id !== by.id)
  if (to.length) notices.push({ kind, to, resource: name, label, dates, by })
}

/** Réglages d'agenda de l'organisation courante (valeurs par défaut tant que rien n'a été enregistré). */
export async function calendarSettings(tx: Tx) {
  const [r] = await tx`SELECT release_unused, autoreplace FROM calendar_settings`
  return { releaseUnused: !!r?.release_unused, autoreplace: r ? !!r.autoreplace : true }
}

/**
 * Salle équivalente pour une date refusée pour conflit : même bâtiment, au moins les mêmes équipements audio/vidéo,
 * assez de places mais de taille raisonnable (au plus 70 places, et au plus le double du besoin ou une fois et demie la salle d'origine), libre sur le créneau, pas « sur approbation ».
 * La plus petite salle convenable gagne. Les salles verrouillées par une autre réservation en cours sont écartées plutôt qu'attendues.
 */
async function findAlternative(tx: Tx, orig: Record<string, any>, slot: Slot, people: number, taken: Set<string>) {
  const av = ((orig.features ?? []) as { id: string, kind: string }[]).filter(f => f.kind !== 'other').map(f => f.id)
  const need = Math.max(people, 1)
  const cands = await tx`
    SELECT r.id FROM resources r
     WHERE r.id <> ${orig.id} AND r.category = 'conference_room' AND r.building_id = ${orig.building_id}
       AND r.capacity >= ${need} AND r.capacity <= ${REPLACE_MAX_CAPACITY} AND r.capacity <= ${Math.max(need * 2, Math.ceil(orig.capacity * 1.5))}
       AND r.auto_accept <> 'manual' AND r.id <> ALL(${[...taken]}::uuid[])
       AND (cardinality(${av}::uuid[]) = 0 OR (SELECT count(*) FROM resource_feature_links l WHERE l.resource_id = r.id AND l.feature_id = ANY(${av}::uuid[])) = cardinality(${av}::uuid[]))
     ORDER BY r.capacity, r.name LIMIT 8`
  for (const c of cands) {
    const [lock] = await tx`SELECT id, auto_accept FROM resources WHERE id = ${c.id} FOR UPDATE SKIP LOCKED`
    if (!lock) continue
    if (lock.auto_accept === 'conflict_free' && (await conflictingCalls(tx, c.id, slot.start, slot.end, slot.callId)).length) continue
    const [row] = await loadResources(tx, { id: c.id })
    return { id: c.id as string, name: toResourceView(row!, false).autoName }
  }
  return null
}

/**
 * Demande des ressources pour des dates (une réunion, ou toutes les occurrences d'une série).
 * Chaque ressource applique SA politique : le résultat peut donc être « accepté », « en attente » ou « refusé » ressource par ressource.
 */
export async function requestBookings(
  tx: Tx, orgId: string, organizer: Person, requests: { resourceId: string, slots: Slot[] }[], notices: Notice[],
): Promise<ResourceOutcome[]> {
  const todo = requests.filter(r => r.slots.length)
  if (!todo.length) return []
  const ids = [...new Set(todo.map(r => r.resourceId))].sort()
  const locked = await tx`SELECT id FROM resources WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`
  if (locked.length !== ids.length) throw createError({ statusCode: 400, message: 'Ressource inconnue.', data: { field: 'resourceIds' } })

  const settings = await calendarSettings(tx)
  const callIds = [...new Set(todo.flatMap(r => r.slots.map(s => s.callId)))]
  const people = new Map<string, number>()
  for (const r of await tx`SELECT call_id, count(*)::int AS n FROM call_invitees WHERE call_id = ANY(${callIds}::uuid[]) GROUP BY call_id`) people.set(r.call_id, Number(r.n) + 1)
  // Ressources déjà prises par chaque réunion (existantes ou demandées ensemble) : un remplacement ne doublonne jamais une autre.
  const used = new Map<string, Set<string>>()
  for (const r of await tx`SELECT call_id, resource_id FROM call_resources WHERE call_id = ANY(${callIds}::uuid[]) AND resource_id IS NOT NULL`) used.set(r.call_id, new Set([...(used.get(r.call_id) ?? []), r.resource_id]))
  for (const r of todo) for (const sl of r.slots) used.set(sl.callId, new Set([...(used.get(sl.callId) ?? []), r.resourceId]))
  const out: ResourceOutcome[] = []
  for (const req of todo.sort((a, b) => a.resourceId.localeCompare(b.resourceId))) {
    const [row] = await loadResources(tx, { id: req.resourceId })
    const name = toResourceView(row!, false).autoName
    const policy = row!.auto_accept as AutoAccept
    const conflicts: boolean[] = []
    for (const s of req.slots) conflicts.push((await conflictingCalls(tx, req.resourceId, s.start, s.end, s.callId)).length > 0)
    const decisions = decideSlots(policy, conflicts)
    const replacement: ({ id: string, name: string } | null)[] = []
    for (let i = 0; i < req.slots.length; i++) {
      const slot = req.slots[i]!
      let alt: { id: string, name: string } | null = null
      if (decisions[i]!.conflict && settings.autoreplace && row!.category === 'conference_room') {
        alt = await findAlternative(tx, row!, slot, people.get(slot.callId) ?? 1, used.get(slot.callId) ?? new Set())
        if (alt) used.set(slot.callId, new Set([...(used.get(slot.callId) ?? []), alt.id]))
      }
      replacement.push(alt)
    }
    const kept = req.slots.map((s, i) => ({ s, i })).filter(({ i }) => !replacement[i])
    if (kept.length) {
      await tx`INSERT INTO call_resources ${tx(kept.map(({ s, i }) => ({
        org_id: orgId, call_id: s.callId, resource_id: req.resourceId, name_snapshot: name,
        status: decisions[i]!.status, decline_reason: decisions[i]!.reason, decided_at: decisions[i]!.status === 'pending' ? null : new Date(),
      })))}`
    }
    const swaps = req.slots.map((s, i) => ({ s, alt: replacement[i] })).filter(x => x.alt)
    if (swaps.length) {
      await tx`INSERT INTO call_resources ${tx(swaps.map(({ s, alt }) => ({
        org_id: orgId, call_id: s.callId, resource_id: alt!.id, name_snapshot: alt!.name, status: 'accepted',
        decided_at: new Date(), auto_action: 'replaced', replaced_name: name,
      })))}`
    }
    out.push({ resourceId: req.resourceId, name, policy, outcomes: req.slots.map((s, i) => ({ callId: s.callId, status: decisions[i]!.status, reason: decisions[i]!.reason, ...(replacement[i] ? { replacedBy: replacement[i]!.name } : {}) })) })

    const label = labelOf(req.slots[0]!.title)
    const datesOf = (st: BookingStatus) => req.slots.filter((_, i) => decisions[i]!.status === st && !replacement[i]).map(s => s.start)
    const declined = datesOf('declined')
    if (declined.length) notices.push({ kind: 'declined', to: [organizer], resource: name, label, dates: declined, by: organizer, reason: decisions.find((d, i) => d.status === 'declined' && !replacement[i])!.reason })
    const byAlt = new Map<string, Date[]>()
    for (const { s, alt } of swaps) byAlt.set(alt!.name, [...(byAlt.get(alt!.name) ?? []), s.start])
    for (const [altName, dates] of byAlt) notices.push({ kind: 'replaced', to: [organizer], resource: name, label, dates, by: organizer, reason: altName })
    const pending = datesOf('pending')
    if (pending.length) {
      const to = (await managersOf(tx, orgId, req.resourceId, true)).filter(p => p.id !== organizer.id)
      if (to.length) notices.push({ kind: 'approval', to, resource: name, label, dates: pending, by: organizer })
    }
    await noticeManagers(tx, orgId, notices, 'scheduled', req.resourceId, name, label, datesOf('accepted'), organizer)
  }
  return out
}

/**
 * Aligne les réservations de réunions sur la demande : ressources retirées (supprimées), ajoutées (demandées), et — si l'horaire
 * de la réunion a changé (`retimed`) — réservations existantes redécidées selon la politique de chaque ressource.
 * `wanted` absent : on garde les ressources déjà réservées (cas d'un simple changement d'horaire).
 */
export async function syncBookings(
  tx: Tx, orgId: string, organizer: Person, calls: Slot[], notices: Notice[],
  opts: { wanted?: string[], retimed?: Set<string> } = {},
): Promise<ResourceOutcome[]> {
  if (!calls.length) return []
  const wanted = opts.wanted ? new Set(opts.wanted) : null
  if (wanted && wanted.size > MAX_RESOURCES_PER_MEETING) throw createError({ statusCode: 400, message: `Une réunion réserve ${MAX_RESOURCES_PER_MEETING} ressources au plus.`, data: { field: 'resourceIds' } })
  const callIds = calls.map(c => c.callId)
  const existing = await tx`SELECT id, call_id, resource_id, status, name_snapshot FROM call_resources WHERE call_id = ANY(${callIds}::uuid[]) AND resource_id IS NOT NULL FOR UPDATE`
  const byCall = new Map<string, Record<string, any>[]>()
  for (const r of existing) byCall.set(r.call_id, [...(byCall.get(r.call_id) ?? []), r])

  const need = new Map<string, Slot[]>() // ressource -> dates à (re)demander
  const dropped = new Map<string, { name: string, dates: Date[], label: string }>()
  const retimedOld = new Map<string, { name: string, dates: Date[], label: string }>()
  const deleteIds: string[] = []
  for (const slot of calls) {
    const rows = byCall.get(slot.callId) ?? []
    const have = new Set(rows.map(r => r.resource_id as string))
    for (const r of rows) {
      const rid = r.resource_id as string
      if (wanted && !wanted.has(rid)) {
        deleteIds.push(r.id)
        if (r.status !== 'declined') { const d = dropped.get(rid) ?? { name: r.name_snapshot, dates: [] as Date[], label: labelOf(slot.title) }; d.dates.push(slot.start); dropped.set(rid, d) }
      } else if (opts.retimed?.has(slot.callId)) {
        deleteIds.push(r.id)
        need.set(rid, [...(need.get(rid) ?? []), slot])
        if (r.status !== 'declined') { const d = retimedOld.get(rid) ?? { name: r.name_snapshot, dates: [] as Date[], label: labelOf(slot.title) }; d.dates.push(slot.start); retimedOld.set(rid, d) }
      }
    }
    for (const rid of wanted ?? []) if (!have.has(rid)) need.set(rid, [...(need.get(rid) ?? []), slot])
  }
  if (deleteIds.length) await tx`DELETE FROM call_resources WHERE id = ANY(${deleteIds}::uuid[])`
  for (const [rid, d] of dropped) await noticeManagers(tx, orgId, notices, 'cancelled', rid, d.name, d.label, d.dates, organizer)
  const out = await requestBookings(tx, orgId, organizer, [...need].map(([resourceId, slots]) => ({ resourceId, slots })), notices)
  for (const [rid, d] of retimedOld) await noticeManagers(tx, orgId, notices, 'changed', rid, d.name, d.label, d.dates, organizer)
  return out
}

/** Réunions annulées : les réservations restent (historique) mais ne bloquent plus ; les gestionnaires abonnés sont prévenus. */
export async function noticeCancelled(tx: Tx, orgId: string, organizer: Person, callIds: string[], notices: Notice[]) {
  if (!callIds.length) return
  const rows = await tx`
    SELECT cr.resource_id, cr.name_snapshot, c.title, c.scheduled_at FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id
     WHERE cr.call_id = ANY(${callIds}::uuid[]) AND cr.resource_id IS NOT NULL AND cr.status <> 'declined' ORDER BY c.scheduled_at`
  const groups = new Map<string, { name: string, label: string, dates: Date[] }>()
  for (const r of rows) { const g = groups.get(r.resource_id) ?? { name: r.name_snapshot, label: labelOf(r.title), dates: [] as Date[] }; g.dates.push(new Date(r.scheduled_at)); groups.set(r.resource_id, g) }
  for (const [rid, g] of groups) await noticeManagers(tx, orgId, notices, 'cancelled', rid, g.name, g.label, g.dates, organizer)
}

/** Réservations par réunion (pour l'affichage). */
export async function bookingsOf(tx: Tx, callIds: string[]): Promise<Map<string, BookingView[]>> {
  const map = new Map<string, BookingView[]>()
  if (!callIds.length) return map
  const rows = await tx`SELECT id, call_id, resource_id, name_snapshot, status, decline_reason, auto_action, replaced_name FROM call_resources WHERE call_id = ANY(${callIds}::uuid[]) ORDER BY name_snapshot`
  for (const r of rows) map.set(r.call_id, [...(map.get(r.call_id) ?? []), { id: r.id, resourceId: r.resource_id ?? null, name: r.name_snapshot, status: r.status, reason: r.decline_reason ?? null, autoAction: r.auto_action ?? null, replacedName: r.replaced_name ?? null }])
  return map
}

/** Suppression d'une ressource : ses réservations à venir sont refusées (l'organisateur est prévenu), l'historique garde le nom copié. */
export async function detachResource(tx: Tx, orgId: string, resourceId: string, notices: Notice[]) {
  const live = await tx`
    UPDATE call_resources cr SET status = 'declined', decline_reason = 'La ressource a été supprimée.', decided_at = now()
      FROM calls c
     WHERE cr.resource_id = ${resourceId} AND c.org_id = cr.org_id AND c.id = cr.call_id AND cr.status <> 'declined'
       AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND c.scheduled_at > now()
    RETURNING cr.name_snapshot, c.title, c.scheduled_at, c.created_by`
  const groups = new Map<string, { name: string, label: string, dates: Date[] }>()
  for (const r of live) { const k = `${r.created_by}|${r.name_snapshot}|${r.title}`; const g = groups.get(k) ?? { name: r.name_snapshot, label: labelOf(r.title), dates: [] as Date[] }; g.dates.push(new Date(r.scheduled_at)); groups.set(k, g) }
  for (const [k, g] of groups) {
    const org = await personById(tx, k.split('|')[0]!)
    if (org) notices.push({ kind: 'declined', to: [org], resource: g.name, label: g.label, dates: g.dates, by: org, reason: 'La ressource a été supprimée.' })
  }
  await tx`UPDATE call_resources SET resource_id = NULL WHERE resource_id = ${resourceId}`
}

export interface PendingView {
  id: string, callId: string, seriesId: string | null, resourceId: string, name: string, title: string | null, scheduledAt: string, durationMin: number,
  organizer: string, conflict: boolean
}

/** Demandes en attente que la personne peut traiter : gestionnaire de la ressource, ou administrateur si aucun gestionnaire n'est désigné. */
export async function pendingFor(tx: Tx, userId: string, role: string, resourceId?: string): Promise<PendingView[]> {
  const admin = role === 'owner' || role === 'admin'
  const rows = await tx`
    SELECT cr.id, cr.call_id, c.series_id, cr.resource_id, cr.name_snapshot, c.title, c.scheduled_at, COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) AS dur, u.display_name,
           EXISTS (SELECT 1 FROM call_resources o JOIN calls oc ON oc.org_id = o.org_id AND oc.id = o.call_id
                    WHERE o.resource_id = cr.resource_id AND o.status = 'accepted' AND oc.cancelled_at IS NULL AND oc.ended_at IS NULL AND oc.id <> c.id
                      AND oc.scheduled_at < c.scheduled_at + COALESCE(c.duration_min, ${DEFAULT_DURATION_MIN}) * interval '1 minute'
                      AND oc.scheduled_at + COALESCE(oc.duration_min, ${DEFAULT_DURATION_MIN}) * interval '1 minute' > c.scheduled_at) AS conflict
      FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id JOIN users u ON u.id = c.created_by
     WHERE cr.status = 'pending' AND cr.resource_id IS NOT NULL AND c.cancelled_at IS NULL AND c.ended_at IS NULL AND c.scheduled_at > now() - interval '1 hour'
       AND (${resourceId ?? null}::uuid IS NULL OR cr.resource_id = ${resourceId ?? null}::uuid)
       AND (EXISTS (SELECT 1 FROM resource_managers m WHERE m.resource_id = cr.resource_id AND m.user_id = ${userId})
            OR (${admin}::boolean AND NOT EXISTS (SELECT 1 FROM resource_managers m WHERE m.resource_id = cr.resource_id)))
     ORDER BY c.scheduled_at LIMIT 200`
  return rows.map(r => ({
    id: r.id, callId: r.call_id, seriesId: r.series_id ?? null, resourceId: r.resource_id, name: r.name_snapshot, title: r.title ?? null,
    scheduledAt: new Date(r.scheduled_at).toISOString(), durationMin: Number(r.dur), organizer: r.display_name, conflict: !!r.conflict,
  }))
}

/**
 * Décision d'un gestionnaire sur une demande. `scope: 'series'` traite toutes les dates en attente de la même série pour cette ressource :
 * en acceptant, les dates qui entrent en conflit sont refusées. Une date acceptée ne doit jamais chevaucher une autre date acceptée.
 */
export async function decideBooking(
  tx: Tx, orgId: string, actor: Person, role: string, bookingId: string,
  decision: 'accept' | 'decline', reason: string | null, scope: 'occurrence' | 'series', notices: Notice[],
) {
  const [b] = await tx`SELECT cr.*, c.series_id, c.created_by, c.title, c.cancelled_at, c.ended_at FROM call_resources cr JOIN calls c ON c.org_id = cr.org_id AND c.id = cr.call_id WHERE cr.id = ${bookingId} FOR UPDATE OF cr`
  if (!b) throw createError({ statusCode: 404, message: 'Demande introuvable.' })
  if (!b.resource_id) throw createError({ statusCode: 410, message: 'Cette ressource a été supprimée.' })
  await tx`SELECT id FROM resources WHERE id = ${b.resource_id} FOR UPDATE`
  const mine = await pendingFor(tx, actor.id, role, b.resource_id)
  if (b.status !== 'pending') throw createError({ statusCode: 409, message: 'Cette demande a déjà été traitée.' })
  if (!mine.some(p => p.id === bookingId)) {
    const [anyPending] = await tx`SELECT 1 AS x FROM call_resources WHERE id = ${bookingId} AND status = 'pending'`
    if (anyPending && (b.cancelled_at || b.ended_at)) throw createError({ statusCode: 409, message: 'Cette réunion est annulée ou terminée.' })
    throw createError({ statusCode: 403, message: "Vous ne gérez pas cette ressource." })
  }
  const targets = scope === 'series' && b.series_id ? mine.filter(p => p.seriesId === b.series_id && p.resourceId === b.resource_id) : mine.filter(p => p.id === bookingId)
  const accepted: Date[] = []; const refused: Date[] = []
  for (const t of targets) {
    const start = new Date(t.scheduledAt)
    const clash = decision === 'accept' && (await conflictingCalls(tx, b.resource_id, start, new Date(start.getTime() + t.durationMin * 60_000), t.callId)).length > 0
    if (decision === 'accept' && clash && targets.length === 1) throw createError({ statusCode: 409, message: 'Ressource déjà réservée sur ce créneau : refusez la demande ou libérez la salle.' })
    const ok = decision === 'accept' && !clash
    await tx`UPDATE call_resources SET status = ${ok ? 'accepted' : 'declined'}, decline_reason = ${ok ? null : (clash ? 'Déjà réservée à cette date.' : reason)}, decided_by = ${actor.id}, decided_at = now() WHERE id = ${t.id}`
    ;(ok ? accepted : refused).push(start)
  }
  const organizer = await personById(tx, b.created_by)
  const label = labelOf(b.title)
  if (organizer.id !== actor.id) {
    if (accepted.length) notices.push({ kind: 'accepted', to: [organizer], resource: b.name_snapshot, label, dates: accepted, by: actor })
    if (refused.length) notices.push({ kind: 'refused', to: [organizer], resource: b.name_snapshot, label, dates: refused, by: actor, reason })
  }
  return { accepted: accepted.length, declined: refused.length }
}

/** Mail d'un avis pour une personne. `base` : adresse publique de l'application. */
function noticeMail(n: Notice, p: Person, base: string) {
  const tz = p.timezone
  const meetings = `${base}/reunions`
  const approvals = `${base}/ressources?onglet=demandes`
  return n.kind === 'declined' ? mails.resourceDeclined(p.display_name, n.resource, n.label, n.dates, n.reason ?? null, tz, meetings)
    : n.kind === 'replaced' ? mails.resourceReplaced(p.display_name, n.resource, n.reason ?? '', n.label, n.dates, tz, meetings)
      : n.kind === 'approval' ? mails.resourceApproval(p.display_name, n.by.display_name, n.resource, n.label, n.dates, tz, approvals)
        : n.kind === 'accepted' || n.kind === 'refused' ? mails.resourceDecision(p.display_name, n.resource, n.label, n.dates, n.kind === 'accepted', n.reason ?? null, tz, meetings)
          : mails.resourceNotice(p.display_name, n.kind, n.by.display_name, n.resource, n.label, n.dates, tz)
}

/** Envoie les avis rassemblés pendant la transaction (après la réponse HTTP). */
export function mailNotices(event: H3Event, notices: Notice[]) {
  for (const n of notices) {
    for (const p of n.to) runAfterResponse(event, sendMail(p.email, noticeMail(n, p, appUrl(event)), { userId: p.id, template: `resource_${n.kind}` }))
  }
}

/** Même envoi hors requête HTTP (tâche planifiée). */
export async function sendNotices(notices: Notice[], base: string) {
  for (const n of notices) {
    for (const p of n.to) await sendMail(p.email, noticeMail(n, p, base), { userId: p.id, template: `resource_${n.kind}` })
  }
}
