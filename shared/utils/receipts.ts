// Accusés de réception / de lecture et présence : règles partagées par le serveur et l'interface.

/** Une activité du compte n'est enregistrée qu'une fois par intervalle (écritures limitées). */
export const PRESENCE_TOUCH_MS = 20_000
/** Une personne est « en ligne » si son dernier signe d'activité date de moins de ceci. */
export const ONLINE_WINDOW_S = 45

export type ReceiptState = 'sent' | 'delivered' | 'read'

export interface PeerReceipt { id: string, name: string, deliveredSeq: number, readSeq: number | null }

/**
 * État d'un message que j'ai envoyé, d'après les autres participants :
 *  - lu : tous l'ont lu (et partagent leurs confirmations) ;
 *  - remis : tous l'ont reçu sur leur appareil ;
 *  - envoyé : le serveur l'a, au moins une personne ne l'a pas encore reçu.
 */
export function receiptState(seq: number, peers: PeerReceipt[]): ReceiptState {
  if (!peers.length) return 'sent'
  if (peers.every(p => p.readSeq !== null && p.readSeq >= seq)) return 'read'
  if (peers.every(p => Math.max(p.deliveredSeq, p.readSeq ?? 0) >= seq)) return 'delivered'
  return 'sent'
}

/** « vu aujourd'hui à 14:32 », « vu hier à 09:05 », « vu le 12 déc. à 18:40 ». */
export function lastSeenLabel(iso: string | null | undefined, now = new Date()): string | null {
  if (!iso) return null
  const d = new Date(iso)
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86_400_000)
  if (diff <= 0) return `vu aujourd'hui à ${time}`
  if (diff === 1) return `vu hier à ${time}`
  return `vu le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${time}`
}

/** Même état à partir des seuils déjà agrégés (liste des conversations) : `read` vaut null si la lecture est inconnue. */
export function thresholdState(seq: number, delivered: number, read: number | null): ReceiptState {
  if (read !== null && read >= seq) return 'read'
  if (delivered >= seq) return 'delivered'
  return 'sent'
}
