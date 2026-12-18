import { parseCsv, toCsv } from '../../shared/utils/csv.ts'
import { CSV_CATEGORY, RESOURCE_LIMITS, autoName, categoryToCsv } from '../../shared/utils/resources.ts'
import { BuildingBody, ResourceBody, loadResources, resourceWarnings, setFeatures, type BuildingInput } from './resources'

type Tx = Parameters<Parameters<typeof withOrg>[1]>[0]
export interface CsvIssue { line: number, field?: string, message: string }

const MAX_ERRORS = 100

/** Lit le CSV, vérifie la taille et les en-têtes (obligatoires, connus, sans doublon). */
function readTable(csv: string, required: string[], known: (h: string) => boolean) {
  if (csv.length > RESOURCE_LIMITS.csvBytes) throw createError({ statusCode: 413, message: 'Fichier trop volumineux (5 Mo au plus).' })
  let rows: string[][]
  try { rows = parseCsv(csv) } catch (e) { throw createError({ statusCode: 400, message: (e as Error).message }) }
  if (!rows.length) throw createError({ statusCode: 400, message: 'Le fichier est vide.' })
  const header = rows[0]!.map(h => h.trim())
  const errors: CsvIssue[] = []
  const seen = new Set<string>()
  for (const h of header) {
    if (!known(h)) errors.push({ line: 1, field: h, message: `Colonne inconnue : « ${h} ».` })
    if (seen.has(h.toLowerCase())) errors.push({ line: 1, field: h, message: `Colonne en double : « ${h} ».` })
    seen.add(h.toLowerCase())
  }
  for (const r of required) if (!header.includes(r)) errors.push({ line: 1, field: r, message: `Colonne obligatoire absente : « ${r} ».` })
  if (errors.length) throw createError({ statusCode: 422, message: "En-têtes du fichier invalides.", data: { errors } })
  return { header, data: rows.slice(1) }
}

const fail = (errors: CsvIssue[], message = 'Le fichier contient des erreurs : rien n\'a été enregistré.') =>
  createError({ statusCode: 422, message, data: { errors: errors.slice(0, MAX_ERRORS), total: errors.length } })

function cellOf(header: string[], row: string[]) {
  return (name: string) => {
    const i = header.indexOf(name)
    const v = i < 0 ? '' : (row[i] ?? '').trim()
    return v === '' ? null : v
  }
}

/** Message lisible d'une erreur zod, avec le champ concerné. */
function zodIssues(line: number, err: { issues: { path: PropertyKey[], message: string }[] }): CsvIssue[] {
  return err.issues.map(i => ({ line, field: i.path.length ? String(i.path[0]) : undefined, message: i.message }))
}

// ---------------------------------------------------------------- bâtiments
export const BUILDING_HEADERS = ['Building Id', 'Building Name', 'Address Line 1', 'Address Line 2', 'Address Line 3', 'Address Line 4', 'Address Line 5',
  'Sub-locality', 'Locality', 'Administrative Area', 'Postal Code', 'Country or Region', 'Floors', 'Description', 'Latitude', 'Longitude']

export async function exportBuildings(tx: Tx) {
  const rows = await tx`SELECT * FROM buildings ORDER BY code`
  return toCsv([BUILDING_HEADERS, ...rows.map(b => [
    b.code, b.name, ...[0, 1, 2, 3, 4].map(i => (b.address_lines as string[])[i] ?? ''),
    b.sublocality, b.locality, b.admin_area, b.postal_code, b.country, (b.floors as string[]).join(','), b.description, b.latitude, b.longitude,
  ])])
}

