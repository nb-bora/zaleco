<script setup lang="ts">
import { mdiChartBoxOutline, mdiCogOutline, mdiCalendarClock, mdiInboxArrowDownOutline, mdiPlus, mdiPencilOutline, mdiTrashCanOutline, mdiUpload, mdiDownload, mdiDoorOpen, mdiDomain, mdiToolboxOutline, mdiAlertCircleOutline, mdiMagnify, mdiAccountGroupOutline, mdiLightningBoltOutline, mdiCheckCircleOutline, mdiAccountCheckOutline, mdiInformationOutline, mdiFlashOutline, mdiStairs, mdiTagOutline, mdiPuzzleOutline, mdiCalendarMonthOutline, mdiVideoOutline, mdiPhoneOutline, mdiMonitor, mdiPresentation, mdiWheelchairAccessibility, mdiProjector, mdiDotsVertical, mdiViewGridOutline, mdiFormatListBulleted, mdiFilterRemoveOutline, mdiMapMarkerOutline, mdiMicrophoneOutline, mdiWifi, mdiClockOutline, mdiCloseCircleOutline, mdiCheck, mdiClose, mdiRepeat, mdiAccountOutline, mdiChevronRight, mdiShapeOutline, mdiTextBoxOutline, mdiLockOutline, mdiPound, mdiCityVariantOutline, mdiMapOutline, mdiMailboxOutline, mdiEarth, mdiCrosshairsGps, mdiCompassOutline, mdiRename } from '@mdi/js'
import { AUTO_ACCEPT_LABEL, SHARE_LEVEL_LABEL, type AutoAccept, type ShareLevel } from '../../shared/utils/bookings'
import { CATEGORY_LABEL, FEATURE_KIND_LABEL, RESOURCE_LIMITS, type FeatureKind, type ResourceCategory } from '../../shared/utils/resources'

useHead({ title: 'Salles et ressources · ZALEKO' })

interface Feature { id: string, name: string, kind: FeatureKind, resources: number }
interface Building {
  id: string, code: string, name: string | null, addressLines: string[], sublocality: string | null, locality: string | null
  adminArea: string | null, postalCode: string | null, country: string, floors: string[], latitude: number | null, longitude: number | null
  resources: number, description?: string | null
}
interface Resource {
  id: string, name: string, autoName: string, category: ResourceCategory, resourceType: string | null, buildingId: string, buildingCode: string
  floorName: string, floorSection: string | null, capacity: number, userDescription: string | null, description?: string | null
  features: { id: string, name: string, kind: FeatureKind }[]
  autoAccept: AutoAccept, shareLevel: ShareLevel, managers: { id: string, displayName: string }[]
  notify?: { scheduled: boolean, changed: boolean, cancelled: boolean, daily: boolean }
  exemptRelease?: boolean
}
interface Pending { id: string, callId: string, seriesId: string | null, resourceId: string, name: string, title: string | null, scheduledAt: string, durationMin: number, organizer: string, conflict: boolean }
interface Issue { line: number, field?: string, message: string }

const session = useSession()
const orgId = computed(() => session.currentOrg.value?.id)
const admin = computed(() => session.canManage.value)
const base = computed(() => `/api/orgs/${orgId.value}`)

const route = useRoute()
type Tab = 'resources' | 'buildings' | 'features' | 'requests' | 'insights'
// L'onglet et la fenêtre ouverte vivent dans l'URL (?onglet=…&dialog=…&id=…) : un rechargement les retrouve.
const TAB_SLUG: Record<Tab, string> = { resources: 'ressources', buildings: 'batiments', features: 'equipements', insights: 'statistiques', requests: 'demandes' }
const slugToTab = (v: unknown): Tab => (Object.keys(TAB_SLUG) as Tab[]).find(k => TAB_SLUG[k] === v) ?? 'resources'
const router = useRouter()
let restored = false
const tab = ref<Tab>(slugToTab(route.query.onglet))
const buildings = ref<Building[]>([])
const features = ref<Feature[]>([])
const resources = ref<Resource[]>([])
const loading = ref(true)
const toast = ref({ show: false, text: '', color: 'success' })
const notify = (text: string, color = 'success') => { toast.value = { show: true, text, color } }

// Filtres du catalogue
const f = reactive({ q: typeof route.query.q === 'string' ? route.query.q.slice(0, 100) : '', buildingId: null as string | null, floor: null as string | null, minCapacity: null as number | null, category: null as ResourceCategory | null, features: [] as string[] })
const floorItems = computed(() => {
  const b = buildings.value.find(x => x.id === f.buildingId)
  return b ? b.floors : [...new Set(buildings.value.flatMap(x => x.floors))]
})

async function loadAll() {
  if (!orgId.value) return
  loading.value = true
  try {
    [buildings.value, features.value] = await Promise.all([api<Building[]>(`${base.value}/buildings`), api<Feature[]>(`${base.value}/features`)])
    await loadResources()
    await loadPending()
    if (admin.value) void loadOrgSettings()
  } catch (e) { notify(errorMessage(e), 'error') } finally { loading.value = false; if (!restored) restoreFromUrl() }
}
async function loadResources() {
  const query: Record<string, string | number> = {}
  if (f.q.trim()) query.q = f.q.trim()
  if (f.buildingId) query.buildingId = f.buildingId
  if (f.floor) query.floor = f.floor
  if (f.minCapacity) query.minCapacity = f.minCapacity
  if (f.category) query.category = f.category
  if (f.features.length) query.features = f.features.join(',')
  resources.value = await api<Resource[]>(`${base.value}/resources`, { query })
}
const pending = ref<Pending[]>([])
async function loadPending() { pending.value = await api<Pending[]>(`${base.value}/bookings/pending`).catch(() => []) }
const fmtWhen = (iso: string, min: number) => {
  const s = new Date(iso)
  const d = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(s)
  return `${d} · ${min} min`
}
const decisionBusy = ref<string | null>(null)
async function decide(p: Pending, decision: 'accept' | 'decline', scope: 'occurrence' | 'series' = 'occurrence') {
  decisionBusy.value = p.id
  try {
    const r = await api<{ accepted: number, declined: number }>(`${base.value}/bookings/${p.id}/decision`, { method: 'POST', body: { decision, scope } })
    notify(decision === 'accept' ? `${r.accepted} acceptée(s)${r.declined ? `, ${r.declined} refusée(s) pour conflit` : ''}` : `${r.declined} refusée(s)`)
    await loadPending()
  } catch (e) { notify(errorMessage(e), 'error'); await loadPending() } finally { decisionBusy.value = null }
}

// ------------------------------------------------------------ règles de réservation
interface Member { id: string, displayName: string }
const sDlg = ref<Resource | null>(null)
const sForm = reactive({ autoAccept: 'conflict_free' as AutoAccept, shareLevel: 'free_busy' as ShareLevel, managerIds: [] as string[], notifyScheduled: false, notifyChanged: false, notifyCancelled: false, notifyDaily: false, exemptRelease: false })
const sBusy = ref(false)
const sError = ref('')
const members = ref<Member[]>([])
async function openSettings(r: Resource) {
  sError.value = ''
  Object.assign(sForm, { autoAccept: r.autoAccept, shareLevel: r.shareLevel, managerIds: r.managers.map(m => m.id), notifyScheduled: !!r.notify?.scheduled, notifyChanged: !!r.notify?.changed, notifyCancelled: !!r.notify?.cancelled, notifyDaily: !!r.notify?.daily, exemptRelease: !!r.exemptRelease })
  sDlg.value = r
  if (!members.value.length) members.value = await api<Member[]>(`${base.value}/members`).catch(() => [])
}
async function saveSettings() {
  if (!sDlg.value) return
  sBusy.value = true; sError.value = ''
  try {
    await api(`${base.value}/resources/${sDlg.value.id}/booking-settings`, { method: 'PUT', body: { ...sForm } })
    sDlg.value = null; notify('Règles enregistrées'); await loadAll()
  } catch (e) { sError.value = errorMessage(e) } finally { sBusy.value = false }
}

// ------------------------------------------------------------ planning d'une ressource
const pDlg = ref<Resource | null>(null)
const pRows = ref<{ id: string, status: string, start: string, end: string, title?: string, organizer?: string }[]>([])
const pLoading = ref(false)
async function openPlanning(r: Resource) {
  pDlg.value = r; pLoading.value = true; pRows.value = []
  const from = new Date(); const to = new Date(from.getTime() + 14 * 86_400_000)
  try { pRows.value = await api(`${base.value}/resources/${r.id}/bookings`, { query: { from: from.toISOString(), to: to.toISOString() } }) } catch (e) { notify(errorMessage(e), 'error') } finally { pLoading.value = false }
}
const fmtRange = (a: string, b: string) => {
  const s = new Date(a); const e = new Date(b)
  return `${new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(s)} – ${new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(e)}`
}
// ------------------------------------------------------------ réglages d'agenda de l'organisation
const orgSet = reactive({ releaseUnused: false, autoreplace: true })
async function loadOrgSettings() { Object.assign(orgSet, await api(`${base.value}/calendar-settings`).catch(() => orgSet)) }
async function saveOrgSettings() {
  try { await api(`${base.value}/calendar-settings`, { method: 'PUT', body: { ...orgSet } }); notify('Réglages enregistrés') } catch (e) { notify(errorMessage(e), 'error'); await loadOrgSettings() }
}

// ------------------------------------------------------------ statistiques
interface Insight { resourceId: string, name: string, building: string, floor: string, capacity: number, bookings: number, hoursBooked: number, utilizationPct: number, avgPeople: number | null, avgOccupancyPct: number | null, cancelled: number, declined: number, released: number, replacedIn: number }
const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const range = reactive({ from: isoDay(new Date(Date.now() - 29 * 86_400_000)), to: isoDay(new Date()) })
const insights = ref<Insight[]>([])
const insLoading = ref(false)
async function loadInsights() {
  if (!admin.value) return
  insLoading.value = true
  try { insights.value = await api<Insight[]>(`${base.value}/resources/insights`, { query: { from: range.from, to: range.to } }) } catch (e) { notify(errorMessage(e), 'error') } finally { insLoading.value = false }
}
const insTotals = computed(() => {
  const l = insights.value
  const sum = (k: 'bookings' | 'hoursBooked' | 'cancelled' | 'declined') => l.reduce((a, i) => a + i[k], 0)
  return {
    bookings: sum('bookings'),
    hours: Math.round(sum('hoursBooked') * 10) / 10,
    avgUse: l.length ? Math.round(l.reduce((a, i) => a + i.utilizationPct, 0) / l.length) : 0,
    lost: sum('cancelled') + sum('declined'),
  }
})
const useTone = (pct: number) => (pct >= 70 ? 'is-high' : pct >= 30 ? 'is-mid' : 'is-low')
const insightsCsvUrl = computed(() => `${base.value}/resources/insights?from=${range.from}&to=${range.to}&format=csv`)
watch(tab, (t) => { if (t === 'insights') void loadInsights() })
watch(() => [range.from, range.to], () => { if (tab.value === 'insights') void loadInsights() })
const policyShort: Record<AutoAccept, string> = { conflict_free: 'Automatique', all: 'Tout accepté', manual: 'Sur approbation' }
const policyIcon: Record<AutoAccept, string> = { conflict_free: mdiLightningBoltOutline, all: mdiCheckCircleOutline, manual: mdiAccountCheckOutline }
const roomIcon: Record<ResourceCategory, string> = { conference_room: mdiDoorOpen, other: mdiToolboxOutline }

