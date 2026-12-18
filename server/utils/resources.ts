import { z } from 'zod'
import { autoName, type FeatureKind, type ResourceCategory } from '../../shared/utils/resources.ts'

type Tx = Parameters<Parameters<typeof withOrg>[1]>[0]

const opt = (max: number) => z.string().trim().max(max).nullish().transform(v => (v ? v : null))
const unique = (a: string[]) => new Set(a.map(x => x.toLowerCase())).size === a.length

export const BuildingBody = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/, "L'identifiant du bâtiment est composé de lettres, chiffres, points, tirets et espaces (64 caractères au plus)."),
  name: z.string().trim().min(1).max(100).nullish().transform(v => v ?? null),
  addressLines: z.array(z.string().trim().min(1, 'Une ligne d\'adresse ne peut pas être vide.').max(80, 'Une ligne d\'adresse fait 80 caractères au plus.')).min(1, 'La première ligne d\'adresse est obligatoire.').max(5, 'Une adresse a 5 lignes au plus.'),
  sublocality: opt(80),
  locality: opt(80),
  adminArea: opt(80),
  postalCode: opt(20),
  country: z.string().trim().min(2, 'Le pays est obligatoire.').max(80),
  floors: z.array(z.string().trim().min(1).max(40).regex(/^[^,\r\n]+$/, 'Un étage ne contient ni virgule ni retour à la ligne.')).min(1, 'Indiquez au moins un étage.').max(200).refine(unique, 'Un étage est répété.'),
  description: opt(1000),
  latitude: z.number().min(-90).max(90).nullish().transform(v => v ?? null),
  longitude: z.number().min(-180).max(180).nullish().transform(v => v ?? null),
}).refine(b => (b.latitude === null) === (b.longitude === null), { message: 'Latitude et longitude vont ensemble.' })
export type BuildingInput = z.infer<typeof BuildingBody>

export const FeatureBody = z.object({
  name: z.string().trim().min(1).max(60).regex(/^[^,\r\n]+$/, "Le nom d'un équipement ne contient ni virgule ni retour à la ligne."),
  kind: z.enum(['other', 'videoconference', 'telephony']).default('other'),
})

export const ResourceBody = z.object({
  name: z.string().trim().min(1, 'Le nom est obligatoire.').max(100),
  category: z.enum(['conference_room', 'other']),
  resourceType: opt(40),
  buildingId: z.string().uuid(),
  floorName: z.string().trim().min(1, "L'étage est obligatoire.").max(40),
  floorSection: opt(40),
  capacity: z.number().int().min(1, 'La capacité est un entier positif.').max(100000),
  userDescription: opt(500),
  description: opt(1000),
  featureIds: z.array(z.string().uuid()).max(100).default([]),
}).refine(r => r.category === 'other' || !r.resourceType, { message: 'Le type de ressource ne s\'applique qu\'aux ressources « autres ».', path: ['resourceType'] })
export type ResourceInput = z.infer<typeof ResourceBody>

export interface ResourceView {
  id: string, name: string, autoName: string, category: ResourceCategory, resourceType: string | null
  buildingId: string, buildingCode: string, buildingName: string | null, floorName: string, floorSection: string | null
  capacity: number, userDescription: string | null, description?: string | null
  features: { id: string, name: string, kind: FeatureKind }[], createdAt: string
  autoAccept: 'conflict_free' | 'all' | 'manual', shareLevel: 'free_busy' | 'details'
  managers: { id: string, displayName: string }[]
  notify?: { scheduled: boolean, changed: boolean, cancelled: boolean, daily: boolean }
  exemptRelease?: boolean
}

export const SOFT = { resourceName: 45, floorName: 15, floorSection: 15 }
/** Avertissements (non bloquants) sur les longueurs conseillées. */
export function resourceWarnings(r: { name: string, floorName: string, floorSection: string | null }) {
  const w: string[] = []
  if (r.name.length > SOFT.resourceName) w.push(`Le nom dépasse ${SOFT.resourceName} caractères (longueur conseillée).`)
  if (r.floorName.length > SOFT.floorName) w.push(`Le nom d'étage dépasse ${SOFT.floorName} caractères (longueur conseillée).`)
  if (r.floorSection && r.floorSection.length > SOFT.floorSection) w.push(`La zone d'étage dépasse ${SOFT.floorSection} caractères (longueur conseillée).`)
  return w
}

export function toResourceView(r: Record<string, any>, admin: boolean): ResourceView {
  const features = (r.features ?? []) as { id: string, name: string, kind: FeatureKind }[]
  const view: ResourceView = {
    id: r.id, name: r.name, category: r.category, resourceType: r.resource_type ?? null,
    buildingId: r.building_id, buildingCode: r.building_code, buildingName: r.building_name ?? null,
    floorName: r.floor_name, floorSection: r.floor_section ?? null, capacity: r.capacity,
    userDescription: r.user_description ?? null, features, createdAt: new Date(r.created_at).toISOString(),
    autoAccept: r.auto_accept ?? 'conflict_free', shareLevel: r.share_level ?? 'free_busy', managers: (r.managers ?? []) as { id: string, displayName: string }[],
    autoName: autoName({
      name: r.name, category: r.category, resourceType: r.resource_type, building: r.building_name ?? r.building_code,
      floorName: r.floor_name, floorSection: r.floor_section, capacity: r.capacity, features,
    }),
  }
  if (admin) {
    view.description = r.description ?? null
    view.notify = { scheduled: !!r.notify_scheduled, changed: !!r.notify_changed, cancelled: !!r.notify_cancelled, daily: !!r.notify_daily }
    view.exemptRelease = !!r.exempt_release
  }
  return view
}

