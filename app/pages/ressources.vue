<script setup lang="ts">
import { mdiChartBoxOutline, mdiCogOutline, mdiCalendarClock, mdiInboxArrowDownOutline, mdiPlus, mdiPencilOutline, mdiTrashCanOutline, mdiUpload, mdiDownload, mdiDoorOpen, mdiDomain, mdiToolboxOutline, mdiAlertCircleOutline, mdiMagnify } from '@mdi/js'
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
const f = reactive({ q: '', buildingId: null as string | null, floor: null as string | null, minCapacity: null as number | null, category: null as ResourceCategory | null, features: [] as string[] })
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
watch(orgId, loadAll, { immediate: true })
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
      <div>
        <h1 class="text-h5 font-weight-bold">Salles et ressources</h1>
        <p class="text-body-2 text-medium-emphasis mt-1">Bâtiments, équipements et salles de l'organisation. Les ressources se réservent depuis une réunion.</p>
      </div>
    </header>

    <v-alert v-if="!admin" type="info" variant="tonal" class="mb-4" density="comfortable">Vous consultez le catalogue. Seuls les propriétaires et administrateurs peuvent le modifier.</v-alert>

    <v-tabs v-model="tab" color="primary" class="mb-4">
      <v-tab value="resources"><v-icon :icon="mdiDoorOpen" start />Ressources ({{ resources.length }})</v-tab>
      <v-tab value="buildings"><v-icon :icon="mdiDomain" start />Bâtiments ({{ buildings.length }})</v-tab>
      <v-tab value="features"><v-icon :icon="mdiToolboxOutline" start />Équipements ({{ features.length }})</v-tab>
      <v-tab v-if="admin" value="insights" data-test="tab-insights"><v-icon :icon="mdiChartBoxOutline" start />Statistiques</v-tab>
      <v-tab v-if="admin || pending.length" value="requests" data-test="tab-requests"><v-icon :icon="mdiInboxArrowDownOutline" start />Demandes<v-badge v-if="pending.length" :content="pending.length" color="warning" inline class="ml-2" /></v-tab>
    </v-tabs>

    <input ref="fileInput" type="file" accept=".csv,text/csv" hidden data-test="csv-file" @change="onFile">

    <!-- Ressources -->
    <section v-show="tab === 'resources'">
      <div class="zk-res__bar">
        <v-text-field v-model="f.q" :prepend-inner-icon="mdiMagnify" label="Rechercher" density="compact" hide-details variant="outlined" clearable style="min-width:200px;max-width:280px" />
        <v-select v-model="f.buildingId" :items="buildingItems" label="Bâtiment" density="compact" hide-details variant="outlined" clearable style="max-width:220px" />
        <v-select v-model="f.floor" :items="floorItems" label="Étage" density="compact" hide-details variant="outlined" clearable style="max-width:140px" />
        <v-text-field v-model.number="f.minCapacity" type="number" min="1" label="Capacité min." density="compact" hide-details variant="outlined" clearable style="max-width:140px" />
        <v-select v-model="f.category" :items="catItems" label="Catégorie" density="compact" hide-details variant="outlined" clearable style="max-width:190px" />
        <v-select v-model="f.features" :items="featureItems" label="Équipements" density="compact" hide-details variant="outlined" multiple chips closable-chips clearable style="min-width:200px;max-width:320px" />
      </div>
      <v-card v-if="admin" variant="tonal" class="mb-4 pa-3" data-test="org-settings">
        <div class="text-subtitle-2 mb-1">Automatisations des salles</div>
        <v-switch v-model="orgSet.autoreplace" color="primary" density="compact" hide-details label="Remplacer une salle refusée pour conflit par une salle équivalente (même bâtiment, mêmes équipements audio/vidéo)" @update:model-value="saveOrgSettings" />
        <v-switch v-model="orgSet.releaseUnused" color="primary" density="compact" hide-details label="Libérer automatiquement les salles dont tous les invités ont décliné" data-test="switch-release" @update:model-value="saveOrgSettings" />
      </v-card>
      <div v-if="admin" class="zk-res__actions">
        <v-btn color="primary" :prepend-icon="mdiPlus" :disabled="!buildings.length" data-test="add-resource" @click="openResource()">Ajouter une ressource</v-btn>
        <v-btn variant="tonal" :prepend-icon="mdiUpload" @click="pickFile('resources')">Importer un CSV</v-btn>
        <v-btn variant="tonal" :prepend-icon="mdiDownload" :href="exportUrl('resources')" download>Exporter</v-btn>
        <span v-if="!buildings.length" class="text-caption text-medium-emphasis">Créez d'abord un bâtiment.</span>
      </div>
      <v-progress-linear v-if="loading" indeterminate class="mb-2" />
      <EmptyState v-else-if="!resources.length" :icon="mdiDoorOpen" title="Aucune ressource" :text="buildings.length ? 'Aucune ressource ne correspond à ces critères.' : 'Créez un bâtiment, puis ajoutez vos salles.'" />
      <v-table v-else density="comfortable" class="zk-res__table">
        <thead><tr><th>Nom</th><th>Bâtiment · étage</th><th>Capacité</th><th>Équipements</th><th>Réservation</th><th /></tr></thead>
        <tbody>
          <tr v-for="r in resources" :key="r.id" data-test="resource-row">
            <td>
              <div class="font-weight-medium">{{ r.name }}</div>
              <div class="text-caption text-medium-emphasis">{{ r.autoName }}</div>
              <div v-if="r.userDescription" class="text-caption">{{ r.userDescription }}</div>
            </td>
            <td>{{ r.buildingCode }} · {{ r.floorName }}<span v-if="r.floorSection"> · {{ r.floorSection }}</span></td>
            <td>{{ r.capacity }}</td>
            <td><v-chip v-for="x in r.features" :key="x.id" size="x-small" class="mr-1 mb-1">{{ x.name }}</v-chip><v-chip v-if="r.category === 'other'" size="x-small" variant="outlined">{{ r.resourceType || 'Autre' }}</v-chip></td>
            <td><v-chip size="x-small" variant="tonal" :color="r.autoAccept === 'manual' ? 'warning' : undefined">{{ policyShort[r.autoAccept] }}</v-chip><div v-if="r.managers.length" class="text-caption text-medium-emphasis">Gère : {{ r.managers.map(m => m.displayName).join(', ') }}</div></td>
            <td class="text-right text-no-wrap">
              <v-btn :icon="mdiCalendarClock" size="small" variant="text" :aria-label="`Planning de ${r.name}`" @click="openPlanning(r)" />
              <template v-if="admin">
              <v-btn :icon="mdiCogOutline" size="small" variant="text" :aria-label="`Règles de réservation de ${r.name}`" data-test="resource-settings" @click="openSettings(r)" />
              <v-btn :icon="mdiPencilOutline" size="small" variant="text" :aria-label="`Modifier ${r.name}`" @click="openResource(r)" />
              <v-btn :icon="mdiTrashCanOutline" size="small" variant="text" color="error" :aria-label="`Supprimer ${r.name}`" @click="del = { kind: 'resources', id: r.id, label: r.name, warn: 'Définitif : la ressource disparaît du catalogue. Ses réservations à venir sont refusées (les organisateurs sont prévenus) ; les réunions passées gardent son nom.' }" />
              </template>
            </td>
          </tr>
        </tbody>
      </v-table>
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
.zk-res {
  max-width: 1120px; margin: 0 auto; padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;
  &__head { margin-bottom: 20px; }
  &__bar { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
  &__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 16px; }
  &__plan { list-style: none; padding: 0; margin: 0; li { padding: 8px 0; border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.08); } }
  &__table { border: 1px solid rgba(var(--v-theme-on-surface), 0.12); border-radius: 12px; }
}
</style>
