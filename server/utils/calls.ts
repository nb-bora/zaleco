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

export interface CallRow { id: string, code: string, title: string | null, conversationId: string | null, createdBy: string, createdAt: string, endedAt: string | null }
export const toCall = (r: Record<string, any>): CallRow => ({
  id: r.id, code: r.code, title: r.title, conversationId: r.conversation_id, createdBy: r.created_by, createdAt: r.created_at, endedAt: r.ended_at,
})

/** Accès à un appel : il doit exister dans l'organisation, ne pas être terminé, et — s'il vient d'une discussion — l'utilisateur doit y participer. */
export async function loadJoinableCall(tx: Tx, callIdOrCode: string, userId: string) {
  const byCode = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(callIdOrCode)
  const [r] = byCode
    ? await tx`SELECT * FROM calls WHERE code = ${callIdOrCode}`
    : await tx`SELECT * FROM calls WHERE id = ${callIdOrCode}`
  if (!r) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
  if (r.ended_at) throw createError({ statusCode: 410, message: 'Cette réunion est terminée.', data: { code: 'CALL_ENDED' } })
  if (r.conversation_id) await assertParticipant(tx, r.conversation_id, userId)
  return r
}