/** Ressources de l'organisation, avec bâtiment et équipements, filtrées (étage, capacité, catégorie, équipements demandés : tous). */
export async function loadResources(tx: Tx, filters: { id?: string, buildingId?: string, floor?: string, minCapacity?: number, category?: string, featureIds?: string[] } = {}) {
  const feats = filters.featureIds ?? []
  return tx`
    SELECT r.*, b.code AS building_code, b.name AS building_name,
           COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'kind', f.kind) ORDER BY f.name)
                       FROM resource_feature_links l JOIN resource_features f ON f.org_id = l.org_id AND f.id = l.feature_id
                      WHERE l.org_id = r.org_id AND l.resource_id = r.id), '[]'::json) AS features,
           COALESCE((SELECT json_agg(json_build_object('id', u.id, 'displayName', u.display_name) ORDER BY u.display_name)
                       FROM resource_managers rm JOIN users u ON u.id = rm.user_id WHERE rm.resource_id = r.id), '[]'::json) AS managers
      FROM resources r JOIN buildings b ON b.org_id = r.org_id AND b.id = r.building_id
     WHERE (${filters.id ?? null}::uuid IS NULL OR r.id = ${filters.id ?? null}::uuid)
       AND (${filters.buildingId ?? null}::uuid IS NULL OR r.building_id = ${filters.buildingId ?? null}::uuid)
       AND (${filters.floor ?? null}::text IS NULL OR r.floor_name = ${filters.floor ?? null}::text)
       AND (${filters.minCapacity ?? null}::int IS NULL OR r.capacity >= ${filters.minCapacity ?? null}::int)
       AND (${filters.category ?? null}::text IS NULL OR r.category = ${filters.category ?? null}::text)
       AND (cardinality(${feats}::uuid[]) = 0 OR (SELECT count(*) FROM resource_feature_links l WHERE l.resource_id = r.id AND l.feature_id = ANY(${feats}::uuid[])) = cardinality(${feats}::uuid[]))
     ORDER BY b.code, r.floor_name, r.name`
}

/** Compte actuel d'une table de l'organisation (pour appliquer les limites). */
export async function countOf(tx: Tx, table: 'buildings' | 'resource_features' | 'resources') {
  const [r] = await tx`SELECT count(*)::int AS n FROM ${tx(table)}`
  return r!.n as number
}

/** Contrôle qu'un étage existe dans le bâtiment (les étages d'un bâtiment sont la seule source de vérité). */
export function assertFloor(floors: string[], floor: string) {
  if (!floors.includes(floor)) throw createError({ statusCode: 400, message: `L'étage « ${floor} » n'existe pas dans ce bâtiment (étages : ${floors.join(', ')}).`, data: { field: 'floorName' } })
}

/** Remplace les équipements d'une ressource ; refuse un équipement inconnu. */
export async function setFeatures(tx: Tx, orgId: string, resourceId: string, featureIds: string[]) {
  const ids = [...new Set(featureIds)]
  if (ids.length) {
    const found = await tx`SELECT id FROM resource_features WHERE id = ANY(${ids}::uuid[])`
    if (found.length !== ids.length) throw createError({ statusCode: 400, message: 'Équipement inconnu.', data: { field: 'featureIds' } })
  }
  await tx`DELETE FROM resource_feature_links WHERE resource_id = ${resourceId}`
  if (ids.length) await tx`INSERT INTO resource_feature_links ${tx(ids.map(feature_id => ({ org_id: orgId, resource_id: resourceId, feature_id })))}`
}

export function toBuildingView(r: Record<string, any>, admin: boolean) {
  return {
    id: r.id as string, code: r.code as string, name: (r.name ?? null) as string | null,
    addressLines: r.address_lines as string[], sublocality: r.sublocality ?? null, locality: r.locality ?? null,
    adminArea: r.admin_area ?? null, postalCode: r.postal_code ?? null, country: r.country as string,
    floors: r.floors as string[], latitude: r.latitude === null || r.latitude === undefined ? null : Number(r.latitude),
    longitude: r.longitude === null || r.longitude === undefined ? null : Number(r.longitude),
    resources: (r.resources ?? 0) as number,
    ...(admin ? { description: (r.description ?? null) as string | null } : {}),
  }
}

export const buildingColumns = (b: BuildingInput) => ({
  code: b.code, name: b.name, address_lines: b.addressLines, sublocality: b.sublocality, locality: b.locality, admin_area: b.adminArea,
  postal_code: b.postalCode, country: b.country, floors: b.floors, description: b.description, latitude: b.latitude, longitude: b.longitude,
})

/** Les ressources d'un bâtiment doivent rester sur un étage qui existe encore. */
export async function assertFloorsKept(tx: Tx, buildingId: string, floors: string[]) {
  const orphan = await tx`SELECT DISTINCT floor_name FROM resources WHERE building_id = ${buildingId} AND NOT (floor_name = ANY(${floors}::text[]))`
  if (orphan.length) {
    throw createError({ statusCode: 409, message: `Des ressources sont encore sur : ${orphan.map(o => o.floor_name).join(', ')}. Déplacez-les avant de retirer ces étages.`, data: { field: 'floors' } })
  }
}