// ------------------------------------------------------------ présentation du catalogue
const view = ref<'grid' | 'list'>('grid')
onMounted(() => { const v = localStorage.getItem('zk-res-view'); if (v === 'list' || v === 'grid') view.value = v })
watch(view, v => localStorage.setItem('zk-res-view', v))
// Équipement → icône (par type, sinon d'après le nom).
function featureIcon(x: { name: string, kind: FeatureKind }) {
  const n = x.name.toLowerCase()
  if (x.kind === 'videoconference' || /visio|vid[ée]o|zoom|teams|meet/.test(n)) return mdiVideoOutline
  if (x.kind === 'telephony' || /t[ée]l[ée]ph|phone|audio/.test(n)) return mdiPhoneOutline
  if (/[ée]cran|screen|tv|moniteur/.test(n)) return mdiMonitor
  if (/tableau|white|paper/.test(n)) return mdiPresentation
  if (/pmr|accessib|handi/.test(n)) return mdiWheelchairAccessibility
  if (/projec/.test(n)) return mdiProjector
  if (/micro|sono/.test(n)) return mdiMicrophoneOutline
  if (/wifi|r[ée]seau/.test(n)) return mdiWifi
  return mdiPuzzleOutline
}
const MAX_FEATURES = 4
// Disponibilité à l'instant : une ressource avec une réservation acceptée ou demandée en ce moment est « occupée ».
const busyNow = ref<Set<string>>(new Set())
async function loadBusyNow() {
  if (!orgId.value) return
  const r = await api<{ busy: string[] }>(`${base.value}/resources/availability`, { query: { start: new Date().toISOString(), durationMin: 5 } }).catch(() => null)
  if (r) busyNow.value = new Set(r.busy)
}
let busyTimer: ReturnType<typeof setInterval>
onMounted(() => { busyTimer = setInterval(loadBusyNow, 60_000) })
onBeforeUnmount(() => clearInterval(busyTimer))
const onlyFree = ref(false)
const shown = computed(() => (onlyFree.value ? resources.value.filter(r => !busyNow.value.has(r.id)) : resources.value))
// Regroupement par bâtiment quand le résultat en couvre plusieurs.
const grouped = computed(() => {
  const map = new Map<string, { building: Building | undefined, items: Resource[] }>()
  for (const r of shown.value) {
    const g = map.get(r.buildingId) ?? { building: buildings.value.find(b => b.id === r.buildingId), items: [] }
    g.items.push(r); map.set(r.buildingId, g)
  }
  return [...map.values()].sort((a, b) => (a.building?.name ?? a.building?.code ?? '').localeCompare(b.building?.name ?? b.building?.code ?? ''))
})
const filtersActive = computed(() => !!(f.q || f.buildingId || f.floor || f.minCapacity || f.category || f.features.length || onlyFree.value))
function resetFilters() { Object.assign(f, { q: '', buildingId: null, floor: null, minCapacity: null, category: null, features: [] }); onlyFree.value = false }
function toggleFeature(id: string) { f.features = f.features.includes(id) ? f.features.filter(x => x !== id) : [...f.features, id] }
const buildingLabel = (b?: Building) => (b ? (b.name ? `${b.name}` : b.code) : '')
const buildingPlace = (b?: Building) => [b?.locality, b?.country].filter(Boolean).join(', ')
const floorLabel = (n: string) => (/^-?\d+$/.test(n.trim()) ? (n.trim() === '0' ? 'Rez-de-chaussée' : `Étage ${n.trim()}`) : n)
const counts = computed(() => ({ rooms: resources.value.length, buildings: buildings.value.length, pending: pending.value.length }))
watch(orgId, async () => { await loadAll(); void loadBusyNow() }, { immediate: true })
let t: ReturnType<typeof setTimeout>
watch(f, () => { clearTimeout(t); t = setTimeout(() => loadResources().catch(e => notify(errorMessage(e), 'error')), 250) }, { deep: true })
watch(() => f.buildingId, () => { f.floor = null })

// ------------------------------------------------------------ ressource
const rDlg = ref(false)
const rId = ref<string | null>(null)
const rForm = reactive({ name: '', category: 'conference_room' as ResourceCategory, resourceType: '', buildingId: '' as string, floorName: '', floorSection: '', capacity: 4, userDescription: '', description: '', featureIds: [] as string[] })
const rBusy = ref(false)
const rError = ref('')
const rFloors = computed(() => buildings.value.find(b => b.id === rForm.buildingId)?.floors ?? [])
function openResource(r?: Resource) {
  rError.value = ''
  rId.value = r?.id ?? null
  Object.assign(rForm, r
    ? { name: r.name, category: r.category, resourceType: r.resourceType ?? '', buildingId: r.buildingId, floorName: r.floorName, floorSection: r.floorSection ?? '', capacity: r.capacity, userDescription: r.userDescription ?? '', description: r.description ?? '', featureIds: r.features.map(x => x.id) }
    : { name: '', category: 'conference_room', resourceType: '', buildingId: buildings.value[0]?.id ?? '', floorName: buildings.value[0]?.floors[0] ?? '', floorSection: '', capacity: 4, userDescription: '', description: '', featureIds: [] })
  rDlg.value = true
}
watch(() => rForm.buildingId, (id) => { if (!rFloors.value.includes(rForm.floorName)) rForm.floorName = buildings.value.find(b => b.id === id)?.floors[0] ?? '' })
async function saveResource() {
  rBusy.value = true; rError.value = ''
  try {
    const body = { ...rForm, resourceType: rForm.category === 'other' ? rForm.resourceType || null : null, floorSection: rForm.floorSection || null, userDescription: rForm.userDescription || null, description: rForm.description || null }
    const out = await api<{ warnings?: string[] }>(rId.value ? `${base.value}/resources/${rId.value}` : `${base.value}/resources`, { method: rId.value ? 'PATCH' : 'POST', body })
    rDlg.value = false
    notify(out.warnings?.length ? `Enregistrée. ${out.warnings.join(' ')}` : 'Ressource enregistrée', out.warnings?.length ? 'warning' : 'success')
    await loadAll()
  } catch (e) { rError.value = errorMessage(e) } finally { rBusy.value = false }
}

// ------------------------------------------------------------ bâtiment
const bDlg = ref(false)
const bId = ref<string | null>(null)
const bForm = reactive({ code: '', name: '', addressLines: [''] as string[], sublocality: '', locality: '', adminArea: '', postalCode: '', country: '', floorsText: '', description: '', latitude: '' as string, longitude: '' as string })
const bBusy = ref(false)
const bError = ref('')
function openBuilding(b?: Building) {
  bError.value = ''
  bId.value = b?.id ?? null
  Object.assign(bForm, b
    ? { code: b.code, name: b.name ?? '', addressLines: [...b.addressLines], sublocality: b.sublocality ?? '', locality: b.locality ?? '', adminArea: b.adminArea ?? '', postalCode: b.postalCode ?? '', country: b.country, floorsText: b.floors.join(', '), description: b.description ?? '', latitude: b.latitude?.toString() ?? '', longitude: b.longitude?.toString() ?? '' }
    : { code: '', name: '', addressLines: [''], sublocality: '', locality: '', adminArea: '', postalCode: '', country: '', floorsText: '', description: '', latitude: '', longitude: '' })
  bDlg.value = true
}
async function saveBuilding() {
  bBusy.value = true; bError.value = ''
  try {
    const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')))
    const body = {
      code: bForm.code, name: bForm.name || null, addressLines: bForm.addressLines.map(l => l.trim()).filter(Boolean),
      sublocality: bForm.sublocality || null, locality: bForm.locality || null, adminArea: bForm.adminArea || null, postalCode: bForm.postalCode || null,
      country: bForm.country, floors: bForm.floorsText.split(',').map(s => s.trim()).filter(Boolean), description: bForm.description || null,
      latitude: num(bForm.latitude), longitude: num(bForm.longitude),
    }
    await api(bId.value ? `${base.value}/buildings/${bId.value}` : `${base.value}/buildings`, { method: bId.value ? 'PATCH' : 'POST', body })
    bDlg.value = false; notify('Bâtiment enregistré'); await loadAll()
  } catch (e) { bError.value = errorMessage(e) } finally { bBusy.value = false }
}

// ------------------------------------------------------------ équipement
const fDlg = ref(false)
const fId = ref<string | null>(null)
const fForm = reactive({ name: '', kind: 'other' as FeatureKind })
const fBusy = ref(false)
const fError = ref('')
function openFeature(x?: Feature) { fError.value = ''; fId.value = x?.id ?? null; Object.assign(fForm, x ? { name: x.name, kind: x.kind } : { name: '', kind: 'other' }); fDlg.value = true }
async function saveFeature() {
  fBusy.value = true; fError.value = ''
  try {
    await api(fId.value ? `${base.value}/features/${fId.value}` : `${base.value}/features`, { method: fId.value ? 'PATCH' : 'POST', body: { ...fForm } })
    fDlg.value = false; notify('Équipement enregistré'); await loadAll()
  } catch (e) { fError.value = errorMessage(e) } finally { fBusy.value = false }
}

// ------------------------------------------------------------ suppression
const del = ref<{ kind: 'resources' | 'buildings' | 'features', id: string, label: string, warn: string } | null>(null)
const delBusy = ref(false)
async function confirmDelete() {
  if (!del.value) return
  delBusy.value = true
  try {
    await api(`${base.value}/${del.value.kind}/${del.value.id}`, { method: 'DELETE' })
    del.value = null; notify('Supprimé'); await loadAll()
  } catch (e) { notify(errorMessage(e), 'error'); del.value = null } finally { delBusy.value = false }
}

// ------------------------------------------------------------ CSV
const imp = ref<{ kind: 'resources' | 'buildings', text: string, name: string } | null>(null)
const impBusy = ref(false)
const impIssues = ref<Issue[]>([])
const impTotal = ref(0)
const impOk = ref('')
const fileInput = ref<HTMLInputElement>()
const fileKind = ref<'resources' | 'buildings'>('resources')
function pickFile(kind: 'resources' | 'buildings') { fileKind.value = kind; fileInput.value?.click() }
async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file) return
  if (file.size > RESOURCE_LIMITS.csvBytes) return notify('Fichier trop volumineux (5 Mo au plus).', 'error')
  impIssues.value = []; impTotal.value = 0; impOk.value = ''
  imp.value = { kind: fileKind.value, text: await file.text(), name: file.name }
}
async function runImport() {
  if (!imp.value) return
  impBusy.value = true; impIssues.value = []; impOk.value = ''
  try {
    const r = await api<{ created: number, updated: number, warnings: Issue[] }>(`${base.value}/${imp.value.kind}/import`, { method: 'POST', body: { csv: imp.value.text } })
    impOk.value = `${r.created} créé(s), ${r.updated} mis à jour.${r.warnings.length ? ` ${r.warnings.length} avertissement(s) : ${r.warnings.slice(0, 5).map(w => `ligne ${w.line} — ${w.message}`).join(' · ')}` : ''}`
    await loadAll()
  } catch (e) {
    const d = (e as { data?: { data?: { errors?: Issue[], total?: number } } }).data?.data
    if (d?.errors) { impIssues.value = d.errors; impTotal.value = d.total ?? d.errors.length } else notify(errorMessage(e), 'error')
  } finally { impBusy.value = false }
}
const exportUrl = (kind: 'resources' | 'buildings') => `${base.value}/${kind}/export`

