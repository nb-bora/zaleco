<script setup lang="ts">
import { mdiChartBoxOutline, mdiCogOutline, mdiCalendarClock, mdiInboxArrowDownOutline, mdiPlus, mdiPencilOutline, mdiTrashCanOutline, mdiUpload, mdiDownload, mdiDoorOpen, mdiDomain, mdiToolboxOutline, mdiAlertCircleOutline, mdiMagnify, mdiAccountGroupOutline, mdiLightningBoltOutline, mdiCheckCircleOutline, mdiAccountCheckOutline, mdiInformationOutline, mdiFlashOutline, mdiStairs, mdiTagOutline, mdiPuzzleOutline, mdiCalendarMonthOutline, mdiVideoOutline, mdiPhoneOutline, mdiMonitor, mdiPresentation, mdiWheelchairAccessibility, mdiProjector, mdiDotsVertical, mdiViewGridOutline, mdiFormatListBulleted, mdiFilterRemoveOutline, mdiMapMarkerOutline, mdiMicrophoneOutline, mdiWifi } from '@mdi/js'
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
const tab = ref<'resources' | 'buildings' | 'features' | 'requests' | 'insights'>(route.query.onglet === 'demandes' ? 'requests' : 'resources')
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
    if (admin.value) loadOrgSettings()
  } catch (e) { notify(errorMessage(e), 'error') } finally { loading.value = false }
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
const insightsCsvUrl = computed(() => `${base.value}/resources/insights?from=${range.from}&to=${range.to}&format=csv`)
watch(tab, (t) => { if (t === 'insights') loadInsights() })
watch(() => [range.from, range.to], () => { if (tab.value === 'insights') loadInsights() })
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
watch(orgId, async () => { await loadAll(); loadBusyNow() }, { immediate: true })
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

const catItems = Object.entries(CATEGORY_LABEL).map(([value, title]) => ({ value, title }))
const kindItems = Object.entries(FEATURE_KIND_LABEL).map(([value, title]) => ({ value, title }))
const buildingItems = computed(() => buildings.value.map(b => ({ value: b.id, title: b.name ? `${b.name} (${b.code})` : b.code })))
const featureItems = computed(() => features.value.map(x => ({ value: x.id, title: x.name })))
</script>

