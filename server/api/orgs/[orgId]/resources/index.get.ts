import { z } from 'zod'

const Query = z.object({
  buildingId: z.string().uuid().optional(),
  floor: z.string().max(40).optional(),
  minCapacity: z.coerce.number().int().min(1).max(100000).optional(),
  category: z.enum(['conference_room', 'other']).optional(),
  /** Équipements exigés (identifiants séparés par des virgules) : la ressource doit tous les avoir. */
  features: z.string().max(4000).optional(),
  q: z.string().trim().max(100).optional(),
})

// Catalogue des ressources, avec filtres (bâtiment, étage, capacité, catégorie, équipements, recherche dans le nom généré).
// La description réservée aux administrateurs n'est renvoyée qu'à eux.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { role } = await requireMember(event, orgId)
  const q = parseQuery(event, Query)
  const featureIds = (q.features ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!z.array(z.string().uuid()).max(100).safeParse(featureIds).success) throw createError({ statusCode: 400, message: 'Identifiants d\'équipements invalides.' })
  const rows = await withOrg(orgId, tx => loadResources(tx, { buildingId: q.buildingId, floor: q.floor, minCapacity: q.minCapacity, category: q.category, featureIds }))
  const list = rows.map(r => toResourceView(r, role !== 'member'))
  const needle = q.q?.toLowerCase()
  return needle ? list.filter(r => r.autoName.toLowerCase().includes(needle)) : list
})