// Champs des formulaires : contour, espacement géré par la grille .zk-form.
const formDefaults = {
  VTextField: { variant: 'outlined', density: 'comfortable', hideDetails: 'auto' },
  VSelect: { variant: 'outlined', density: 'comfortable', hideDetails: 'auto' },
  VTextarea: { variant: 'outlined', density: 'comfortable', hideDetails: 'auto' },
}
const catItems = Object.entries(CATEGORY_LABEL).map(([value, title]) => ({ value, title }))
const kindItems = Object.entries(FEATURE_KIND_LABEL).map(([value, title]) => ({ value, title }))
const buildingItems = computed(() => buildings.value.map(b => ({ value: b.id, title: b.name ? `${b.name} (${b.code})` : b.code })))
const featureItems = computed(() => features.value.map(x => ({ value: x.id, title: x.name })))

// ------------------------------------------------------------ onglet et fenêtre dans l'URL
const currentDialog = computed<{ dialog: string, id?: string } | null>(() => {
  if (rDlg.value) return { dialog: 'ressource', id: rId.value ?? undefined }
  if (bDlg.value) return { dialog: 'batiment', id: bId.value ?? undefined }
  if (fDlg.value) return { dialog: 'equipement', id: fId.value ?? undefined }
  if (sDlg.value) return { dialog: 'reglages', id: sDlg.value.id }
  if (pDlg.value) return { dialog: 'planning', id: pDlg.value.id }
  return null
})
function syncUrl() {
  if (!restored) return
  const q: Record<string, unknown> = { ...route.query }
  delete q.onglet; delete q.dialog; delete q.id
  if (tab.value !== 'resources') q.onglet = TAB_SLUG[tab.value]
  const d = currentDialog.value
  if (d) { q.dialog = d.dialog; if (d.id) q.id = d.id }
  if (JSON.stringify(q) !== JSON.stringify(route.query)) router.replace({ query: q as Record<string, string> })
}
function restoreFromUrl() {
  restored = true
  if (tab.value === 'insights' && !admin.value) tab.value = 'resources'
  const d = route.query.dialog
  const id = typeof route.query.id === 'string' ? route.query.id : null
  if (typeof d === 'string') {
    if (d === 'planning') { const r = resources.value.find(x => x.id === id); if (r) openPlanning(r) }
    else if (admin.value) {
      if (d === 'ressource') { const r = resources.value.find(x => x.id === id); if (r || (!id && buildings.value.length)) openResource(r) }
      else if (d === 'batiment') { const b = buildings.value.find(x => x.id === id); if (b || !id) openBuilding(b) }
      else if (d === 'equipement') { const x = features.value.find(y => y.id === id); if (x || !id) openFeature(x) }
      else if (d === 'reglages') { const r = resources.value.find(x => x.id === id); if (r) openSettings(r) }
    }
  }
  syncUrl()
}
watch([tab, currentDialog], syncUrl)
</script>

