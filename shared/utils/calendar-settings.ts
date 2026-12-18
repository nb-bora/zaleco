// Réglages d'agenda : valeurs, libellés et calculs purs (partagés serveur / interface / tests).

export type BufferMode = 'none' | 'start_later' | 'end_earlier'
export type AutoAdd = 'all' | 'after_response'
export type AgendaShare = 'none' | 'free_busy' | 'all'

export const BUFFER_LABEL: Record<BufferMode, string> = {
  none: 'Aucune marge',
  start_later: 'Commencer 5 minutes plus tard',
  end_earlier: 'Finir 5 minutes plus tôt',
}
export const AUTO_ADD_LABEL: Record<AutoAdd, string> = {
  all: 'Toutes les invitations',
  after_response: 'Seulement après ma réponse (oui ou peut-être)',
}
export const SHARE_LABEL: Record<AgendaShare, string> = {
  none: 'Ne pas partager mon agenda',
  free_busy: 'Libre / occupé seulement',
  all: 'Tous les détails de mes réunions',
}
export const DURATION_CHOICES = [15, 25, 30, 45, 50, 60, 90, 120]
/** La marge ne s'applique qu'aux réunions d'au moins 30 minutes (une courte réunion ne perd pas 5 minutes). */
export const BUFFER_MIN_DURATION = 30
export const BUFFER_MINUTES = 5

/** Applique la marge : « commencer plus tard » décale le début, « finir plus tôt » raccourcit la fin. Sans effet sous 30 minutes. */
export function applyBuffer(start: Date, durationMin: number, mode: BufferMode): { start: Date, durationMin: number } {
  if (mode === 'none' || durationMin < BUFFER_MIN_DURATION) return { start, durationMin }
  if (mode === 'start_later') return { start: new Date(start.getTime() + BUFFER_MINUTES * 60_000), durationMin: durationMin - BUFFER_MINUTES }
  return { start, durationMin: durationMin - BUFFER_MINUTES }
}

/** Niveau de partage effectif d'une personne : sa préférence, sinon le défaut de l'organisation. */
export const effectiveShare = (pref: AgendaShare | null | undefined, orgDefault: AgendaShare): AgendaShare => pref ?? orgDefault
/** Ajout des invitations : si l'organisation l'impose, « après réponse » quoi qu'ait choisi la personne. */
export const effectiveAutoAdd = (pref: AutoAdd | null | undefined, orgDefault: AutoAdd, locked: boolean): AutoAdd => (locked ? 'after_response' : (pref ?? orgDefault))

// ---------------------------------------------------------------- lieu de travail et statuts
export type WorkKind = 'home' | 'office' | 'other'
export type WlBanner = 'until_set' | 'until_dismissed' | 'repeat'
export type StatusKind = 'ooo' | 'focus'
export const WORK_KIND_LABEL: Record<WorkKind, string> = { home: 'À domicile', office: 'Au bureau', other: 'Autre lieu' }
export const WL_BANNER_LABEL: Record<WlBanner, string> = {
  until_set: 'Jusqu\'à ce que le lieu du jour soit renseigné',
  until_dismissed: 'Jusqu\'à ce que la personne ferme le rappel',
  repeat: 'Revenir à intervalle régulier après fermeture',
}
export const STATUS_LABEL: Record<StatusKind, string> = { ooo: 'Absent du bureau', focus: 'Temps de concentration' }
export const WL_BANNER_TEXT_MAX = 100
export const WL_REPEAT_MIN = 1
export const WL_REPEAT_MAX = 180
/** Plage maximale (jours) pour lire ou écrire des lieux de travail en une fois. */
export const WL_MAX_DAYS = 62
export const DEFAULT_BANNER_TEXT = 'Où travaillez-vous aujourd\'hui ?'

/** Le rappel s'affiche-t-il ? Jamais si la fonction est désactivée ou si le lieu du jour est déjà renseigné. */
export function bannerVisible(o: { enabled: boolean, mode: WlBanner, repeatDays: number, hasToday: boolean, dismissedAt: Date | null, now: Date }): boolean {
  if (!o.enabled || o.hasToday) return false
  if (o.mode === 'until_set') return true
  if (!o.dismissedAt) return true
  if (o.mode === 'until_dismissed') return false
  return o.now.getTime() - o.dismissedAt.getTime() >= o.repeatDays * 86_400_000
}

/** Bâtiments classés par nombre de personnes présentes (égalité : ordre alphabétique du code). */
export function rankBuildings<T extends { code: string }>(counts: Map<string, number>, info: Map<string, T>): Array<T & { buildingId: string, people: number }> {
  return [...counts].filter(([id]) => info.has(id)).map(([id, people]) => ({ ...info.get(id)!, buildingId: id, people }))
    .sort((a, b) => b.people - a.people || a.code.localeCompare(b.code))
}
