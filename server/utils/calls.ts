import { randomInt } from 'node:crypto'
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk'
import type { Tx } from './db'

// Code de réunion lisible « abc-defg-hij » (26^10 ≈ 1,4·10^14 possibilités, tirage cryptographique).
export function meetingCode() {
  const L = 'abcdefghijklmnopqrstuvwxyz'
  const part = (n: number) => Array.from({ length: n }, () => L[randomInt(26)]).join('')
  return `${part(3)}-${part(4)}-${part(3)}`
}

export function livekitConfig() {
  const c = useRuntimeConfig()
  if (!c.livekitApiKey || !c.livekitApiSecret || !c.public.livekitUrl)
    throw createError({ statusCode: 503, message: 'Le service d\'appels n\'est pas configuré.' })
  return { key: c.livekitApiKey as string, secret: c.livekitApiSecret as string, publicUrl: c.public.livekitUrl as string, serverUrl: ((c.livekitUrl as string) || (c.public.livekitUrl as string)) }
}

/** Ce que l'hôte autorise aux participants (l'organisateur et les administrateurs ne sont jamais restreints). */
export interface CallPolicy { allowScreen: boolean, allowChat: boolean }
export const policyOf = (call: Record<string, any>): CallPolicy => ({ allowScreen: !!call.allow_screen, allowChat: !!call.allow_chat })

/** Sources publiables : micro et caméra toujours ; partage d'écran seulement si l'hôte l'autorise. */
function sources(isHost: boolean, p: CallPolicy) {
  return isHost || p.allowScreen ? [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE] : [TrackSource.MICROPHONE, TrackSource.CAMERA]
}

/**
 * Jeton d'accès à UNE salle : identité = id du compte, durée courte, droits limités à cette salle.
 * Le chat, les réactions et la main levée passent par le canal de données : sans chat, ce canal est fermé.
 */
export async function roomToken(roomId: string, user: { id: string, displayName: string }, isHost: boolean, policy: CallPolicy) {
  const { key, secret } = livekitConfig()
  const at = new AccessToken(key, secret, { identity: user.id, name: user.displayName, ttl: '1h' })
  at.addGrant({
    roomJoin: true, room: roomId, canSubscribe: true, canUpdateOwnMetadata: true, roomAdmin: isHost,
    canPublish: true, canPublishSources: sources(isHost, policy), canPublishData: isHost || policy.allowChat,
  })
  return at.toJwt()
}

/** Applique immédiatement la politique à un participant déjà connecté (permissions mises à jour d'un bloc). */
export async function applyPolicy(callId: string, identity: string, p: CallPolicy) {
  const { key, secret, serverUrl } = livekitConfig()
  await new RoomServiceClient(serverUrl.replace(/^ws/, 'http'), key, secret).updateParticipant(callId, identity, {
    permission: { canSubscribe: true, canPublish: true, canPublishData: p.allowChat, canPublishSources: sources(false, p), hidden: false, recorder: false, canUpdateMetadata: true },
  }).catch(() => {}) // personne absente de la salle : rien à mettre à jour
}

/** Parmi des identifiants de participants connectés, ceux qui sont hôtes (créateur, propriétaire ou administrateur). */
export async function hostIdsOf(tx: Tx, call: Record<string, any>, ids: string[]): Promise<Set<string>> {
  const hosts = new Set<string>()
  if (!ids.length) return hosts
  if (ids.includes(call.created_by)) hosts.add(call.created_by)
  const rows = await tx`SELECT user_id, role FROM memberships WHERE org_id = ${call.org_id} AND user_id = ANY(${ids}::uuid[]) AND role IN ('owner', 'admin')`
  for (const r of rows) hosts.add(r.user_id as string)
  return hosts
}

/** Refuse l'accès aux actions de réunion à quiconque n'est pas admis (sondages, questions, présence). */
export async function assertAdmitted(tx: Tx, callId: string, userId: string, isHost: boolean) {
  if (isHost) return
  const [r] = await tx`SELECT status FROM call_admissions WHERE call_id = ${callId} AND user_id = ${userId}`
  if (r?.status !== 'admitted') throw createError({ statusCode: 403, message: 'Vous devez être admis(e) dans la réunion.', data: { code: 'NOT_ADMITTED' } })
}