<template>
  <div class="zk-res">
    <header class="zk-res__hero">
      <div class="zk-res__head">
        <div class="zk-res__title">
          <div class="zk-res__badge" aria-hidden="true"><v-icon :icon="mdiDomain" size="28" /></div>
          <div class="min-w-0">
            <p class="zk-eyebrow mb-1">Catalogue</p>
            <h1 class="zk-res__h1">Salles et ressources</h1>
            <p class="zk-res__lead">Réservez une salle ou un équipement depuis n'importe quelle réunion.</p>
          </div>
        </div>
        <div v-if="admin" class="zk-res__cta">
          <v-btn color="primary" rounded="lg" :prepend-icon="mdiPlus" :disabled="!buildings.length" data-test="add-resource" @click="openResource()">Ajouter une ressource</v-btn>
          <v-menu location="bottom end">
            <template #activator="{ props: mp }">
              <v-btn v-bind="mp" variant="outlined" rounded="lg" :icon="mdiDotsVertical" aria-label="Importer ou exporter" />
            </template>
            <v-list density="comfortable" min-width="220">
              <v-list-item :prepend-icon="mdiUpload" title="Importer un CSV" @click="pickFile('resources')" />
              <v-list-item :prepend-icon="mdiDownload" title="Exporter en CSV" :href="exportUrl('resources')" download />
            </v-list>
          </v-menu>
        </div>
      </div>
      <ul class="zk-res__facts" aria-label="Récapitulatif">
        <li class="zk-res__fact">
          <span class="zk-res__ficon" aria-hidden="true"><v-icon :icon="mdiDoorOpen" size="22" /></span>
          <div class="zk-res__ftxt"><strong class="zk-tabular">{{ counts.rooms }}</strong><span>ressource{{ counts.rooms > 1 ? 's' : '' }}</span></div>
        </li>
        <li class="zk-res__fact">
          <span class="zk-res__ficon" aria-hidden="true"><v-icon :icon="mdiDomain" size="22" /></span>
          <div class="zk-res__ftxt"><strong class="zk-tabular">{{ counts.buildings }}</strong><span>bâtiment{{ counts.buildings > 1 ? 's' : '' }}</span></div>
        </li>
        <li class="zk-res__fact">
          <span class="zk-res__ficon" aria-hidden="true"><v-icon :icon="mdiToolboxOutline" size="22" /></span>
          <div class="zk-res__ftxt"><strong class="zk-tabular">{{ features.length }}</strong><span>équipement{{ features.length > 1 ? 's' : '' }}</span></div>
        </li>
        <li class="zk-res__fact zk-res__fact--pend">
          <component :is="counts.pending ? 'button' : 'div'" class="zk-res__factin" :class="{ 'is-active': counts.pending }" :type="counts.pending ? 'button' : undefined" @click="counts.pending && (tab = 'requests')">
            <span class="zk-res__ficon zk-res__ficon--warn" aria-hidden="true"><v-icon :icon="mdiInboxArrowDownOutline" size="22" /></span>
            <div class="zk-res__ftxt"><strong class="zk-tabular">{{ counts.pending }}</strong><span>demande{{ counts.pending > 1 ? 's' : '' }} à traiter</span></div>
            <v-icon v-if="counts.pending" :icon="mdiChevronRight" size="20" class="zk-res__fgo" />
          </component>
        </li>
      </ul>
    </header>

    <v-alert v-if="!admin" type="info" variant="tonal" class="mb-4" density="comfortable">Vous consultez le catalogue. Seuls les propriétaires et administrateurs peuvent le modifier.</v-alert>

    <v-tabs v-model="tab" color="primary" class="zk-res__tabs" hide-slider>
      <v-tab value="resources"><v-icon :icon="mdiDoorOpen" start />Ressources ({{ resources.length }})</v-tab>
      <v-tab value="buildings"><v-icon :icon="mdiDomain" start />Bâtiments ({{ buildings.length }})</v-tab>
      <v-tab value="features"><v-icon :icon="mdiToolboxOutline" start />Équipements ({{ features.length }})</v-tab>
      <v-tab v-if="admin" value="insights" data-test="tab-insights"><v-icon :icon="mdiChartBoxOutline" start />Statistiques</v-tab>
      <v-tab v-if="admin || pending.length" value="requests" data-test="tab-requests"><v-icon :icon="mdiInboxArrowDownOutline" start />Demandes<v-badge v-if="pending.length" :content="pending.length" color="warning" inline class="ml-2" /></v-tab>
    </v-tabs>

    <input id="zk-csv-file" ref="fileInput" aria-label="Importer un fichier CSV" type="file" accept=".csv,text/csv" hidden data-test="csv-file" @change="onFile">

    <!-- Ressources -->
    <section v-show="tab === 'resources'">
      <v-card v-if="admin" flat class="zk-res__auto" data-test="org-settings">
        <div class="zk-res__auto-head">
          <span class="zk-res__ficon zk-res__ficon--sm" aria-hidden="true"><v-icon :icon="mdiFlashOutline" size="20" /></span>
          <div><div class="zk-res__auto-title">Automatisations</div><div class="zk-res__auto-sub">S'appliquent à toutes les ressources de l'organisation.</div></div>
        </div>
        <div class="zk-res__auto-sw">
          <v-switch v-model="orgSet.autoreplace" color="primary" density="compact" hide-details label="Remplacer une salle refusée par une salle équivalente" @update:model-value="saveOrgSettings" />
          <v-switch v-model="orgSet.releaseUnused" color="primary" density="compact" hide-details label="Libérer les salles dont tous les invités ont décliné" data-test="switch-release" @update:model-value="saveOrgSettings" />
        </div>
      </v-card>

      <div class="zk-res__toolbar" role="search">
        <div class="zk-res__row">
          <v-text-field v-model="f.q" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher une salle, un équipement…" aria-label="Rechercher" density="comfortable" hide-details variant="outlined" rounded="lg" clearable class="zk-res__search" />
          <v-select v-model="f.buildingId" :items="buildingItems" :prepend-inner-icon="mdiDomain" placeholder="Bâtiment" aria-label="Bâtiment" density="comfortable" hide-details variant="outlined" rounded="lg" clearable class="zk-res__sel" />
          <v-select v-model="f.floor" :items="floorItems" :prepend-inner-icon="mdiStairs" placeholder="Étage" aria-label="Étage" density="comfortable" hide-details variant="outlined" rounded="lg" clearable class="zk-res__sel zk-res__sel--sm" />
          <v-text-field v-model.number="f.minCapacity" type="number" min="1" :prepend-inner-icon="mdiAccountGroupOutline" placeholder="Places ≥" aria-label="Capacité minimale" density="comfortable" hide-details variant="outlined" rounded="lg" clearable class="zk-res__sel zk-res__sel--sm" />
          <v-btn-toggle v-model="view" mandatory density="comfortable" variant="outlined" divided rounded="lg" class="zk-res__view" color="primary">
            <v-btn value="grid" :icon="mdiViewGridOutline" aria-label="Vue en cartes" />
            <v-btn value="list" :icon="mdiFormatListBulleted" aria-label="Vue en liste" />
          </v-btn-toggle>
        </div>
        <div class="zk-res__chips" role="group" aria-label="Filtres rapides">
          <v-chip :variant="onlyFree ? 'flat' : 'outlined'" :color="onlyFree ? 'success' : undefined" size="small" data-test="chip-free" @click="onlyFree = !onlyFree"><span class="zk-dot is-free" />Libre maintenant</v-chip>
          <v-chip :variant="f.category === 'conference_room' ? 'flat' : 'outlined'" :color="f.category === 'conference_room' ? 'primary' : undefined" size="small" @click="f.category = f.category === 'conference_room' ? null : 'conference_room'"><v-icon :icon="mdiDoorOpen" start size="14" />Salles</v-chip>
          <v-chip :variant="f.category === 'other' ? 'flat' : 'outlined'" :color="f.category === 'other' ? 'primary' : undefined" size="small" @click="f.category = f.category === 'other' ? null : 'other'"><v-icon :icon="mdiToolboxOutline" start size="14" />Autres</v-chip>
          <span v-if="features.length" class="zk-res__sep" aria-hidden="true" />
          <v-chip v-for="x in features" :key="x.id" :variant="f.features.includes(x.id) ? 'flat' : 'outlined'" :color="f.features.includes(x.id) ? 'primary' : undefined" size="small" @click="toggleFeature(x.id)"><v-icon :icon="featureIcon(x)" start size="14" />{{ x.name }}</v-chip>
          <v-spacer />
          <span class="zk-res__count" aria-live="polite">{{ shown.length }} résultat{{ shown.length > 1 ? 's' : '' }}</span>
          <v-btn v-if="filtersActive" size="small" variant="text" :prepend-icon="mdiFilterRemoveOutline" @click="resetFilters">Réinitialiser</v-btn>
        </div>
      </div>

      <div v-if="loading" class="zk-res__grid" aria-busy="true"><v-skeleton-loader v-for="i in 6" :key="i" type="article" class="zk-room zk-room--sk" /></div>
      <div v-else-if="!shown.length" class="zk-res__empty" data-test="empty-resources">
        <svg class="zk-res__art" viewBox="0 0 200 140" aria-hidden="true">
          <ellipse cx="100" cy="128" rx="78" ry="8" fill="rgba(11,110,79,.12)" />
          <path d="M56 30h88l-6-16H62z" fill="#0B6E4F" />
          <rect x="62" y="30" width="76" height="98" rx="6" fill="#fff" stroke="#0B6E4F" stroke-width="2" />
          <g fill="#BFE8D6">
            <rect x="72" y="44" width="12" height="12" rx="2" /><rect x="94" y="44" width="12" height="12" rx="2" /><rect x="116" y="44" width="12" height="12" rx="2" />
            <rect x="72" y="66" width="12" height="12" rx="2" /><rect x="94" y="66" width="12" height="12" rx="2" /><rect x="116" y="66" width="12" height="12" rx="2" />
            <rect x="72" y="88" width="12" height="12" rx="2" /><rect x="116" y="88" width="12" height="12" rx="2" />
          </g>
          <rect x="91" y="104" width="18" height="24" rx="2" fill="#0B6E4F" opacity=".85" />
          <circle cx="150" cy="108" r="15" fill="#0B6E4F" />
          <path d="M150 101v14M143 108h14" stroke="#fff" stroke-width="3" stroke-linecap="round" />
        </svg>
        <h2 class="zk-res__empty-title">{{ filtersActive ? 'Aucun résultat' : 'Aucune ressource' }}</h2>
        <p class="zk-res__empty-text">{{ filtersActive ? 'Aucune ressource ne correspond à ces critères.' : buildings.length ? 'Ajoutez vos salles et équipements pour les rendre réservables.' : 'Créez un bâtiment, puis ajoutez vos salles.' }}</p>
        <v-btn v-if="filtersActive" variant="tonal" rounded="lg" :prepend-icon="mdiFilterRemoveOutline" @click="resetFilters">Réinitialiser les filtres</v-btn>
        <v-btn v-else-if="admin && buildings.length" color="primary" rounded="lg" :prepend-icon="mdiPlus" @click="openResource()">Ajouter une ressource</v-btn>
        <v-btn v-else-if="admin" color="primary" rounded="lg" :prepend-icon="mdiDomain" @click="tab = 'buildings'; openBuilding()">Créer un bâtiment</v-btn>
      </div>

      <template v-else>
        <section v-for="g in grouped" :key="g.building?.id ?? 'x'" class="zk-res__group">
          <h2 v-if="grouped.length > 1 || view === 'list'" class="zk-res__ghead">
            <span class="zk-res__gicon" aria-hidden="true"><v-icon :icon="mdiDomain" size="16" /></span><span class="zk-res__gname">{{ buildingLabel(g.building) }}</span>
            <span v-if="buildingPlace(g.building)" class="zk-res__gplace"><v-icon :icon="mdiMapMarkerOutline" size="14" /> {{ buildingPlace(g.building) }}</span>
            <span class="zk-res__gcount">{{ g.items.length }}</span>
          </h2>

          <div v-if="view === 'grid'" class="zk-res__grid">
            <article v-for="r in g.items" :key="r.id" class="zk-room" data-test="resource-row">
              <header class="zk-room__head">
                <div class="zk-room__icon" :class="{ 'is-other': r.category === 'other' }" aria-hidden="true"><v-icon :icon="roomIcon[r.category]" /></div>
                <div class="min-w-0 flex-1-1">
                  <h3 class="zk-room__name" :title="r.autoName">{{ r.name }}</h3>
                  <p class="zk-room__where"><v-icon :icon="mdiMapMarkerOutline" size="14" /> {{ r.buildingCode }} · {{ floorLabel(r.floorName) }}<template v-if="r.floorSection"> · {{ r.floorSection }}</template></p>
                </div>
                <span class="zk-room__status" :class="busyNow.has(r.id) ? 'is-busy' : 'is-free'" :title="busyNow.has(r.id) ? 'Réservée en ce moment' : 'Aucune réservation en ce moment'"><span class="zk-dot" :class="busyNow.has(r.id) ? 'is-busy' : 'is-free'" />{{ busyNow.has(r.id) ? 'Occupée' : 'Libre' }}</span>
              </header>
              <p v-if="r.userDescription" class="zk-room__desc">{{ r.userDescription }}</p>
              <div class="zk-room__facts">
                <span class="zk-room__cap"><v-icon :icon="mdiAccountGroupOutline" size="16" /><strong class="zk-tabular">{{ r.capacity }}</strong> place{{ r.capacity > 1 ? 's' : '' }}</span>
                <span class="zk-room__pol" :class="{ 'is-warn': r.autoAccept === 'manual' }"><v-icon :icon="policyIcon[r.autoAccept]" size="15" />{{ policyShort[r.autoAccept] }}</span>
                <span v-if="r.category === 'other'" class="zk-room__pol">{{ r.resourceType || 'Autre' }}</span>
              </div>
              <ul v-if="r.features.length" class="zk-room__feats" aria-label="Équipements">
                <li v-for="x in r.features.slice(0, MAX_FEATURES)" :key="x.id"><v-icon :icon="featureIcon(x)" size="14" />{{ x.name }}</li>
                <li v-if="r.features.length > MAX_FEATURES" class="is-more" :title="r.features.slice(MAX_FEATURES).map(x => x.name).join(', ')">+{{ r.features.length - MAX_FEATURES }}</li>
              </ul>
              <p v-if="r.managers.length" class="zk-room__managers"><v-icon :icon="mdiAccountCheckOutline" size="14" /> {{ r.managers.map(m => m.displayName).join(', ') }}</p>
              <footer class="zk-room__foot">
                <v-btn size="small" variant="tonal" color="primary" rounded="lg" :prepend-icon="mdiCalendarMonthOutline" :aria-label="`Planning de ${r.name}`" @click="openPlanning(r)">Planning</v-btn>
                <v-menu v-if="admin" location="bottom end">
                  <template #activator="{ props: mp }"><v-btn v-bind="mp" :icon="mdiDotsVertical" size="small" variant="text" :aria-label="`Actions pour ${r.name}`" data-test="resource-menu" /></template>
                  <v-list density="compact" min-width="210">
                    <v-list-item :prepend-icon="mdiCogOutline" title="Règles de réservation" data-test="resource-settings" @click="openSettings(r)" />
                    <v-list-item :prepend-icon="mdiPencilOutline" title="Modifier" @click="openResource(r)" />
                    <v-list-item :prepend-icon="mdiTrashCanOutline" title="Supprimer" base-color="error" @click="del = { kind: 'resources', id: r.id, label: r.name, warn: 'Définitif : la ressource disparaît du catalogue. Ses réservations à venir sont refusées.' }" />
                  </v-list>
                </v-menu>
              </footer>
            </article>
          </div>

          <v-table v-else class="zk-res__table zk-res__list" density="comfortable">
            <thead><tr><th>Nom</th><th>Emplacement</th><th class="text-right">Places</th><th>Équipements</th><th>Réservation</th><th>État</th><th class="text-right"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              <tr v-for="r in g.items" :key="r.id" data-test="resource-row">
                <td><div class="font-weight-medium">{{ r.name }}</div><div v-if="r.userDescription" class="zk-res__cell-sub">{{ r.userDescription }}</div></td>
                <td class="text-no-wrap">{{ floorLabel(r.floorName) }}<template v-if="r.floorSection"> · {{ r.floorSection }}</template></td>
                <td class="text-right zk-tabular">{{ r.capacity }}</td>
                <td><span v-for="x in r.features" :key="x.id" class="zk-res__lf" :title="x.name"><v-icon :icon="featureIcon(x)" size="16" /></span><span v-if="!r.features.length" class="zk-res__cell-sub">—</span></td>
                <td class="text-no-wrap"><span class="zk-room__pol" :class="{ 'is-warn': r.autoAccept === 'manual' }"><v-icon :icon="policyIcon[r.autoAccept]" size="15" />{{ policyShort[r.autoAccept] }}</span></td>
                <td class="text-no-wrap"><span class="zk-room__status" :class="busyNow.has(r.id) ? 'is-busy' : 'is-free'"><span class="zk-dot" :class="busyNow.has(r.id) ? 'is-busy' : 'is-free'" />{{ busyNow.has(r.id) ? 'Occupée' : 'Libre' }}</span></td>
                <td class="text-right text-no-wrap">
                  <v-btn size="small" variant="text" color="primary" :icon="mdiCalendarMonthOutline" :aria-label="`Planning de ${r.name}`" @click="openPlanning(r)" />
                  <v-menu v-if="admin" location="bottom end">
                    <template #activator="{ props: mp }"><v-btn v-bind="mp" :icon="mdiDotsVertical" size="small" variant="text" :aria-label="`Actions pour ${r.name}`" /></template>
                    <v-list density="compact" min-width="210">
                      <v-list-item :prepend-icon="mdiCogOutline" title="Règles de réservation" @click="openSettings(r)" />
                      <v-list-item :prepend-icon="mdiPencilOutline" title="Modifier" @click="openResource(r)" />
                      <v-list-item :prepend-icon="mdiTrashCanOutline" title="Supprimer" base-color="error" @click="del = { kind: 'resources', id: r.id, label: r.name, warn: 'Définitif : la ressource disparaît du catalogue. Ses réservations à venir sont refusées.' }" />
                    </v-list>
                  </v-menu>
                </td>
              </tr>
            </tbody>
          </v-table>
        </section>
      </template>
    </section>
    <!-- Bâtiments -->
    <section v-show="tab === 'buildings'">
      <div class="zk-sect">
        <div class="zk-sect__txt"><h2 class="zk-sect__title">Bâtiments</h2><p class="zk-sect__sub">Un bâtiment regroupe des étages et des salles.</p></div>
        <div v-if="admin" class="zk-sect__acts">
          <v-btn color="primary" rounded="lg" :prepend-icon="mdiPlus" data-test="add-building" @click="openBuilding()">Ajouter un bâtiment</v-btn>
          <v-btn variant="tonal" rounded="lg" :prepend-icon="mdiUpload" @click="pickFile('buildings')">Importer un CSV</v-btn>
          <v-btn variant="tonal" rounded="lg" :prepend-icon="mdiDownload" :href="exportUrl('buildings')" download>Exporter</v-btn>
        </div>
      </div>
      <div v-if="!loading && !buildings.length" class="zk-res__empty zk-res__empty--sm">
        <div class="zk-res__eicon"><v-icon :icon="mdiDomain" size="30" /></div>
        <h3 class="zk-res__empty-title">Aucun bâtiment</h3>
        <p class="zk-res__empty-text">Un bâtiment regroupe des étages et des salles.</p>
        <v-btn v-if="admin" color="primary" rounded="lg" :prepend-icon="mdiPlus" @click="openBuilding()">Ajouter un bâtiment</v-btn>
      </div>
      <div v-else-if="buildings.length" class="zk-res__grid">
        <article v-for="b in buildings" :key="b.id" class="zk-item" data-test="building-row">
          <header class="zk-item__head">
            <div class="zk-item__icon" aria-hidden="true"><v-icon :icon="mdiDomain" /></div>
            <div class="min-w-0 flex-1-1">
              <p class="zk-item__eyebrow">{{ b.code }}</p>
              <h3 class="zk-item__name">{{ b.name || b.code }}</h3>
            </div>
          </header>
          <p class="zk-item__addr"><v-icon :icon="mdiMapMarkerOutline" size="16" /><span>{{ [...b.addressLines, b.postalCode, b.locality, b.country].filter(Boolean).join(', ') || 'Adresse non renseignée' }}</span></p>
          <ul v-if="b.floors.length" class="zk-item__tags" aria-label="Étages">
            <li v-for="fl in b.floors" :key="fl"><v-icon :icon="mdiStairs" size="13" />{{ fl }}</li>
          </ul>
          <p v-else class="zk-item__addr"><v-icon :icon="mdiStairs" size="16" /><span>Aucun étage défini</span></p>
          <footer class="zk-item__foot">
            <span class="zk-item__count"><v-icon :icon="mdiDoorOpen" size="16" /><strong class="zk-tabular">{{ b.resources }}</strong> ressource{{ b.resources > 1 ? 's' : '' }}</span>
            <span v-if="admin" class="zk-item__acts">
              <v-btn :icon="mdiPencilOutline" size="small" variant="text" :aria-label="`Modifier ${b.code}`" @click="openBuilding(b)" />
              <v-btn :icon="mdiTrashCanOutline" size="small" variant="text" color="error" :aria-label="`Supprimer ${b.code}`" @click="del = { kind: 'buildings', id: b.id, label: b.code, warn: b.resources ? `Impossible tant que ${b.resources} ressource(s) s'y trouvent.` : 'Définitif.' }" />
            </span>
          </footer>
        </article>
      </div>
    </section>

    <!-- Équipements -->
    <section v-show="tab === 'features'">
      <div class="zk-sect">
        <div class="zk-sect__txt"><h2 class="zk-sect__title">Équipements</h2><p class="zk-sect__sub">Ce qui équipe vos salles : écran, visioconférence, accessibilité…</p></div>
        <div v-if="admin" class="zk-sect__acts">
          <span class="zk-sect__quota zk-tabular" :title="`Limite : ${RESOURCE_LIMITS.features} équipements`">{{ features.length }} / {{ RESOURCE_LIMITS.features }}</span>
          <v-btn color="primary" rounded="lg" :prepend-icon="mdiPlus" data-test="add-feature" @click="openFeature()">Ajouter un équipement</v-btn>
        </div>
      </div>
      <div v-if="!loading && !features.length" class="zk-res__empty zk-res__empty--sm">
        <div class="zk-res__eicon"><v-icon :icon="mdiToolboxOutline" size="30" /></div>
        <h3 class="zk-res__empty-title">Aucun équipement</h3>
        <p class="zk-res__empty-text">Tableau blanc, écran, visioconférence, accessibilité…</p>
        <v-btn v-if="admin" color="primary" rounded="lg" :prepend-icon="mdiPlus" @click="openFeature()">Ajouter un équipement</v-btn>
      </div>
      <div v-else-if="features.length" class="zk-res__grid">
        <article v-for="x in features" :key="x.id" class="zk-item zk-item--compact" data-test="feature-row">
          <header class="zk-item__head">
            <div class="zk-item__icon" aria-hidden="true"><v-icon :icon="featureIcon(x)" /></div>
            <div class="min-w-0 flex-1-1">
              <h3 class="zk-item__name">{{ x.name }}</h3>
              <p class="zk-item__eyebrow zk-item__eyebrow--plain">{{ FEATURE_KIND_LABEL[x.kind] }}</p>
            </div>
          </header>
          <footer class="zk-item__foot">
            <span class="zk-item__count"><v-icon :icon="mdiDoorOpen" size="16" /><strong class="zk-tabular">{{ x.resources }}</strong> ressource{{ x.resources > 1 ? 's' : '' }} équipée{{ x.resources > 1 ? 's' : '' }}</span>
            <span v-if="admin" class="zk-item__acts">
              <v-btn :icon="mdiPencilOutline" size="small" variant="text" :aria-label="`Modifier ${x.name}`" @click="openFeature(x)" />
              <v-btn :icon="mdiTrashCanOutline" size="small" variant="text" color="error" :aria-label="`Supprimer ${x.name}`" @click="del = { kind: 'features', id: x.id, label: x.name, warn: x.resources ? `Il sera retiré de ${x.resources} ressource(s).` : 'Définitif.' }" />
            </span>
          </footer>
        </article>
      </div>
    </section>

    <!-- Statistiques d'usage -->
    <section v-if="admin" v-show="tab === 'insights'">
      <div class="zk-sect">
        <div class="zk-sect__txt"><h2 class="zk-sect__title">Statistiques d'usage</h2><p class="zk-sect__sub">Réservations acceptées des réunions non annulées de la période, passées ou à venir.</p></div>
        <div class="zk-sect__acts">
          <v-text-field v-model="range.from" type="date" label="Du" density="compact" hide-details variant="outlined" rounded="lg" class="zk-sect__date" />
          <v-text-field v-model="range.to" type="date" label="Au (inclus)" density="compact" hide-details variant="outlined" rounded="lg" class="zk-sect__date" />
          <v-btn variant="tonal" rounded="lg" :prepend-icon="mdiDownload" :href="insightsCsvUrl" download data-test="insights-csv">Exporter en CSV</v-btn>
        </div>
      </div>
      <v-progress-linear v-if="insLoading" indeterminate rounded class="mb-3" />
      <div v-else-if="!insights.length" class="zk-res__empty zk-res__empty--sm">
        <div class="zk-res__eicon"><v-icon :icon="mdiChartBoxOutline" size="30" /></div>
        <h3 class="zk-res__empty-title">Aucune donnée</h3>
        <p class="zk-res__empty-text">Ajoutez des ressources puis réservez-les depuis une réunion.</p>
      </div>
      <template v-else>
        <ul class="zk-res__kpis" aria-label="Synthèse de la période">
          <li class="zk-res__kpi"><span class="zk-res__ficon" aria-hidden="true"><v-icon :icon="mdiCalendarMonthOutline" size="22" /></span><div class="zk-res__ftxt"><strong class="zk-tabular">{{ insTotals.bookings }}</strong><span>réservation{{ insTotals.bookings > 1 ? 's' : '' }}</span></div></li>
          <li class="zk-res__kpi"><span class="zk-res__ficon" aria-hidden="true"><v-icon :icon="mdiClockOutline" size="22" /></span><div class="zk-res__ftxt"><strong class="zk-tabular">{{ insTotals.hours }} h</strong><span>réservées</span></div></li>
          <li class="zk-res__kpi"><span class="zk-res__ficon" aria-hidden="true"><v-icon :icon="mdiChartBoxOutline" size="22" /></span><div class="zk-res__ftxt"><strong class="zk-tabular">{{ insTotals.avgUse }} %</strong><span>d'utilisation moyenne</span></div></li>
          <li class="zk-res__kpi"><span class="zk-res__ficon zk-res__ficon--warn" aria-hidden="true"><v-icon :icon="mdiCloseCircleOutline" size="22" /></span><div class="zk-res__ftxt"><strong class="zk-tabular">{{ insTotals.lost }}</strong><span>annulée{{ insTotals.lost > 1 ? 's' : '' }} ou refusée{{ insTotals.lost > 1 ? 's' : '' }}</span></div></li>
        </ul>
        <v-table density="comfortable" class="zk-res__table">
          <thead><tr><th>Ressource</th><th class="text-right">Réservations</th><th class="text-right">Heures</th><th>Utilisation</th><th class="text-right">Occupation</th><th class="text-right">Annulées</th><th class="text-right">Refusées</th><th class="text-right">Libérées</th></tr></thead>
          <tbody>
            <tr v-for="i in insights" :key="i.resourceId" data-test="insight-row">
              <td><div class="font-weight-medium">{{ i.name }}</div><div class="zk-res__cell-sub">{{ i.building }} · {{ floorLabel(i.floor) }}</div></td>
              <td class="text-right zk-tabular">{{ i.bookings }}</td><td class="text-right zk-tabular">{{ i.hoursBooked }}</td>
              <td class="zk-res__usecell"><span class="zk-use" :class="useTone(i.utilizationPct)" role="img" :aria-label="`${i.utilizationPct} % d'utilisation`"><span :style="{ width: `${Math.min(100, i.utilizationPct)}%` }" /></span><span class="zk-tabular">{{ i.utilizationPct }} %</span></td>
              <td class="text-right zk-tabular">{{ i.avgOccupancyPct === null ? '—' : `${i.avgOccupancyPct} %` }}</td>
              <td class="text-right zk-tabular">{{ i.cancelled }}</td><td class="text-right zk-tabular">{{ i.declined }}</td><td class="text-right zk-tabular">{{ i.released }}</td>
            </tr>
          </tbody>
        </v-table>
      </template>
      <p class="zk-res__note"><v-icon :icon="mdiInformationOutline" size="16" />Taux d'utilisation : heures réservées sur les heures ouvrées (lundi–vendredi, 8 h par jour).</p>
    </section>

    <!-- Demandes de réservation -->
    <section v-show="tab === 'requests'">
      <div class="zk-sect">
        <div class="zk-sect__txt"><h2 class="zk-sect__title">Demandes de réservation</h2><p class="zk-sect__sub">Les ressources « sur approbation » attendent votre décision.</p></div>
      </div>
      <div v-if="!pending.length" class="zk-res__empty zk-res__empty--sm">
        <div class="zk-res__eicon"><v-icon :icon="mdiInboxArrowDownOutline" size="30" /></div>
        <h3 class="zk-res__empty-title">Aucune demande en attente</h3>
        <p class="zk-res__empty-text">Les réservations des ressources « sur approbation » arrivent ici.</p>
      </div>
      <div v-else class="zk-res__reqs">
        <article v-for="p in pending" :key="p.id" class="zk-req" :class="{ 'has-conflict': p.conflict }" data-test="pending-row">
          <div class="zk-req__icon" aria-hidden="true"><v-icon :icon="mdiDoorOpen" /></div>
          <div class="zk-req__body">
            <h3 class="zk-req__name">{{ p.name }}</h3>
            <p class="zk-req__title">{{ p.title ?? 'Réunion' }}<v-chip v-if="p.seriesId" size="x-small" variant="tonal" class="ml-2" :prepend-icon="mdiRepeat">Série</v-chip></p>
            <p class="zk-req__meta">
              <span><v-icon :icon="mdiCalendarClock" size="15" />{{ fmtWhen(p.scheduledAt, p.durationMin) }}</span>
              <span><v-icon :icon="mdiAccountOutline" size="15" />{{ p.organizer }}</span>
              <v-chip v-if="p.conflict" size="x-small" color="error" variant="tonal">Déjà réservée</v-chip>
            </p>
          </div>
          <div class="zk-req__acts">
            <v-btn size="small" variant="flat" color="success" rounded="lg" :prepend-icon="mdiCheck" :disabled="p.conflict" :loading="decisionBusy === p.id" data-test="accept" @click="decide(p, 'accept')">Accepter</v-btn>
            <v-btn v-if="p.seriesId" size="small" variant="tonal" rounded="lg" :loading="decisionBusy === p.id" @click="decide(p, 'accept', 'series')">Toute la série</v-btn>
            <v-btn size="small" variant="outlined" color="error" rounded="lg" :prepend-icon="mdiClose" :loading="decisionBusy === p.id" data-test="decline" @click="decide(p, 'decline')">Refuser</v-btn>
          </div>
        </article>
      </div>
    </section>

    <!-- Règles de réservation -->
    <v-dialog :model-value="!!sDlg" max-width="560" scrollable @update:model-value="sDlg = null">
      <v-card v-if="sDlg" class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon" aria-hidden="true"><v-icon :icon="mdiCogOutline" size="22" /></span><span>Réservation : {{ sDlg.name }}</span></v-card-title>
        <v-card-text>
          <v-alert v-if="sError" type="error" variant="tonal" class="mb-3">{{ sError }}</v-alert>
          <p class="text-subtitle-2 mb-1">Acceptation des réservations</p>
          <v-radio-group v-model="sForm.autoAccept" hide-details class="mb-3">
            <v-radio v-for="(label, v) in AUTO_ACCEPT_LABEL" :key="v" :value="v" :label="label" />
          </v-radio-group>
          <p class="text-caption text-medium-emphasis mb-3">Pour une série, les dates libres sont acceptées et les dates en conflit refusées, tant qu'elles sont au plus 8 et au plus la moitié ; au-delà, toute la série est refusée.</p>
          <v-select v-model="sForm.managerIds" :items="members.map(m => ({ value: m.id, title: m.displayName }))" label="Gestionnaires" multiple chips closable-chips hint="Ils décident des demandes et reçoivent les avis. Sans gestionnaire, les administrateurs décident." persistent-hint class="mb-3" />
          <p class="text-subtitle-2 mb-1">Ce que voient les membres</p>
          <v-radio-group v-model="sForm.shareLevel" hide-details class="mb-3">
            <v-radio v-for="(label, v) in SHARE_LEVEL_LABEL" :key="v" :value="v" :label="label" />
          </v-radio-group>
          <p class="text-subtitle-2 mb-1">Avis aux gestionnaires par e-mail</p>
          <v-switch v-model="sForm.notifyScheduled" label="Réservation créée" density="compact" hide-details color="primary" />
          <v-switch v-model="sForm.notifyChanged" label="Réservation modifiée" density="compact" hide-details color="primary" />
          <v-switch v-model="sForm.notifyCancelled" label="Réservation annulée" density="compact" hide-details color="primary" />
          <v-switch v-model="sForm.notifyDaily" label="Planning du jour (une fois par jour)" density="compact" hide-details color="primary" />
          <p class="text-subtitle-2 mt-3 mb-1">Libération automatique</p>
          <v-switch v-model="sForm.exemptRelease" label="Ne jamais libérer cette ressource automatiquement" density="compact" hide-details color="primary" />
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="sDlg = null">Annuler</v-btn><v-btn rounded="lg" color="primary" variant="flat" :loading="sBusy" data-test="save-settings" @click="saveSettings">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Planning -->
    <v-dialog :model-value="!!pDlg" max-width="520" scrollable @update:model-value="pDlg = null">
      <v-card v-if="pDlg" class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon" aria-hidden="true"><v-icon :icon="mdiCalendarMonthOutline" size="22" /></span><span>Planning : {{ pDlg.name }}</span></v-card-title>
        <v-card-subtitle>14 prochains jours</v-card-subtitle>
        <v-card-text>
          <v-progress-linear v-if="pLoading" indeterminate />
          <p v-else-if="!pRows.length" class="text-medium-emphasis">Aucune réservation : la ressource est libre.</p>
          <ul v-else class="zk-res__plan" data-test="planning">
            <li v-for="b in pRows" :key="b.id">
              <strong>{{ fmtRange(b.start, b.end) }}</strong>
              <v-chip v-if="b.status === 'pending'" size="x-small" color="warning" variant="tonal" class="ml-2">En attente</v-chip>
              <div class="text-caption text-medium-emphasis">{{ b.title ? `${b.title} · ${b.organizer}` : 'Occupée' }}</div>
            </li>
          </ul>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="pDlg = null">Fermer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialogue ressource -->
    <v-dialog v-model="rDlg" max-width="640" scrollable>
      <v-card class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon" aria-hidden="true"><v-icon :icon="mdiDoorOpen" size="22" /></span><span>{{ rId ? 'Modifier la ressource' : 'Nouvelle ressource' }}</span></v-card-title>
        <v-card-text>
          <v-defaults-provider :defaults="formDefaults">
            <v-alert v-if="rError" type="error" variant="tonal" class="mb-4" :icon="mdiAlertCircleOutline">{{ rError }}</v-alert>
            <div class="zk-form">
              <p class="zk-form__sec">Identité</p>
              <v-text-field v-model="rForm.name" :prepend-inner-icon="mdiRename" label="Nom" counter="45" maxlength="100" hint="45 caractères conseillés" />
              <div class="zk-form__row">
                <v-select v-model="rForm.category" :prepend-inner-icon="mdiShapeOutline" :items="catItems" label="Catégorie" />
                <v-text-field v-if="rForm.category === 'other'" v-model="rForm.resourceType" :prepend-inner-icon="mdiTagOutline" label="Type (ex. Vélo, Projecteur)" maxlength="60" hint="Placé en préfixe du nom généré" persistent-hint />
                <v-text-field v-else v-model.number="rForm.capacity" :prepend-inner-icon="mdiAccountGroupOutline" type="number" min="1" label="Capacité (places)" />
              </div>
              <v-text-field v-if="rForm.category === 'other'" v-model.number="rForm.capacity" :prepend-inner-icon="mdiAccountGroupOutline" type="number" min="1" label="Capacité (places)" />

              <p class="zk-form__sec">Emplacement</p>
              <v-select v-model="rForm.buildingId" :prepend-inner-icon="mdiDomain" :items="buildingItems" label="Bâtiment" />
              <div class="zk-form__row">
                <v-select v-model="rForm.floorName" :prepend-inner-icon="mdiStairs" :items="rFloors" label="Étage" />
                <v-text-field v-model="rForm.floorSection" :prepend-inner-icon="mdiMapMarkerOutline" label="Zone d'étage (facultatif)" maxlength="40" />
              </div>

              <p class="zk-form__sec">Équipements et description</p>
              <v-select v-model="rForm.featureIds" :prepend-inner-icon="mdiPuzzleOutline" :items="featureItems" label="Équipements" multiple chips closable-chips />
              <v-textarea v-model="rForm.userDescription" :prepend-inner-icon="mdiTextBoxOutline" label="Description visible à la réservation" rows="2" auto-grow maxlength="500" counter="500" />
              <v-textarea v-model="rForm.description" :prepend-inner-icon="mdiLockOutline" label="Description (administrateurs uniquement)" rows="2" auto-grow maxlength="1000" counter="1000" />
            </div>
          </v-defaults-provider>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="rDlg = false">Annuler</v-btn><v-btn rounded="lg" color="primary" variant="flat" :loading="rBusy" data-test="save-resource" @click="saveResource">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialogue bâtiment -->
    <v-dialog v-model="bDlg" max-width="680" scrollable>
      <v-card class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon" aria-hidden="true"><v-icon :icon="mdiDomain" size="22" /></span><span>{{ bId ? 'Modifier le bâtiment' : 'Nouveau bâtiment' }}</span></v-card-title>
        <v-card-text>
          <v-defaults-provider :defaults="formDefaults">
            <v-alert v-if="bError" type="error" variant="tonal" class="mb-4" :icon="mdiAlertCircleOutline">{{ bError }}</v-alert>
            <div class="zk-form">
              <p class="zk-form__sec">Identité</p>
              <div class="zk-form__row">
                <v-text-field v-model="bForm.code" :prepend-inner-icon="mdiPound" label="Identifiant" maxlength="64" hint="Unique, lettres/chiffres" persistent-hint />
                <v-text-field v-model="bForm.name" :prepend-inner-icon="mdiDomain" label="Nom" maxlength="100" />
              </div>

              <p class="zk-form__sec">Adresse</p>
              <v-text-field v-for="(_, i) in bForm.addressLines" :prepend-inner-icon="mdiMapMarkerOutline" :key="i" v-model="bForm.addressLines[i]" :label="`Adresse, ligne ${i + 1}`" maxlength="80" counter="80" />
              <div v-if="bForm.addressLines.length < RESOURCE_LIMITS.addressLines" class="zk-form__more">
                <v-btn size="small" variant="tonal" rounded="lg" :prepend-icon="mdiPlus" @click="bForm.addressLines.push('')">Ajouter une ligne</v-btn>
              </div>
              <div class="zk-form__row">
                <v-text-field v-model="bForm.sublocality" :prepend-inner-icon="mdiMapMarkerOutline" label="Quartier" />
                <v-text-field v-model="bForm.locality" :prepend-inner-icon="mdiCityVariantOutline" label="Ville" />
              </div>
              <div class="zk-form__row zk-form__row--3">
                <v-text-field v-model="bForm.adminArea" :prepend-inner-icon="mdiMapOutline" label="Région / état" />
                <v-text-field v-model="bForm.postalCode" :prepend-inner-icon="mdiMailboxOutline" label="Code postal" />
                <v-text-field v-model="bForm.country" :prepend-inner-icon="mdiEarth" label="Pays" />
              </div>

              <p class="zk-form__sec">Étages et position</p>
              <v-text-field v-model="bForm.floorsText" :prepend-inner-icon="mdiStairs" label="Étages (séparés par des virgules)" hint="Ex. : RDC, 1, 2, 3" persistent-hint />
              <div class="zk-form__row">
                <v-text-field v-model="bForm.latitude" :prepend-inner-icon="mdiCrosshairsGps" label="Latitude" />
                <v-text-field v-model="bForm.longitude" :prepend-inner-icon="mdiCompassOutline" label="Longitude" />
              </div>
              <v-textarea v-model="bForm.description" :prepend-inner-icon="mdiLockOutline" label="Description (administrateurs uniquement)" rows="2" auto-grow maxlength="1000" counter="1000" />
            </div>
          </v-defaults-provider>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="bDlg = false">Annuler</v-btn><v-btn rounded="lg" color="primary" variant="flat" :loading="bBusy" data-test="save-building" @click="saveBuilding">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialogue équipement -->
    <v-dialog v-model="fDlg" max-width="440">
      <v-card class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon" aria-hidden="true"><v-icon :icon="mdiToolboxOutline" size="22" /></span><span>{{ fId ? "Modifier l'équipement" : 'Nouvel équipement' }}</span></v-card-title>
        <v-card-text>
          <v-defaults-provider :defaults="formDefaults">
            <v-alert v-if="fError" type="error" variant="tonal" class="mb-4" :icon="mdiAlertCircleOutline">{{ fError }}</v-alert>
            <div class="zk-form">
              <v-text-field v-model="fForm.name" :prepend-inner-icon="mdiRename" label="Nom" maxlength="60" hint="Sans virgule" persistent-hint />
              <v-select v-model="fForm.kind" :prepend-inner-icon="mdiShapeOutline" :items="kindItems" label="Type" hint="Visioconférence et téléphonie figurent dans le nom généré" persistent-hint />
            </div>
          </v-defaults-provider>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="fDlg = false">Annuler</v-btn><v-btn rounded="lg" color="primary" variant="flat" :loading="fBusy" data-test="save-feature" @click="saveFeature">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Confirmation de suppression -->
    <v-dialog :model-value="!!del" max-width="420" @update:model-value="del = null">
      <v-card v-if="del" class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon zk-dlg__icon--err" aria-hidden="true"><v-icon :icon="mdiTrashCanOutline" size="22" /></span><span>Supprimer « {{ del.label }} » ?</span></v-card-title>
        <v-card-text>{{ del.warn }}</v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="del = null">Annuler</v-btn><v-btn rounded="lg" color="error" variant="flat" :loading="delBusy" data-test="confirm-delete" @click="confirmDelete">Supprimer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Import CSV -->
    <v-dialog :model-value="!!imp" max-width="640" @update:model-value="imp = null">
      <v-card v-if="imp" class="zk-dlg">
        <v-card-title class="zk-dlg__title"><span class="zk-dlg__icon" aria-hidden="true"><v-icon :icon="mdiUpload" size="22" /></span><span>Importer {{ imp.kind === 'resources' ? 'des ressources' : 'des bâtiments' }}</span></v-card-title>
        <v-card-text>
          <p class="mb-2">Fichier : <strong>{{ imp.name }}</strong>. L'import est « tout ou rien » : à la moindre erreur, rien n'est enregistré.</p>
          <p class="text-caption text-medium-emphasis mb-3">Identifiant vide : création. Identifiant connu : mise à jour. Ne modifiez jamais un identifiant existant.</p>
          <v-alert v-if="impOk" type="success" variant="tonal" data-test="import-ok">{{ impOk }}</v-alert>
          <v-alert v-if="impIssues.length" type="error" variant="tonal" data-test="import-errors">
            <div class="font-weight-medium mb-1">Rien n'a été enregistré. {{ impTotal }} erreur(s){{ impTotal > impIssues.length ? ` (les ${impIssues.length} premières)` : '' }} :</div>
            <ul class="pl-4"><li v-for="(i, k) in impIssues" :key="k">ligne {{ i.line }}{{ i.field ? ` · ${i.field}` : '' }} — {{ i.message }}</li></ul>
          </v-alert>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn rounded="lg" @click="imp = null">{{ impOk ? 'Fermer' : 'Annuler' }}</v-btn><v-btn rounded="lg" v-if="!impOk" color="primary" variant="flat" :loading="impBusy" data-test="run-import" @click="runImport">Importer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="toast.show" :color="toast.color" timeout="5000">{{ toast.text }}</v-snackbar>
  </div>