export async function importBuildings(tx: Tx, orgId: string, csv: string) {
  const { header, data } = readTable(csv, ['Building Id', 'Address Line 1', 'Country or Region', 'Floors'], h => BUILDING_HEADERS.includes(h))
  if (data.length > RESOURCE_LIMITS.buildings) throw createError({ statusCode: 400, message: `Trop de lignes : ${RESOURCE_LIMITS.buildings} bâtiments au plus.` })
  const existing = new Map((await tx`SELECT id, code FROM buildings`).map(b => [String(b.code).toLowerCase(), b.id as string]))
  const errors: CsvIssue[] = []
  const parsed: { line: number, input: BuildingInput }[] = []
  const codes = new Set<string>()
  data.forEach((row, idx) => {
    const line = idx + 2
    const c = cellOf(header, row)
    const num = (n: string) => { const v = c(n); return v === null ? null : Number(v.replace(',', '.')) }
    const lat = num('Latitude'); const lon = num('Longitude')
    if ((lat !== null && Number.isNaN(lat)) || (lon !== null && Number.isNaN(lon))) { errors.push({ line, field: 'Latitude', message: 'Latitude ou longitude non numérique.' }); return }
    const r = BuildingBody.safeParse({
      code: c('Building Id') ?? '', name: c('Building Name'),
      addressLines: ['Address Line 1', 'Address Line 2', 'Address Line 3', 'Address Line 4', 'Address Line 5'].map(c).filter((x): x is string => x !== null),
      sublocality: c('Sub-locality'), locality: c('Locality'), adminArea: c('Administrative Area'), postalCode: c('Postal Code'),
      country: c('Country or Region') ?? '', floors: (c('Floors') ?? '').split(',').map(s => s.trim()).filter(Boolean),
      description: c('Description'), latitude: lat, longitude: lon,
    })
    if (!r.success) { errors.push(...zodIssues(line, r.error)); return }
    const key = r.data.code.toLowerCase()
    if (codes.has(key)) { errors.push({ line, field: 'Building Id', message: `Identifiant répété dans le fichier : « ${r.data.code} ».` }); return }
    codes.add(key)
    parsed.push({ line, input: r.data })
  })
  const creating = parsed.filter(p => !existing.has(p.input.code.toLowerCase())).length
  const [{ n }] = await tx`SELECT count(*)::int AS n FROM buildings` as unknown as [{ n: number }]
  if (n + creating > RESOURCE_LIMITS.buildings) errors.push({ line: 1, message: `Limite dépassée : ${RESOURCE_LIMITS.buildings} bâtiments au plus.` })
  if (errors.length) throw fail(errors)

  // Les étages retirés ne doivent plus servir à une ressource.
  for (const p of parsed) {
    const id = existing.get(p.input.code.toLowerCase())
    if (!id) continue
    const orphan = await tx`SELECT DISTINCT floor_name FROM resources WHERE building_id = ${id} AND NOT (floor_name = ANY(${p.input.floors}::text[]))`
    if (orphan.length) errors.push({ line: p.line, field: 'Floors', message: `Des ressources sont encore sur : ${orphan.map(o => o.floor_name).join(', ')}.` })
  }
  if (errors.length) throw fail(errors)

  let created = 0; let updated = 0
  for (const { input } of parsed) {
    const cols = { code: input.code, name: input.name, address_lines: input.addressLines, sublocality: input.sublocality, locality: input.locality, admin_area: input.adminArea,
      postal_code: input.postalCode, country: input.country, floors: input.floors, description: input.description, latitude: input.latitude, longitude: input.longitude }
    const id = existing.get(input.code.toLowerCase())
    if (id) { await tx`UPDATE buildings SET ${tx(cols)} WHERE id = ${id}`; updated++ } else { await tx`INSERT INTO buildings ${tx({ org_id: orgId, ...cols })}`; created++ }
  }
  return { created, updated, warnings: [] as CsvIssue[] }
}

// ---------------------------------------------------------------- ressources
export const RESOURCE_HEADERS = ['Resource Id', 'Resource Name', 'Building Id', 'Resource Category', 'Resource Type', 'Floor Name', 'Capacity', 'Floor Section',
  'User Visible Description', 'Description']

export async function exportResources(tx: Tx) {
  const features = await tx`SELECT id, name FROM resource_features ORDER BY name`
  const list = await loadResources(tx)
  const rows = list.map((r) => {
    const have = new Set((r.features as { id: string }[]).map(f => f.id))
    const view = { name: r.name as string, category: r.category, resourceType: r.resource_type, building: (r.building_name ?? r.building_code) as string,
      floorName: r.floor_name as string, floorSection: r.floor_section, capacity: r.capacity as number, features: r.features }
    return [r.id, r.name, r.building_code, categoryToCsv(r.category), r.resource_type, r.floor_name, r.capacity, r.floor_section, r.user_description, r.description,
      ...features.map(f => (have.has(f.id as string) ? 'TRUE' : 'FALSE')), autoName(view as Parameters<typeof autoName>[0])]
  })
  return toCsv([[...RESOURCE_HEADERS, ...features.map(f => `#${f.name}`), 'Autogenerated name'], ...rows])
}

