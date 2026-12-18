// Règles communes (client et serveur) des ressources réservables : limites, catégories, nom généré.

/** Limites par organisation. */
export const RESOURCE_LIMITS = { buildings: 10_000, features: 100, resources: 10_000, addressLines: 5, addressLineLength: 80, csvBytes: 5_000_000 } as const
/** Longueurs conseillées (non bloquantes) : l'API renvoie un avertissement au-delà. */
export const SOFT_MAX = { resourceName: 45, floorName: 15, floorSection: 15 } as const

export type ResourceCategory = 'conference_room' | 'other'
export type FeatureKind = 'other' | 'videoconference' | 'telephony'
export const CATEGORY_LABEL: Record<ResourceCategory, string> = { conference_room: 'Salle de réunion', other: 'Autre ressource' }
export const FEATURE_KIND_LABEL: Record<FeatureKind, string> = { other: 'Autre', videoconference: 'Visioconférence', telephony: 'Téléphonie' }

/** Valeurs du fichier CSV pour la catégorie. */
export const CSV_CATEGORY: Record<string, ResourceCategory> = { CONFERENCE_ROOM: 'conference_room', OTHER: 'other' }
export const categoryToCsv = (c: ResourceCategory) => (c === 'conference_room' ? 'CONFERENCE_ROOM' : 'OTHER')

export interface NameInput {
  name: string
  category: ResourceCategory
  resourceType?: string | null
  /** Nom du bâtiment, à défaut son identifiant. */
  building: string
  floorName: string
  floorSection?: string | null
  capacity: number
  features: { name: string, kind: FeatureKind }[]
}

/**
 * Nom généré, affiché dans les listes d'invités, le champ « lieu » et les notifications.
 *  - salle : [bâtiment]-[étage] [nom] ([capacité]) [équipements audio et vidéo]
 *  - autre : [(type)]-[bâtiment]-[étage]-[nom] ([capacité]) [équipements audio et vidéo]
 * Seuls les équipements de visioconférence et de téléphonie y figurent.
 */
export function autoName(r: NameInput): string {
  const floor = r.floorSection ? `${r.floorName} ${r.floorSection}` : r.floorName
  const av = r.features.filter(f => f.kind !== 'other').map(f => f.name)
  const tail = `${r.name} (${r.capacity})${av.length ? ` [${av.join(', ')}]` : ''}`
  if (r.category === 'conference_room') return `${r.building}-${floor} ${tail}`
  const prefix = r.resourceType ? `(${r.resourceType})-` : ''
  return `${prefix}${r.building}-${floor}-${tail}`
}