</template>

<style scoped lang="scss">
$line: rgba(var(--v-border-color), var(--v-border-opacity));
$muted: rgba(var(--v-theme-on-surface), .62);
$halo: radial-gradient(circle at 100% 0, rgba(var(--v-theme-primary), .1), transparent 55%);

.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.zk-dot {
  width: 8px; height: 8px; flex: none; border-radius: 50%; display: inline-block; margin-right: 6px; vertical-align: 1px;
  &.is-free { background: rgb(var(--v-theme-success)); box-shadow: 0 0 0 3px rgba(var(--v-theme-success), .18); }
  &.is-busy { background: rgb(var(--v-theme-error)); box-shadow: 0 0 0 3px rgba(var(--v-theme-error), .16); }
}

.zk-res {
  max-width: 1240px; margin: 0 auto; padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;

  /* ---------- carte héro + faits ---------- */
  &__hero {
    margin-bottom: 20px; overflow: hidden; border-radius: var(--zk-radius-lg, var(--zk-radius));
    border: 1px solid $line; background: $halo, rgb(var(--v-theme-surface));
  }
  &__head { display: flex; align-items: center; justify-content: space-between; gap: 20px; flex-wrap: wrap; padding: clamp(18px, 3vw, 28px); }
  &__title { display: flex; align-items: center; gap: 16px; min-width: 0; }
  &__badge {
    width: 56px; height: 56px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .12);
  }
  &__h1 { font-family: var(--zk-font-display, inherit); font-size: clamp(1.45rem, 2.4vw, 1.85rem); font-weight: 700; line-height: 1.2; letter-spacing: -.01em; margin: 0; }
  &__lead { margin: 4px 0 0; font-size: .95rem; color: $muted; }
  &__cta { display: flex; gap: 8px; align-items: center; }

  &__facts, &__kpis { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 1px; background: $line; }
  &__facts { border-top: 1px solid $line; }
  &__kpis { margin-bottom: 16px; border: 1px solid $line; border-radius: var(--zk-radius-lg, var(--zk-radius)); overflow: hidden; }
  &__fact, &__kpi { display: flex; align-items: center; gap: 14px; padding: 16px 20px; background: rgb(var(--v-theme-surface)); min-width: 0; }
  &__factin {
    display: flex; align-items: center; gap: 14px; width: 100%; margin: -16px -20px; padding: 16px 20px; font: inherit; color: inherit; text-align: left; background: none; border: 0;
    &.is-active { cursor: pointer; transition: background-color .15s; &:hover { background: rgba(var(--v-theme-warning), .08); } &:focus-visible { outline: 2px solid rgb(var(--v-theme-warning)); outline-offset: -2px; } }
  }
  &__fact--pend { padding: 0; overflow: hidden; > .zk-res__factin { margin: 0; } }
  &__ficon {
    width: 44px; height: 44px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .1);
    &--warn { color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), .14); }
    &--sm { width: 38px; height: 38px; border-radius: var(--zk-radius); }
  }
  &__ftxt { display: flex; flex-direction: column; min-width: 0; line-height: 1.25;
    strong { font-size: 1.35rem; font-weight: 700; letter-spacing: -.01em; }
    span { font-size: .82rem; color: $muted; }
  }
  &__fgo { margin-left: auto; color: rgb(var(--v-theme-warning)); }

  /* ---------- onglets ---------- */
  &__tabs {
    width: fit-content; max-width: 100%; height: auto !important; margin-bottom: 22px; padding: 4px; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), .05);
    :deep(.v-tab) { min-height: 40px; padding: 0 16px; border-radius: var(--zk-radius); text-transform: none; letter-spacing: 0; font-weight: 500; color: $muted; transition: background-color .15s, color .15s; }
    :deep(.v-tab:hover) { color: rgb(var(--v-theme-on-surface)); }
    :deep(.v-tab--selected) { background: rgb(var(--v-theme-surface)); color: rgb(var(--v-theme-primary)); font-weight: 600; box-shadow: var(--zk-shadow-1); }
    :deep(.v-tab__overlay), :deep(.v-ripple__container) { display: none; }
  }

  /* ---------- automatisations ---------- */
  &__auto {
    display: flex; flex-wrap: wrap; align-items: center; gap: 10px 28px; padding: 14px 20px; margin-bottom: 16px; border-radius: var(--zk-radius-lg, var(--zk-radius)) !important;
    border: 1px solid $line; background: $halo, rgb(var(--v-theme-surface));
  }
  &__auto-head { display: flex; align-items: center; gap: 12px; }
  &__auto-title { font-size: .95rem; font-weight: 600; }
  &__auto-sub { font-size: .8rem; color: $muted; }
  &__auto-sw { flex: 1 1 100%; display: flex; flex-wrap: wrap; gap: 0 28px; padding-top: 8px; border-top: 1px dashed $line; :deep(.v-label) { font-size: .88rem; opacity: .85; } }

  /* ---------- barre de filtres ---------- */
  &__toolbar {
    position: sticky; top: 8px; z-index: 5; margin: 0 0 18px; padding: 12px; border-radius: var(--zk-radius-lg, var(--zk-radius));
    background: rgb(var(--v-theme-surface)); border: 1px solid $line; box-shadow: var(--zk-shadow-1);
  }
  &__row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  &__search { flex: 1 1 280px; min-width: 220px; }
  &__sel { flex: 0 1 190px; min-width: 150px; &--sm { flex-basis: 150px; min-width: 140px; } }
  &__view { flex: none; height: 48px; :deep(.v-btn) { height: 100% !important; } }
  &__chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 12px; padding: 12px 2px 0; border-top: 1px dashed $line; }
  &__sep { width: 1px; height: 18px; background: $line; margin: 0 4px; }
  &__count { font-size: .82rem; color: $muted; }

  /* ---------- groupes de bâtiment ---------- */
  &__group { margin-bottom: 30px; }
  &__ghead {
    display: flex; align-items: center; gap: 10px; margin: 0 0 14px; font-size: .78rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: rgb(var(--v-theme-primary));
    &::after { content: ''; order: 9; flex: 1; height: 1px; background: $line; }
  }
  &__gicon { width: 28px; height: 28px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius); background: rgba(var(--v-theme-primary), .12); }
  &__gplace { display: inline-flex; align-items: center; gap: 2px; font-weight: 500; font-size: .8rem; letter-spacing: 0; text-transform: none; color: $muted; }
  &__gcount { order: 10; min-width: 26px; padding: 1px 9px; text-align: center; border-radius: var(--zk-radius); font-size: .75rem; letter-spacing: 0; background: rgba(var(--v-theme-primary), .1); }

  &__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }

  /* ---------- états vides ---------- */
  &__empty { text-align: center; padding: 48px 24px; border-radius: var(--zk-radius-lg, var(--zk-radius)); border: 1px dashed rgba(var(--v-theme-primary), .35); background: $halo, rgba(var(--v-theme-primary), .03);
    &--sm { padding: 40px 24px; } }
  &__eicon { width: 64px; height: 64px; margin: 0 auto 14px; display: grid; place-items: center; border-radius: var(--zk-radius); color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .12); }
  &__art { display: block; width: 180px; max-width: 70%; height: auto; margin: 0 auto 8px; }
  &__empty-title { font-size: 1.15rem; font-weight: 600; margin: 0; }
  &__empty-text { max-width: 380px; margin: 6px auto 18px; color: $muted; }

  /* ---------- tableaux ---------- */
  &__table {
    border-radius: var(--zk-radius-lg, var(--zk-radius)); overflow: hidden; border: 1px solid $line; background: rgb(var(--v-theme-surface));
    :deep(th) { font-size: .72rem !important; text-transform: uppercase; letter-spacing: .05em; color: $muted !important; background: rgba(var(--v-theme-on-surface), .03); white-space: nowrap; }
    :deep(tbody tr) { transition: background-color .12s; }
    :deep(tbody tr:hover) { background: rgba(var(--v-theme-primary), .04); }
  }
  &__list :deep(table) { table-layout: fixed; width: 100%; }
  &__list :deep(td) { overflow: hidden; }
  &__list :deep(th:nth-child(2)) { width: 17%; }
  &__list :deep(th:nth-child(3)) { width: 80px; }
  &__list :deep(th:nth-child(4)) { width: 21%; }
  &__list :deep(th:nth-child(5)) { width: 160px; }
  &__list :deep(th:nth-child(6)) { width: 100px; }
  &__list :deep(th:nth-child(7)) { width: 104px; }
  &__table :deep(td:first-child) { min-width: 190px; }
  &__cell-sub { font-size: .8rem; color: $muted; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__lf { display: inline-grid; place-items: center; width: 26px; height: 26px; margin-right: 4px; border-radius: 8px; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .09); }
  &__usecell { white-space: nowrap; min-width: 170px; .zk-use { margin-right: 10px; } }
  &__note { display: flex; align-items: center; gap: 6px; margin: 14px 2px 0; font-size: .82rem; color: $muted; }
  &__plan { list-style: none; padding: 0; margin: 0; li { padding: 10px 0; border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08); &:last-child { border-bottom: 0; } } }

  /* ---------- demandes ---------- */
  &__reqs { display: grid; gap: 12px; }
}