<template>
  <div class="zk-res">
    <header class="zk-res__head">
      <div class="zk-res__title">
        <div class="zk-res__badge" aria-hidden="true"><v-icon :icon="mdiDomain" size="24" /></div>
        <div class="min-w-0">
          <h1 class="zk-res__h1">Salles et ressources</h1>
          <p class="zk-res__lead">Réservez une salle ou un équipement depuis n'importe quelle réunion.</p>
          <div class="zk-res__statrow">
            <dl class="zk-res__stats" aria-label="Récapitulatif">
              <div><dt>ressource{{ counts.rooms > 1 ? 's' : '' }}</dt><dd class="zk-tabular">{{ counts.rooms }}</dd></div>
              <div><dt>bâtiment{{ counts.buildings > 1 ? 's' : '' }}</dt><dd class="zk-tabular">{{ counts.buildings }}</dd></div>
            </dl>
            <button v-if="counts.pending" type="button" class="zk-res__pendlink" @click="tab = 'requests'">
              <strong class="zk-tabular">{{ counts.pending }}</strong> demande{{ counts.pending > 1 ? 's' : '' }} à traiter
            </button>
          </div>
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
    </header>

    <v-alert v-if="!admin" type="info" variant="tonal" class="mb-4" density="comfortable">Vous consultez le catalogue. Seuls les propriétaires et administrateurs peuvent le modifier.</v-alert>

    <v-tabs v-model="tab" color="primary" class="zk-res__tabs" hide-slider>
      <v-tab value="resources"><v-icon :icon="mdiDoorOpen" start />Ressources ({{ resources.length }})</v-tab>
      <v-tab value="buildings"><v-icon :icon="mdiDomain" start />Bâtiments ({{ buildings.length }})</v-tab>
      <v-tab value="features"><v-icon :icon="mdiToolboxOutline" start />Équipements ({{ features.length }})</v-tab>
      <v-tab v-if="admin" value="insights" data-test="tab-insights"><v-icon :icon="mdiChartBoxOutline" start />Statistiques</v-tab>
      <v-tab v-if="admin || pending.length" value="requests" data-test="tab-requests"><v-icon :icon="mdiInboxArrowDownOutline" start />Demandes<v-badge v-if="pending.length" :content="pending.length" color="warning" inline class="ml-2" /></v-tab>
    </v-tabs>

    <input ref="fileInput" type="file" accept=".csv,text/csv" hidden data-test="csv-file" @change="onFile">

    <!-- Ressources -->
    <section v-show="tab === 'resources'">
      <v-card v-if="admin" flat class="zk-res__auto" data-test="org-settings">
        <div class="zk-res__auto-head"><v-icon :icon="mdiFlashOutline" size="18" /><span>Automatisations</span></div>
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
            <v-icon :icon="mdiDomain" size="18" /><span class="zk-res__gname">{{ buildingLabel(g.building) }}</span>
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
      <div v-if="admin" class="zk-res__actions">
        <v-btn color="primary" :prepend-icon="mdiPlus" data-test="add-building" @click="openBuilding()">Ajouter un bâtiment</v-btn>
        <v-btn variant="tonal" :prepend-icon="mdiUpload" @click="pickFile('buildings')">Importer un CSV</v-btn>
        <v-btn variant="tonal" :prepend-icon="mdiDownload" :href="exportUrl('buildings')" download>Exporter</v-btn>
      </div>
      <EmptyState v-if="!loading && !buildings.length" :icon="mdiDomain" title="Aucun bâtiment" text="Un bâtiment regroupe des étages et des salles." />
      <v-table v-else-if="buildings.length" density="comfortable" class="zk-res__table">
        <thead><tr><th>Identifiant</th><th>Nom et adresse</th><th>Étages</th><th>Ressources</th><th v-if="admin" /></tr></thead>
        <tbody>
          <tr v-for="b in buildings" :key="b.id" data-test="building-row">
            <td class="font-weight-medium">{{ b.code }}</td>
            <td><div>{{ b.name || '—' }}</div><div class="text-caption text-medium-emphasis">{{ [...b.addressLines, b.postalCode, b.locality, b.country].filter(Boolean).join(', ') }}</div></td>
            <td>{{ b.floors.join(', ') }}</td>
            <td>{{ b.resources }}</td>
            <td v-if="admin" class="text-right text-no-wrap">
              <v-btn :icon="mdiPencilOutline" size="small" variant="text" :aria-label="`Modifier ${b.code}`" @click="openBuilding(b)" />
              <v-btn :icon="mdiTrashCanOutline" size="small" variant="text" color="error" :aria-label="`Supprimer ${b.code}`" @click="del = { kind: 'buildings', id: b.id, label: b.code, warn: b.resources ? `Impossible tant que ${b.resources} ressource(s) s'y trouvent.` : 'Définitif.' }" />
            </td>
          </tr>
        </tbody>
      </v-table>
    </section>

    <!-- Équipements -->
    <section v-show="tab === 'features'">
      <div v-if="admin" class="zk-res__actions">
        <v-btn color="primary" :prepend-icon="mdiPlus" data-test="add-feature" @click="openFeature()">Ajouter un équipement</v-btn>
        <span class="text-caption text-medium-emphasis">{{ features.length }} / {{ RESOURCE_LIMITS.features }}</span>
      </div>
      <EmptyState v-if="!loading && !features.length" :icon="mdiToolboxOutline" title="Aucun équipement" text="Tableau blanc, écran, visioconférence, accessibilité…" />
      <v-table v-else-if="features.length" density="comfortable" class="zk-res__table">
        <thead><tr><th>Nom</th><th>Type</th><th>Ressources</th><th v-if="admin" /></tr></thead>
        <tbody>
          <tr v-for="x in features" :key="x.id" data-test="feature-row">
            <td class="font-weight-medium">{{ x.name }}</td><td>{{ FEATURE_KIND_LABEL[x.kind] }}</td><td>{{ x.resources }}</td>
            <td v-if="admin" class="text-right text-no-wrap">
              <v-btn :icon="mdiPencilOutline" size="small" variant="text" :aria-label="`Modifier ${x.name}`" @click="openFeature(x)" />
              <v-btn :icon="mdiTrashCanOutline" size="small" variant="text" color="error" :aria-label="`Supprimer ${x.name}`" @click="del = { kind: 'features', id: x.id, label: x.name, warn: x.resources ? `Il sera retiré de ${x.resources} ressource(s).` : 'Définitif.' }" />
            </td>
          </tr>
        </tbody>
      </v-table>
    </section>

    <!-- Statistiques d'usage -->
    <section v-if="admin" v-show="tab === 'insights'">
      <div class="zk-res__bar">
        <v-text-field v-model="range.from" type="date" label="Du" density="compact" hide-details variant="outlined" style="max-width:170px" />
        <v-text-field v-model="range.to" type="date" label="Au (inclus)" density="compact" hide-details variant="outlined" style="max-width:170px" />
        <v-btn variant="tonal" :prepend-icon="mdiDownload" :href="insightsCsvUrl" download data-test="insights-csv">Exporter en CSV</v-btn>
      </div>
      <p class="text-caption text-medium-emphasis mb-3">Réservations acceptées des réunions non annulées de la période, passées ou à venir. Taux d'utilisation : heures réservées sur les heures ouvrées (lundi–vendredi, 8 h par jour).</p>
      <v-progress-linear v-if="insLoading" indeterminate class="mb-2" />
      <EmptyState v-else-if="!insights.length" :icon="mdiChartBoxOutline" title="Aucune donnée" text="Ajoutez des ressources puis réservez-les depuis une réunion." />
      <v-table v-else density="comfortable" class="zk-res__table">
        <thead><tr><th>Ressource</th><th>Réservations</th><th>Heures</th><th>Utilisation</th><th>Occupation</th><th>Annulées</th><th>Refusées</th><th>Libérées</th></tr></thead>
        <tbody>
          <tr v-for="i in insights" :key="i.resourceId" data-test="insight-row">
            <td class="font-weight-medium">{{ i.name }}</td><td>{{ i.bookings }}</td><td>{{ i.hoursBooked }}</td>
            <td>{{ i.utilizationPct }} %</td><td>{{ i.avgOccupancyPct === null ? '—' : `${i.avgOccupancyPct} %` }}</td>
            <td>{{ i.cancelled }}</td><td>{{ i.declined }}</td><td>{{ i.released }}</td>
          </tr>
        </tbody>
      </v-table>
    </section>

    <!-- Demandes de réservation -->
    <section v-show="tab === 'requests'">
      <EmptyState v-if="!pending.length" :icon="mdiInboxArrowDownOutline" title="Aucune demande en attente" text="Les réservations des ressources « sur approbation » arrivent ici." />
      <v-table v-else density="comfortable" class="zk-res__table">
        <thead><tr><th>Ressource</th><th>Réunion</th><th>Quand</th><th>Demandée par</th><th /></tr></thead>
        <tbody>
          <tr v-for="p in pending" :key="p.id" data-test="pending-row">
            <td class="font-weight-medium">{{ p.name }}</td>
            <td>{{ p.title ?? 'Réunion' }}<v-chip v-if="p.seriesId" size="x-small" variant="tonal" class="ml-2">Série</v-chip></td>
            <td>{{ fmtWhen(p.scheduledAt, p.durationMin) }}<v-chip v-if="p.conflict" size="x-small" color="error" variant="tonal" class="ml-2">Déjà réservée</v-chip></td>
            <td>{{ p.organizer }}</td>
            <td class="text-right text-no-wrap">
              <v-btn size="small" variant="tonal" color="success" :disabled="p.conflict" :loading="decisionBusy === p.id" data-test="accept" @click="decide(p, 'accept')">Accepter</v-btn>
              <v-btn v-if="p.seriesId" size="small" variant="text" :loading="decisionBusy === p.id" @click="decide(p, 'accept', 'series')">Toute la série</v-btn>
              <v-btn size="small" variant="text" color="error" :loading="decisionBusy === p.id" data-test="decline" @click="decide(p, 'decline')">Refuser</v-btn>
            </td>
          </tr>
        </tbody>
      </v-table>
    </section>

    <!-- Règles de réservation -->
    <v-dialog :model-value="!!sDlg" max-width="560" scrollable @update:model-value="sDlg = null">
      <v-card v-if="sDlg">
        <v-card-title>Réservation : {{ sDlg.name }}</v-card-title>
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
        <v-card-actions><v-spacer /><v-btn @click="sDlg = null">Annuler</v-btn><v-btn color="primary" variant="flat" :loading="sBusy" data-test="save-settings" @click="saveSettings">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Planning -->
    <v-dialog :model-value="!!pDlg" max-width="520" scrollable @update:model-value="pDlg = null">
      <v-card v-if="pDlg">
        <v-card-title>Planning : {{ pDlg.name }}</v-card-title>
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
        <v-card-actions><v-spacer /><v-btn @click="pDlg = null">Fermer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialogue ressource -->
    <v-dialog v-model="rDlg" max-width="640" scrollable>
      <v-card>
        <v-card-title>{{ rId ? 'Modifier la ressource' : 'Nouvelle ressource' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="rError" type="error" variant="tonal" class="mb-3" :icon="mdiAlertCircleOutline">{{ rError }}</v-alert>
          <v-text-field v-model="rForm.name" label="Nom" counter="45" maxlength="100" hint="45 caractères conseillés" />
          <v-select v-model="rForm.category" :items="catItems" label="Catégorie" />
          <v-text-field v-if="rForm.category === 'other'" v-model="rForm.resourceType" label="Type (ex. Vélo, Projecteur)" maxlength="60" hint="Placé en préfixe du nom généré" />
          <v-select v-model="rForm.buildingId" :items="buildingItems" label="Bâtiment" />
          <div class="d-flex ga-3">
            <v-select v-model="rForm.floorName" :items="rFloors" label="Étage" class="flex-1-1" />
            <v-text-field v-model="rForm.floorSection" label="Zone d'étage (facultatif)" maxlength="40" class="flex-1-1" />
          </div>
          <v-text-field v-model.number="rForm.capacity" type="number" min="1" label="Capacité" />
          <v-select v-model="rForm.featureIds" :items="featureItems" label="Équipements" multiple chips closable-chips />
          <v-textarea v-model="rForm.userDescription" label="Description visible à la réservation" rows="2" auto-grow maxlength="500" />
          <v-textarea v-model="rForm.description" label="Description (administrateurs uniquement)" rows="2" auto-grow maxlength="1000" />
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn @click="rDlg = false">Annuler</v-btn><v-btn color="primary" variant="flat" :loading="rBusy" data-test="save-resource" @click="saveResource">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialogue bâtiment -->
    <v-dialog v-model="bDlg" max-width="680" scrollable>
      <v-card>
        <v-card-title>{{ bId ? 'Modifier le bâtiment' : 'Nouveau bâtiment' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="bError" type="error" variant="tonal" class="mb-3" :icon="mdiAlertCircleOutline">{{ bError }}</v-alert>
          <div class="d-flex ga-3">
            <v-text-field v-model="bForm.code" label="Identifiant" class="flex-1-1" maxlength="64" hint="Unique, lettres/chiffres" />
            <v-text-field v-model="bForm.name" label="Nom" class="flex-1-1" maxlength="100" />
          </div>
          <v-text-field v-for="(_, i) in bForm.addressLines" :key="i" v-model="bForm.addressLines[i]" :label="`Adresse, ligne ${i + 1}`" maxlength="80" counter="80" />
          <v-btn v-if="bForm.addressLines.length < RESOURCE_LIMITS.addressLines" size="small" variant="text" :prepend-icon="mdiPlus" class="mb-3" @click="bForm.addressLines.push('')">Ajouter une ligne</v-btn>
          <div class="d-flex ga-3">
            <v-text-field v-model="bForm.sublocality" label="Quartier" class="flex-1-1" />
            <v-text-field v-model="bForm.locality" label="Ville" class="flex-1-1" />
          </div>
          <div class="d-flex ga-3">
            <v-text-field v-model="bForm.adminArea" label="Région / état" class="flex-1-1" />
            <v-text-field v-model="bForm.postalCode" label="Code postal" class="flex-1-1" />
            <v-text-field v-model="bForm.country" label="Pays" class="flex-1-1" />
          </div>
          <v-text-field v-model="bForm.floorsText" label="Étages (séparés par des virgules)" hint="Ex. : RDC, 1, 2, 3" persistent-hint class="mb-3" />
          <div class="d-flex ga-3">
            <v-text-field v-model="bForm.latitude" label="Latitude" class="flex-1-1" />
            <v-text-field v-model="bForm.longitude" label="Longitude" class="flex-1-1" />
          </div>
          <v-textarea v-model="bForm.description" label="Description (administrateurs uniquement)" rows="2" auto-grow maxlength="1000" />
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn @click="bDlg = false">Annuler</v-btn><v-btn color="primary" variant="flat" :loading="bBusy" data-test="save-building" @click="saveBuilding">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Dialogue équipement -->
    <v-dialog v-model="fDlg" max-width="440">
      <v-card>
        <v-card-title>{{ fId ? "Modifier l'équipement" : 'Nouvel équipement' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="fError" type="error" variant="tonal" class="mb-3">{{ fError }}</v-alert>
          <v-text-field v-model="fForm.name" label="Nom" maxlength="60" hint="Sans virgule" />
          <v-select v-model="fForm.kind" :items="kindItems" label="Type" hint="Visioconférence et téléphonie figurent dans le nom généré" persistent-hint />
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn @click="fDlg = false">Annuler</v-btn><v-btn color="primary" variant="flat" :loading="fBusy" data-test="save-feature" @click="saveFeature">Enregistrer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Confirmation de suppression -->
    <v-dialog :model-value="!!del" max-width="420" @update:model-value="del = null">
      <v-card v-if="del">
        <v-card-title>Supprimer « {{ del.label }} » ?</v-card-title>
        <v-card-text>{{ del.warn }}</v-card-text>
        <v-card-actions><v-spacer /><v-btn @click="del = null">Annuler</v-btn><v-btn color="error" variant="flat" :loading="delBusy" data-test="confirm-delete" @click="confirmDelete">Supprimer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Import CSV -->
    <v-dialog :model-value="!!imp" max-width="640" @update:model-value="imp = null">
      <v-card v-if="imp">
        <v-card-title>Importer {{ imp.kind === 'resources' ? 'des ressources' : 'des bâtiments' }}</v-card-title>
        <v-card-text>
          <p class="mb-2">Fichier : <strong>{{ imp.name }}</strong>. L'import est « tout ou rien » : à la moindre erreur, rien n'est enregistré.</p>
          <p class="text-caption text-medium-emphasis mb-3">Identifiant vide : création. Identifiant connu : mise à jour. Ne modifiez jamais un identifiant existant.</p>
          <v-alert v-if="impOk" type="success" variant="tonal" data-test="import-ok">{{ impOk }}</v-alert>
          <v-alert v-if="impIssues.length" type="error" variant="tonal" data-test="import-errors">
            <div class="font-weight-medium mb-1">Rien n'a été enregistré. {{ impTotal }} erreur(s){{ impTotal > impIssues.length ? ` (les ${impIssues.length} premières)` : '' }} :</div>
            <ul class="pl-4"><li v-for="(i, k) in impIssues" :key="k">ligne {{ i.line }}{{ i.field ? ` · ${i.field}` : '' }} — {{ i.message }}</li></ul>
          </v-alert>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn @click="imp = null">{{ impOk ? 'Fermer' : 'Annuler' }}</v-btn><v-btn v-if="!impOk" color="primary" variant="flat" :loading="impBusy" data-test="run-import" @click="runImport">Importer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="toast.show" :color="toast.color" timeout="5000">{{ toast.text }}</v-snackbar>
  </div>
</template>

<style scoped lang="scss">
$line: rgba(var(--v-border-color), var(--v-border-opacity));
$muted: rgba(var(--v-theme-on-surface), .62);

.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.zk-dot {
  width: 8px; height: 8px; flex: none; border-radius: 50%; display: inline-block; margin-right: 6px; vertical-align: 1px;
  &.is-free { background: rgb(var(--v-theme-success)); box-shadow: 0 0 0 3px rgba(var(--v-theme-success), .18); }
  &.is-busy { background: rgb(var(--v-theme-error)); box-shadow: 0 0 0 3px rgba(var(--v-theme-error), .16); }
}

.zk-res {
  max-width: 1240px; margin: 0 auto; padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;

  &__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; flex-wrap: wrap; margin-bottom: 20px; }
  &__title { display: flex; align-items: flex-start; gap: 14px; min-width: 0; }
  &__badge {
    width: 52px; height: 52px; flex: none; display: grid; place-items: center; border-radius: 16px; margin-top: 2px;
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .1);
  }
  &__h1 { font-size: clamp(1.45rem, 2.4vw, 1.8rem); font-weight: 700; line-height: 1.2; letter-spacing: -.01em; margin: 0; }
  &__lead { margin: 4px 0 0; font-size: .95rem; color: $muted; }
  &__statrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin-top: 10px; }
  &__stats {
    display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; padding: 0;
    > div { display: flex; align-items: baseline; gap: 5px; font-size: .88rem; color: $muted; }
    dd { margin: 0; font-weight: 700; font-size: 1rem; color: rgb(var(--v-theme-on-surface)); order: 0; }
    dt { order: 1; }
  }
  &__pendlink {
    display: inline-flex; align-items: baseline; gap: 5px; padding: 2px 10px; border-radius: 999px; font: inherit; font-size: .88rem; font-weight: 600; cursor: pointer; border: 0;
    background: rgba(var(--v-theme-warning), .14); color: rgb(var(--v-theme-warning)); transition: background-color .15s;
    strong { font-size: 1rem; }
    &:hover { background: rgba(var(--v-theme-warning), .24); }
    &:focus-visible { outline: 2px solid rgb(var(--v-theme-warning)); outline-offset: 2px; }
  }
  &__cta { display: flex; gap: 8px; align-items: center; }

  &__tabs {
    margin-bottom: 20px; border-bottom: 1px solid $line;
    :deep(.v-tab) { min-height: 40px; margin: 0 4px 8px 0; padding: 0 14px; border-radius: 10px; text-transform: none; letter-spacing: 0; font-weight: 500; }
    :deep(.v-tab--selected) { background: rgba(var(--v-theme-primary), .1); color: rgb(var(--v-theme-primary)); font-weight: 600; }
  }

  &__auto {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px 24px; padding: 8px 16px; margin-bottom: 16px; border-radius: 12px !important;
    background: rgba(var(--v-theme-primary), .05); border: 1px solid rgba(var(--v-theme-primary), .16);
  }
  &__auto-head { display: inline-flex; align-items: center; gap: 6px; font-size: .85rem; font-weight: 600; color: rgb(var(--v-theme-primary)); }
  &__auto-sw { display: flex; flex-wrap: wrap; gap: 0 20px; :deep(.v-label) { font-size: .88rem; opacity: .85; } }

  &__toolbar { position: sticky; top: 0; z-index: 5; margin: 0 -8px 16px; padding: 8px; background: rgb(var(--v-theme-background)); }
  &__row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  &__search { flex: 1 1 280px; min-width: 220px; }
  &__sel { flex: 0 1 190px; min-width: 150px; &--sm { flex-basis: 150px; min-width: 140px; } }
  &__view { flex: none; height: 48px; :deep(.v-btn) { height: 100% !important; } }
  &__chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; padding: 0 2px; }
  &__sep { width: 1px; height: 18px; background: $line; margin: 0 4px; }
  &__count { font-size: .82rem; color: $muted; }

  &__group { margin-bottom: 28px; }
  &__ghead {
    display: flex; align-items: center; gap: 8px; margin: 0 0 12px; font-size: .95rem; font-weight: 600; color: rgba(var(--v-theme-on-surface), .85);
    padding-bottom: 8px; border-bottom: 1px solid $line;
  }
  &__gplace { display: inline-flex; align-items: center; gap: 2px; font-weight: 400; font-size: .82rem; color: $muted; }
  &__gcount { margin-left: auto; min-width: 24px; padding: 1px 8px; text-align: center; border-radius: 999px; font-size: .75rem; font-weight: 600; background: rgba(var(--v-theme-on-surface), .07); }

  &__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 20px; }
  &__bar { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
  &__hint { display: inline-flex; align-items: center; gap: 6px; font-size: .85rem; color: $muted; }
  &__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }

  &__empty { text-align: center; padding: 44px 24px; border-radius: 20px; border: 1px dashed rgba(var(--v-theme-primary), .35); background: rgba(var(--v-theme-primary), .03); }
  &__art { display: block; width: 180px; max-width: 70%; height: auto; margin: 0 auto 8px; }
  &__empty-title { font-size: 1.15rem; font-weight: 600; margin: 0; }
  &__empty-text { max-width: 380px; margin: 6px auto 18px; color: $muted; }

  &__table {
    border-radius: 14px; overflow: hidden; border: 1px solid $line; background: rgb(var(--v-theme-surface));
    :deep(th) { font-size: .72rem !important; text-transform: uppercase; letter-spacing: .05em; color: $muted !important; background: rgba(var(--v-theme-on-surface), .03); }
    :deep(tbody tr:hover) { background: rgba(var(--v-theme-primary), .04); }
  }
  &__cell-sub { font-size: .8rem; color: $muted; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__lf { display: inline-grid; place-items: center; width: 26px; height: 26px; margin-right: 4px; border-radius: 8px; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .09); }
  &__plan { list-style: none; padding: 0; margin: 0; li { padding: 8px 0; border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08); } }
}

