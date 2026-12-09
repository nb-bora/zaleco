import { RoomServiceClient } from 'livekit-server-sdk'
import type { Tx } from './db'

export const MAX_BREAKOUTS = 30

/** Salle LiveKit d'une salle de groupe : distincte de la salle principale, donc isolée (on n'entend pas l'autre salle). */
export const breakoutRoomId = (callId: string, breakoutId: string) => `${callId}:${breakoutId}`

export type BreakoutStatus = 'none' | 'draft' | 'open' | 'closing'

export interface BreakoutState {
  status: BreakoutStatus
  selfSelect: boolean
  message: { text: string, at: string } | null
  closingAt: string | null
  /** Salle assignée à l'utilisateur (null s'il n'en a pas). */
  mine: string | null
  rooms: { id: string, name: string, position: number, count: number, members?: { id: string, name: string }[] }[]
}

/**
 * Passe automatiquement à « terminé » une session dont le compte à rebours est écoulé : les salles se referment
 * (statut « draft », affectations conservées pour pouvoir les rouvrir). Idempotent, appelé à chaque lecture.
 */
export async function settleBreakouts(tx: Tx, callId: string) {
  await tx`UPDATE calls SET breakouts_status = 'draft', breakouts_closing_at = NULL, breakouts_message = NULL, breakouts_message_at = NULL
            WHERE id = ${callId} AND breakouts_status = 'open' AND breakouts_closing_at IS NOT NULL AND breakouts_closing_at <= now()`
}

/** Nombre de personnes réellement présentes dans chaque salle LiveKit (0 si la salle n'existe pas encore). */
async function livePresence(callId: string, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  try {
    const { key, secret, serverUrl } = livekitConfig()
    const lk = new RoomServiceClient(serverUrl.replace(/^ws/, 'http'), key, secret)
    await Promise.all(ids.map(async (id) => {
      try { out.set(id, (await lk.listParticipants(breakoutRoomId(callId, id))).length) } catch { out.set(id, 0) }
    }))
  } catch { /* LiveKit indisponible : pas de compteurs */ }
  return out
}

export async function breakoutState(tx: Tx, callId: string, userId: string, isHost: boolean): Promise<BreakoutState> {
  await settleBreakouts(tx, callId)
  const [c] = await tx`SELECT breakouts_status, breakouts_closing_at, breakouts_self_select, breakouts_message, breakouts_message_at FROM calls WHERE id = ${callId}`
  const rooms = await tx`SELECT id, name, position FROM call_breakouts WHERE call_id = ${callId} ORDER BY position`
  const members = await tx`SELECT m.breakout_id, m.user_id, u.display_name FROM call_breakout_members m JOIN users u ON u.id = m.user_id WHERE m.call_id = ${callId}`
  const status: BreakoutStatus = c!.breakouts_status === 'open' && c!.breakouts_closing_at && new Date(c!.breakouts_closing_at).getTime() - Date.now() <= 60_000 ? 'closing' : c!.breakouts_status
  const mine = members.find(m => m.user_id === userId)?.breakout_id ?? null
  const presence = isHost && status !== 'none' && status !== 'draft' ? await livePresence(callId, rooms.map(r => r.id as string)) : new Map<string, number>()
  const visible = isHost || c!.breakouts_self_select || status === 'none' ? rooms : rooms.filter(r => r.id === mine)
  return {
    status,
    selfSelect: !!c!.breakouts_self_select,
    message: c!.breakouts_message ? { text: c!.breakouts_message, at: new Date(c!.breakouts_message_at).toISOString() } : null,
    closingAt: c!.breakouts_closing_at ? new Date(c!.breakouts_closing_at).toISOString() : null,
    mine,
    rooms: visible.map(r => ({
      id: r.id as string,
      name: r.name as string,
      position: r.position as number,
      count: presence.get(r.id as string) ?? 0,
      ...(isHost ? { members: members.filter(m => m.breakout_id === r.id).map(m => ({ id: m.user_id as string, name: m.display_name as string })) } : {}),
    })),
  }
}

export async function closeBreakoutRooms(tx: Tx, callId: string) {
  const rooms = await tx`SELECT id FROM call_breakouts WHERE call_id = ${callId}`
  for (const r of rooms) await closeRoom(breakoutRoomId(callId, r.id as string))
}