/* en-tête de section des onglets */
.zk-sect {
  display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 20px; margin-bottom: 18px;
  &__title { margin: 0; font-size: 1.15rem; font-weight: 700; letter-spacing: -.005em; }
  &__sub { margin: 2px 0 0; font-size: .88rem; color: $muted; max-width: 560px; }
  &__acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  &__quota { padding: 4px 12px; border-radius: var(--zk-radius); font-size: .8rem; font-weight: 600; color: $muted; background: rgba(var(--v-theme-on-surface), .06); }
  &__date { width: 160px; flex: none; }
}

/* cartes bâtiment / équipement */
.zk-item {
  position: relative; display: flex; flex-direction: column; gap: 12px; padding: 18px; border-radius: var(--zk-radius-lg, var(--zk-radius)); overflow: hidden;
  background: $halo, rgb(var(--v-theme-surface)); border: 1px solid $line; transition: box-shadow .18s, border-color .18s, transform .18s;
  &:hover, &:focus-within { box-shadow: var(--zk-shadow-2); border-color: rgba(var(--v-theme-primary), .35); transform: translateY(-1px); }
  &--compact { gap: 12px; padding: 16px 18px; }
  &__head { display: flex; align-items: center; gap: 14px; min-width: 0; }
  &__icon { width: 48px; height: 48px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius); color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .12); }
  &--compact &__icon { width: 42px; height: 42px; border-radius: var(--zk-radius); }
  &__eyebrow { margin: 0; font-size: .72rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: rgb(var(--v-theme-primary));
    &--plain { letter-spacing: 0; text-transform: none; font-weight: 500; font-size: .8rem; color: $muted; } }
  &__name { margin: 0; font-size: 1.05rem; font-weight: 600; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__addr { display: flex; align-items: flex-start; gap: 6px; margin: 0; font-size: .86rem; line-height: 1.4; color: $muted; .v-icon { margin-top: 1px; } }
  &__tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none;
    li { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 8px; font-size: .78rem; font-weight: 500; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .08); } }
  &__foot { margin-top: auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 12px; border-top: 1px solid rgba(var(--v-border-color), .1); min-height: 53px; }
  &__count { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: .86rem; color: $muted; strong { font-size: 1rem; color: rgb(var(--v-theme-on-surface)); } }
  &__acts { flex: none; display: inline-flex; gap: 2px; }
}