.zk-room {
  display: flex; flex-direction: column; gap: 12px; padding: 16px; border-radius: 16px;
  background: rgb(var(--v-theme-surface)); border: 1px solid $line;
  transition: box-shadow .18s, border-color .18s, transform .18s;
  &:hover, &:focus-within { box-shadow: var(--zk-shadow-2); border-color: rgba(var(--v-theme-primary), .35); transform: translateY(-1px); }
  &--sk { padding: 0; overflow: hidden; }
  &__head { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
  &__icon {
    width: 42px; height: 42px; flex: none; display: grid; place-items: center; border-radius: 12px;
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .11);
    &.is-other { color: rgb(var(--v-theme-secondary)); background: rgba(var(--v-theme-secondary), .14); }
  }
  &__name { margin: 0; font-size: 1.02rem; font-weight: 600; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__where { display: flex; align-items: center; gap: 3px; margin: 2px 0 0; font-size: .82rem; color: $muted; }
  &__managers { display: flex; align-items: center; gap: 4px; margin: 0; font-size: .8rem; color: $muted; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__status {
    flex: none; display: inline-flex; align-items: center; padding: 3px 10px 3px 8px; border-radius: 999px; font-size: .76rem; font-weight: 600;
    &.is-free { color: rgb(var(--v-theme-success)); background: rgba(var(--v-theme-success), .1); }
    &.is-busy { color: rgb(var(--v-theme-error)); background: rgba(var(--v-theme-error), .09); }
    .zk-dot { margin-right: 5px; }
  }
  &__desc { margin: 0; font-size: .88rem; line-height: 1.45; color: rgba(var(--v-theme-on-surface), .78); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  &__facts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
  &__cap { display: inline-flex; align-items: center; gap: 5px; font-size: .88rem; strong { font-size: 1rem; } }
  &__pol {
    display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 999px; font-size: .76rem; background: rgba(var(--v-theme-on-surface), .06);
    &.is-warn { color: rgb(var(--v-theme-warning)); background: rgba(var(--v-theme-warning), .14); }
  }
  &__feats {
    display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none;
    li { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 8px; font-size: .78rem; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .08); }
    .is-more { color: $muted; background: rgba(var(--v-theme-on-surface), .06); cursor: help; }
  }
  &__foot { margin-top: auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 12px; border-top: 1px solid rgba(var(--v-border-color), .1); }
}
@media (prefers-reduced-motion: reduce) { .zk-room { transition: none; &:hover, &:focus-within { transform: none; } } }
@media (max-width: 640px) { .zk-res__toolbar { position: static; } .zk-res__cta { width: 100%; > :first-child { flex: 1; } } }
</style>