export async function closeRoom(roomId: string) {
  const { key, secret, serverUrl } = livekitConfig()
  const http = serverUrl.replace(/^ws/, 'http')
  try { await new RoomServiceClient(http, key, secret).deleteRoom(roomId) } catch { /* salle déjà vide */ }
}

export interface CallRow {
  id: string, code: string, title: string | null, conversationId: string | null, createdBy: string, createdAt: string, endedAt: string | null
  scheduledAt: string | null, durationMin: number | null, description: string | null, cancelledAt: string | null
  seriesId: string | null, detached: boolean
}
export const toCall = (r: Record<string, any>): CallRow => ({
  id: r.id, code: r.code, title: r.title, conversationId: r.conversation_id, createdBy: r.created_by, createdAt: r.created_at, endedAt: r.ended_at,
  scheduledAt: r.scheduled_at ?? null, durationMin: r.duration_min ?? null, description: r.description ?? null, cancelledAt: r.cancelled_at ?? null,
  seriesId: r.series_id ?? null, detached: !!r.series_detached,
})

/** Accès à un appel : il doit exister dans l'organisation, ne pas être terminé, et — s'il vient d'une discussion — l'utilisateur doit y participer. */
export async function loadJoinableCall(tx: Tx, callIdOrCode: string, userId: string) {
  const byCode = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(callIdOrCode)
  const [r] = byCode
    ? await tx`SELECT * FROM calls WHERE code = ${callIdOrCode}`
    : await tx`SELECT * FROM calls WHERE id = ${callIdOrCode}`
  if (!r) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
  if (r.ended_at) throw createError({ statusCode: 410, message: 'Cette réunion est terminée.', data: { code: 'CALL_ENDED' } })
  if (r.cancelled_at) throw createError({ statusCode: 410, message: "Cette réunion a été annulée par l'organisateur.", data: { code: 'CALL_CANCELLED' } })
  if (r.conversation_id) await assertParticipant(tx, r.conversation_id, userId)
  return r
}

/** Les participants entrent jusqu'à 10 minutes avant l'heure prévue ; l'organisateur et les administrateurs, à tout moment. */
export const EARLY_JOIN_MS = 10 * 60_000
export function startsInMs(call: Record<string, any>) {
  return call.scheduled_at ? new Date(call.scheduled_at).getTime() - Date.now() : 0
}
export function assertStarted(call: Record<string, any>, isHost: boolean) {
  const wait = startsInMs(call) - EARLY_JOIN_MS
  if (!isHost && wait > 0)
    throw createError({ statusCode: 425, message: "La réunion n'a pas encore commencé.", data: { code: 'NOT_STARTED', scheduledAt: call.scheduled_at } })
}

/** Organisateur, ou propriétaire / administrateur de l'organisation. */
export const isCallHost = (call: Record<string, any>, userId: string, role: string) =>
  call.created_by === userId || role === 'owner' || role === 'admin' || (Array.isArray(call.co_hosts) && call.co_hosts.includes(userId))

/** Qui peut voir (et lire) les enregistrements : organisateur, administrateurs, invités, participants de la discussion liée. */
export async function canViewCall(tx: Tx, call: Record<string, any>, userId: string, role: string) {
  if (isCallHost(call, userId, role)) return true
  const [r] = await tx`
    SELECT 1 WHERE EXISTS (SELECT 1 FROM call_invitees WHERE call_id = ${call.id} AND user_id = ${userId})
       OR (${call.conversation_id}::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id = ${call.conversation_id} AND user_id = ${userId}))`
  return !!r
}

export const MAX_RECORDING_BYTES = 1024 * 1024 * 1024 // 1 Go par enregistrement (≈ 2 h en 720p)
export const MAX_CHUNK_BYTES = 8 * 1024 * 1024
export const RECORDING_STALE = "interval '2 minutes'"

export type Admission = 'admitted' | 'waiting'

/**
 * Décide si un membre peut entrer dans la salle maintenant (fonction appelée dans la transaction de la réunion).
 * - L'organisateur et les administrateurs entrent toujours.
 * - Un participant déjà admis peut revenir, même si la réunion est verrouillée depuis.
 * - Réunion verrouillée : refus (423). Personne retirée ou refusée : refus jusqu'à une nouvelle demande.
 * - Salle d'attente active : la personne attend une décision (202). Sinon elle est admise immédiatement.
 */