/* demandes */
.zk-req {
  display: flex; flex-wrap: wrap; align-items: center; gap: 14px 18px; padding: 16px 20px; border-radius: var(--zk-radius-lg, var(--zk-radius));
  background: radial-gradient(circle at 100% 0, rgba(var(--v-theme-warning), .09), transparent 55%), rgb(var(--v-theme-surface)); border: 1px solid $line;
  &.has-conflict { border-color: rgba(var(--v-theme-error), .35); }
  &__icon { width: 48px; height: 48px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius); color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), .14); }
  &__body { flex: 1 1 260px; min-width: 0; }
  &__name { margin: 0; font-size: 1.02rem; font-weight: 600; }
  &__title { margin: 2px 0 6px; font-size: .9rem; color: rgba(var(--v-theme-on-surface), .8); }
  &__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; margin: 0; font-size: .84rem; color: $muted;
    span { display: inline-flex; align-items: center; gap: 5px; } }
  &__acts { display: flex; flex-wrap: wrap; gap: 8px; }
}

/* jauge d'utilisation */
.zk-use {
  display: inline-block; width: 96px; height: 8px; vertical-align: middle; border-radius: var(--zk-radius); overflow: hidden; background: rgba(var(--v-theme-on-surface), .08);
  > span { display: block; height: 100%; border-radius: inherit; background: rgb(var(--v-theme-primary)); transition: width .4s var(--zk-ease, ease); }
  &.is-low > span { background: rgba(var(--v-theme-primary), .45); }
  &.is-high > span { background: rgb(var(--v-theme-success)); }
}

