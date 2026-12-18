// Règles de réservation d'une ressource (partagées : le serveur décide, les tests et l'interface les expliquent).

export type AutoAccept = 'conflict_free' | 'all' | 'manual'
export type ShareLevel = 'free_busy' | 'details'
export type BookingStatus = 'pending' | 'accepted' | 'declined'

export const AUTO_ACCEPT_LABEL: Record<AutoAccept, string> = {
  conflict_free: 'Accepter automatiquement les réservations sans conflit',
  all: 'Accepter toutes les réservations (même en cas de conflit)',
  manual: 'Soumettre chaque réservation à un gestionnaire',
}
export const SHARE_LEVEL_LABEL: Record<ShareLevel, string> = {
  free_busy: 'Libre / occupé seulement',
  details: 'Voir les détails des réservations',
}

/** Une série dont plus de 8 dates (ou plus de la moitié) sont en conflit est refusée en entier. */
export const MAX_SERIES_CONFLICTS = 8
/** Ressources réservables dans une même réunion. */
export const MAX_RESOURCES_PER_MEETING = 20

export interface SlotDecision { status: BookingStatus, reason: string | null, conflict?: boolean }

/**
 * Décide du sort de chaque date demandée pour UNE ressource.
 *  - « all » : tout est accepté (la double réservation est voulue) ;
 *  - « manual » : tout attend un gestionnaire, qui vérifiera les conflits en acceptant ;
 *  - « conflict_free » : une date seule est acceptée sans conflit, sinon refusée. Pour une série, on accepte les dates libres
 *    et on refuse les dates en conflit tant que celles-ci sont au plus 8 ET au plus la moitié des dates ; au-delà, toute la série est refusée.
 */
export function decideSlots(policy: AutoAccept, conflicts: boolean[]): SlotDecision[] {
  const n = conflicts.length
  if (policy === 'all') return conflicts.map(() => ({ status: 'accepted', reason: null }))
  if (policy === 'manual') return conflicts.map(() => ({ status: 'pending', reason: null }))
  const c = conflicts.filter(Boolean).length
  if (n === 1) return [c ? { status: 'declined', reason: 'Déjà réservée sur ce créneau.', conflict: true } : { status: 'accepted', reason: null }]
  if (c === 0) return conflicts.map(() => ({ status: 'accepted', reason: null }))
  if (c <= MAX_SERIES_CONFLICTS && c * 2 <= n) {
    return conflicts.map(x => (x ? { status: 'declined', reason: 'Déjà réservée à cette date.', conflict: true } : { status: 'accepted', reason: null }))
  }
  return conflicts.map(() => ({ status: 'declined', reason: `Série refusée : ${c} date(s) sur ${n} sont déjà réservées (au plus ${MAX_SERIES_CONFLICTS}, et pas plus de la moitié).` }))
}

/** Règles du remplacement automatique d'une salle refusée (même bâtiment, mêmes équipements audio/vidéo, taille raisonnable). */
export const REPLACE_MAX_CAPACITY = 70
/** Libération automatique : salles de 20 places ou plus et réunions de plus de 4 h exclues ; trop tard à moins de 10 min du début. */
export const RELEASE_RULES = { minLeadMin: 10, maxDurationMin: 240, maxCapacity: 19 }