export async function admitToRoom(tx: Tx, call: Record<string, any>, userId: string, isHost: boolean): Promise<Admission> {
  if (isHost) return 'admitted'
  const [row] = await tx`SELECT status FROM call_admissions WHERE call_id = ${call.id} AND user_id = ${userId} FOR UPDATE`
  if (row?.status === 'admitted') return 'admitted'
  if (row?.status === 'removed') throw createError({ statusCode: 403, message: "L'organisateur vous a retiré de cette réunion. Vous pouvez demander à rejoindre à nouveau.", data: { code: 'REMOVED' } })
  if (row?.status === 'denied') throw createError({ statusCode: 403, message: "L'organisateur n'a pas accepté votre demande.", data: { code: 'DENIED' } })
  if (call.locked) throw createError({ statusCode: 423, message: 'La réunion est verrouillée : l\'organisateur n\'accepte plus de nouveaux participants.', data: { code: 'LOCKED' } })
  // Une demande explicite (après retrait ou refus) attend toujours l'accord, même salle d'attente désactivée.
  if (row?.status === 'waiting') return 'waiting'
  if (!call.waiting_room) {
    await tx`INSERT INTO call_admissions (org_id, call_id, user_id, status, decided_at) VALUES (${call.org_id}, ${call.id}, ${userId}, 'admitted', now())
             ON CONFLICT (call_id, user_id) DO UPDATE SET status = 'admitted', decided_at = now()`
    return 'admitted'
  }
  await tx`INSERT INTO call_admissions (org_id, call_id, user_id, status) VALUES (${call.org_id}, ${call.id}, ${userId}, 'waiting')
           ON CONFLICT (call_id, user_id) DO UPDATE SET status = 'waiting', requested_at = now(), decided_at = NULL`
  return 'waiting'
}

export interface PollState {
  id: string, question: string, status: 'open' | 'closed', total: number, myVote: number | null
  options: { position: number, label: string, votes: number }[]
}
export interface QuestionState {
  id: string, body: string, authorId: string, authorName: string, votes: number, voted: boolean, answered: boolean, mine: boolean, createdAt: string
}

/** Sondage le plus récent (ouvert ou clôturé) et questions visibles, avec les compteurs. Lu par le flux « en direct ». */
export async function interactiveState(tx: Tx, callId: string, userId: string): Promise<{ poll: PollState | null, questions: QuestionState[] }> {
  const [p] = await tx`SELECT id, question, status FROM call_polls WHERE call_id = ${callId} ORDER BY created_at DESC LIMIT 1`
  let poll: PollState | null = null
  if (p) {
    const options = await tx`SELECT o.position, o.label, (SELECT count(*)::int FROM call_poll_votes v WHERE v.poll_id = o.poll_id AND v.position = o.position) AS votes
                               FROM call_poll_options o WHERE o.poll_id = ${p.id} ORDER BY o.position`
    const [mine] = await tx`SELECT position FROM call_poll_votes WHERE poll_id = ${p.id} AND user_id = ${userId}`
    const total = options.reduce((n, o) => n + (o.votes as number), 0)
    poll = {
      id: p.id as string, question: p.question as string, status: p.status as 'open' | 'closed', total, myVote: mine ? (mine.position as number) : null,
      options: options.map(o => ({ position: o.position as number, label: o.label as string, votes: o.votes as number })),
    }
  }
  const rows = await tx`
    SELECT q.id, q.body, q.user_id, u.display_name, q.created_at, q.answered_at,
           (SELECT count(*)::int FROM call_question_votes v WHERE v.question_id = q.id) AS votes,
           EXISTS (SELECT 1 FROM call_question_votes v WHERE v.question_id = q.id AND v.user_id = ${userId}) AS voted
      FROM call_questions q JOIN users u ON u.id = q.user_id
     WHERE q.call_id = ${callId} AND q.hidden_at IS NULL
     ORDER BY (q.answered_at IS NOT NULL), votes DESC, q.created_at
     LIMIT 200`
  return {
    poll,
    questions: rows.map(r => ({
      id: r.id as string, body: r.body as string, authorId: r.user_id as string, authorName: r.display_name as string,
      votes: r.votes as number, voted: !!r.voted, answered: !!r.answered_at, mine: r.user_id === userId, createdAt: new Date(r.created_at).toISOString(),
    })),
  }
}