/* formulaires des dialogues */
.zk-form {
  display: grid; gap: 16px; padding-top: 4px;
  &__sec {
    display: flex; align-items: center; gap: 10px; margin: 10px 0 -2px; font-size: .74rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: rgb(var(--v-theme-primary));
    &:first-child { margin-top: 0; }
    &::after { content: ''; flex: 1; height: 1px; background: $line; }
  }
  &__row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; &--3 { grid-template-columns: repeat(3, 1fr); } }
  &__more { margin-top: -6px; }
  :deep(.v-field) { --v-field-border-radius: 8px; border-radius: 8px; }
  :deep(.v-field__outline) { --v-field-border-radius: 8px; }
  :deep(.v-field__prepend-inner .v-icon) { opacity: .6; }
  :deep(.v-textarea .v-field__prepend-inner) { align-self: flex-start; padding-top: 14px; }
}
@media (max-width: 560px) { .zk-form__row, .zk-form__row--3 { grid-template-columns: 1fr; } }

/* dialogues */
.zk-dlg {
  border-radius: var(--zk-radius-lg, var(--zk-radius)) !important;
  :deep(.v-card-title) { display: flex; align-items: center; gap: 12px; padding: 20px 24px 12px; font-size: 1.1rem; font-weight: 700; white-space: normal; }
  :deep(.v-card-text) { padding: 12px 24px 20px; }
  :deep(.v-card-actions) { padding: 14px 24px 18px; gap: 6px; border-top: 1px solid $line; }
}
.zk-dlg__title { display: flex; align-items: center; gap: 12px; }
.zk-dlg__icon {
  width: 40px; height: 40px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius); color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .12);
  &--err { color: rgb(var(--v-theme-error)); background: rgba(var(--v-theme-error), .12); }
}

/* cartes de ressource */
.zk-room {
  position: relative; display: flex; flex-direction: column; gap: 12px; padding: 18px; border-radius: var(--zk-radius-lg, var(--zk-radius)); overflow: hidden;
  background: $halo, rgb(var(--v-theme-surface)); border: 1px solid $line;
  transition: box-shadow .18s, border-color .18s, transform .18s;
  &:hover, &:focus-within { box-shadow: var(--zk-shadow-2); border-color: rgba(var(--v-theme-primary), .35); transform: translateY(-1px); }
  &--sk { padding: 0; overflow: hidden; }
  &__head { display: flex; align-items: flex-start; gap: 14px; min-width: 0; }
  &__icon {
    width: 48px; height: 48px; flex: none; display: grid; place-items: center; border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .12);
    &.is-other { color: rgb(var(--v-theme-secondary)); background: rgba(var(--v-theme-secondary), .14); }
  }
  &__name { margin: 0; font-size: 1.05rem; font-weight: 600; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__where { display: flex; align-items: center; gap: 3px; margin: 2px 0 0; font-size: .82rem; color: $muted; }
  &__managers { display: flex; align-items: center; gap: 4px; margin: 0; font-size: .8rem; color: $muted; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__status {
    flex: none; display: inline-flex; align-items: center; padding: 3px 10px 3px 8px; border-radius: var(--zk-radius); font-size: .76rem; font-weight: 600;
    &.is-free { color: rgb(var(--v-theme-success)); background: rgba(var(--v-theme-success), .1); }
    &.is-busy { color: rgb(var(--v-theme-error)); background: rgba(var(--v-theme-error), .09); }
    .zk-dot { margin-right: 5px; }
  }
  &__desc { margin: 0; font-size: .88rem; line-height: 1.45; color: rgba(var(--v-theme-on-surface), .78); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  &__facts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
  &__cap { display: inline-flex; align-items: center; gap: 5px; padding: 3px 11px 3px 9px; border-radius: var(--zk-radius); font-size: .85rem; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .1); strong { font-size: .95rem; } }
  &__pol {
    display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: var(--zk-radius); font-size: .76rem; background: rgba(var(--v-theme-on-surface), .06);
    &.is-warn { color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), .14); }
  }
  &__feats {
    display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none;
    li { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 8px; font-size: .78rem; color: rgba(var(--v-theme-on-surface), .78); border: 1px solid $line; background: rgba(var(--v-theme-on-surface), .03); .v-icon { color: rgb(var(--v-theme-primary)); } }
    .is-more { color: $muted; cursor: help; }
  }
  &__foot { margin-top: auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 12px; border-top: 1px solid rgba(var(--v-border-color), .1); }
}
@media (prefers-reduced-motion: reduce) { .zk-room, .zk-item { transition: none; &:hover, &:focus-within { transform: none; } } }
@media (max-width: 720px) {
  .zk-res__facts, .zk-res__kpis { grid-template-columns: 1fr 1fr; }
  .zk-res__fact, .zk-res__kpi { padding: 14px; gap: 10px; }
  .zk-res__factin { margin: -14px; padding: 14px; gap: 10px; }
  .zk-res__fact--pend { padding: 0; > .zk-res__factin { margin: 0; } }
  .zk-res__ficon { width: 38px; height: 38px; border-radius: var(--zk-radius); }
}
@media (max-width: 640px) {
  .zk-res__toolbar { position: static; }
  .zk-res__cta { width: 100%; > :first-child { flex: 1; } }
  .zk-res__grid { grid-template-columns: 1fr; }
  .zk-sect__acts { width: 100%; }
  .zk-sect__date { flex: 1 1 140px; width: auto; }
  .zk-req__acts { width: 100%; }
}
@media (max-width: 340px) { .zk-res__facts, .zk-res__kpis { grid-template-columns: 1fr; } }
</style>
