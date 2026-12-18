// Limites d'usage de l'agenda, par personne et par période glissante de 24 h. Valeurs ZALEKO inspirées des limites d'usage de Google Agenda
// (création d'événements, invitations par e-mail, agendas créés) : à ajuster, elles protègent la messagerie et la base contre les abus.
export const QUOTA_WINDOW_HOURS = 24
export const MAX_EVENTS_PER_DAY = 1000
export const MAX_INVITATIONS_PER_DAY = 2000

export interface Usage { events: number, invitations: number }

/** Premier dépassement (message en français), ou null si la demande passe. `add` : ce que la demande ajouterait. */
export function quotaExceeded(used: Usage, add: Usage): string | null {
  if (used.events + add.events > MAX_EVENTS_PER_DAY) return `Limite atteinte : ${MAX_EVENTS_PER_DAY} réunions créées par période de ${QUOTA_WINDOW_HOURS} h (déjà ${used.events}). Réessayez plus tard.`
  if (used.invitations + add.invitations > MAX_INVITATIONS_PER_DAY) return `Limite atteinte : ${MAX_INVITATIONS_PER_DAY} invitations par période de ${QUOTA_WINDOW_HOURS} h (déjà ${used.invitations}). Réessayez plus tard.`
  return null
}