export async function importResources(tx: Tx, orgId: string, csv: string) {
  const { header, data } = readTable(csv, ['Resource Name', 'Building Id', 'Resource Category', 'Floor Name', 'Capacity'],
    h => RESOURCE_HEADERS.includes(h) || h === 'Autogenerated name' || (h.startsWith('#') && h.length > 1))
  if (data.length > RESOURCE_LIMITS.resources) throw createError({ statusCode: 400, message: `Trop de lignes : ${RESOURCE_LIMITS.resources} ressources au plus.` })

  const buildings = new Map((await tx`SELECT id, code, floors FROM buildings`).map(b => [String(b.code).toLowerCase(), { id: b.id as string, floors: b.floors as string[] }]))
  const features = new Map((await tx`SELECT id, name FROM resource_features`).map(f => [String(f.name).toLowerCase(), f.id as string]))
  const known = new Set((await tx`SELECT id FROM resources`).map(r => r.id as string))
  const featureCols = header.filter(h => h.startsWith('#'))
  const errors: CsvIssue[] = []
  const warnings: CsvIssue[] = []
  for (const h of featureCols) if (!features.has(h.slice(1).toLowerCase())) errors.push({ line: 1, field: h, message: `Équipement inconnu : « ${h.slice(1)} ». Créez-le d'abord (un fichier CSV n'en crée pas).` })

  type Row = { line: number, id: string | null, input: Record<string, any>, featureIds: string[] }
  const rowsOk: Row[] = []
  const ids = new Set<string>()
  data.forEach((row, idx) => {
    const line = idx + 2
    const c = cellOf(header, row)
    const bKey = (c('Building Id') ?? '').toLowerCase()
    const b = buildings.get(bKey)
    if (!b) { errors.push({ line, field: 'Building Id', message: `Bâtiment inconnu : « ${c('Building Id') ?? ''} ».` }); return }
    const catRaw = (c('Resource Category') ?? '').toUpperCase()
    if (!(catRaw in CSV_CATEGORY)) {
      errors.push({ line, field: 'Resource Category', message: catRaw === 'UNKNOWN' || catRaw === 'CATEGORY UNKNOWN' ? 'La catégorie « inconnue » est réservée aux anciennes ressources : utilisez CONFERENCE_ROOM ou OTHER.' : 'Catégorie invalide : utilisez CONFERENCE_ROOM ou OTHER.' })
      return
    }
    const cap = c('Capacity')
    const capacity = cap !== null && /^\d+$/.test(cap) ? Number(cap) : NaN
    const parsed = ResourceBody.safeParse({
      name: c('Resource Name') ?? '', category: CSV_CATEGORY[catRaw], resourceType: c('Resource Type'), buildingId: b.id,
      floorName: c('Floor Name') ?? '', floorSection: c('Floor Section'), capacity, userDescription: c('User Visible Description'), description: c('Description'),
    })
    if (!parsed.success) { errors.push(...zodIssues(line, parsed.error).map(e => (e.field === 'capacity' ? { ...e, field: 'Capacity', message: 'La capacité est un entier positif.' } : e))); return }
    if (!b.floors.includes(parsed.data!.floorName)) { errors.push({ line, field: 'Floor Name', message: `L'étage « ${parsed.data!.floorName} » n'existe pas dans ce bâtiment (étages : ${b.floors.join(', ')}).` }); return }
    const featureIds: string[] = []
    for (const h of featureCols) {
      const v = (c(h) ?? 'FALSE').toUpperCase()
      if (v !== 'TRUE' && v !== 'FALSE') { errors.push({ line, field: h, message: 'Utilisez TRUE ou FALSE.' }); return }
      const fid = features.get(h.slice(1).toLowerCase())
      if (v === 'TRUE' && fid) featureIds.push(fid)
    }
    let id = c('Resource Id')
    if (id !== null) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) { errors.push({ line, field: 'Resource Id', message: 'Identifiant de ressource invalide.' }); return }
      id = id.toLowerCase()
      if (ids.has(id)) { errors.push({ line, field: 'Resource Id', message: 'Identifiant répété dans le fichier.' }); return }
      ids.add(id)
      if (!known.has(id)) { warnings.push({ line, field: 'Resource Id', message: 'Identifiant inconnu : une nouvelle ressource est créée (ne modifiez pas l\'identifiant pour mettre à jour).' }); id = null }
    }
    for (const w of resourceWarnings({ name: parsed.data!.name, floorName: parsed.data!.floorName, floorSection: parsed.data!.floorSection })) warnings.push({ line, message: w })
    rowsOk.push({ line, id, input: parsed.data, featureIds })
  })
  const creating = rowsOk.filter(r => !r.id).length
  const [{ n }] = await tx`SELECT count(*)::int AS n FROM resources` as unknown as [{ n: number }]
  if (n + creating > RESOURCE_LIMITS.resources) errors.push({ line: 1, message: `Limite dépassée : ${RESOURCE_LIMITS.resources} ressources au plus.` })
  if (errors.length) throw fail(errors)

  let created = 0; let updated = 0
  for (const r of rowsOk) {
    const i = r.input
    const cols = { name: i.name, category: i.category, resource_type: i.resourceType, building_id: i.buildingId, floor_name: i.floorName, floor_section: i.floorSection,
      capacity: i.capacity, user_description: i.userDescription, description: i.description }
    let rid = r.id
    if (rid) { await tx`UPDATE resources SET ${tx(cols)} WHERE id = ${rid}`; updated++ } else {
      const [ins] = await tx`INSERT INTO resources ${tx({ org_id: orgId, ...cols })} RETURNING id`
      rid = ins!.id as string; created++
    }
    // Sans colonne « #équipement », les équipements actuels ne changent pas.
    if (featureCols.length) await setFeatures(tx, orgId, rid, r.featureIds)
  }
  return { created, updated, warnings: warnings.slice(0, MAX_ERRORS) }
}
