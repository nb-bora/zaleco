import { randomInt } from 'node:crypto'
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk'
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

/** Jeton d'accès à UNE salle : identité = id du compte, durée courte, droits limités à cette salle. */
export async function roomToken(roomId: string, user: { id: string, displayName: string }, isHost: boolean) {
  const { key, secret } = livekitConfig()
  const at = new AccessToken(key, secret, { identity: user.id, name: user.displayName, ttl: '1h' })
  at.addGrant({ roomJoin: true, room: roomId, canPublish: true, canSubscribe: true, canPublishData: true, canUpdateOwnMetadata: true, roomAdmin: isHost })
  return at.toJwt()
}

export async function closeRoom(roomId: string) {
  const { key, secret, serverUrl } = livekitConfig()
  const http = serverUrl.replace(/^ws/, 'http')
  try { await new RoomServiceClient(http, key, secret).deleteRoom(roomId) } catch { /* salle déjà vide */ }
}

export interface CallRow {
  id: string, code: string, title: string | null, conversationId: string | null, createdBy: string, createdAt: string, endedAt: string | null
  scheduledAt: string | null, durationMin: number | null, description: string | null, cancelledAt: string | null
}
export const toCall = (r: Record<string, any>): CallRow => ({
  id: r.id, code: r.code, title: r.title, conversationId: r.conversation_id, createdBy: r.created_by, createdAt: r.created_at, endedAt: r.ended_at,
  scheduledAt: r.scheduled_at ?? null, durationMin: r.duration_min ?? null, description: r.description ?? null, cancelledAt: r.cancelled_at ?? null,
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
export const isCallHost = (call: Record<string, any>, userId: string, role: string) => call.created_by === userId || role === 'owner' || role === 'admin'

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
