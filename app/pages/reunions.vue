<script setup lang="ts">
import {
  mdiVideoPlusOutline, mdiCalendarPlus, mdiKeyboardOutline, mdiVideoOutline, mdiCalendarBlank, mdiCalendarArrowRight, mdiPencilOutline,
  mdiCloseCircleOutline, mdiCalendarExport, mdiContentCopy, mdiCalendarMonthOutline, mdiRepeat, mdiCalendarCheckOutline, mdiMagnify, mdiHistory,
  mdiClose, mdiArrowRight, mdiChartTimelineVariant,
} from '@mdi/js'
import type { MeetingItem } from '~/components/ScheduleMeetingDialog.vue'
import { DEFAULT_TIMEZONE, zonedParts, zonedToDate } from '../../shared/utils/timezone'
import { addDays, monthCells, weekDays, weekdayIndex } from '../../shared/utils/calendar'
import { foldText } from '../../shared/utils/search'

useHead({ title: 'Réunions · ZALEKO' })

const session = useSession()
const meetings = useMeetings()
const tab = ref<'upcoming' | 'past' | 'calendar'>('upcoming')
const items = ref<MeetingItem[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const joinCode = ref('')
const dialog = ref(false)
const editing = ref<MeetingItem | null>(null)
const recDialog = ref(false)
const recFor = ref<MeetingItem | null>(null)
const cancelFor = ref<MeetingItem | null>(null)
const cancelScope = ref<'occurrence' | 'series'>('occurrence')
const busy = ref<string | null>(null)
const copied = ref<string | null>(null)
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | undefined
onMounted(() => { tick = setInterval(() => (now.value = Date.now()), 30_000) })
onBeforeUnmount(() => clearInterval(tick))

const orgId = computed(() => session.currentOrg.value?.id)
const tz = computed(() => session.user.value?.timezone ?? DEFAULT_TIMEZONE)

// Calendrier : semaine ou mois affiché, et réunions de la plage correspondante.
const calView = ref<'week' | 'month'>('week')
const calAnchor = ref(zonedParts(new Date(), DEFAULT_TIMEZONE).date) // recalé sur le fuseau de l'utilisateur au montage
const calItems = ref<MeetingItem[]>([])
const slot = ref<{ date: string, time: string } | null>(null)
const detail = ref<MeetingItem | null>(null)
const calRange = computed(() => {
  const days = calView.value === 'week' ? weekDays(calAnchor.value) : monthCells(calAnchor.value)
  return {
    from: zonedToDate(days[0], '00:00', tz.value).toISOString(),
    to: zonedToDate(addDays(days[days.length - 1], 1), '00:00', tz.value).toISOString(),
  }
})
let calSeq = 0
async function loadCalendar() {
  if (!orgId.value) return
  const my = ++calSeq
  try {
    const list = await api<MeetingItem[]>(`/api/orgs/${orgId.value}/meetings`, { query: calRange.value })
    if (my === calSeq) calItems.value = list
  } catch (e) {
    if (my === calSeq) error.value = errorMessage(e)
  }
}
// Rafraîchit ce qui est affiché : la liste, ou le calendrier.
const refreshCurrent = () => (tab.value === 'calendar' ? loadCalendar() : load())
// Réservations refusées ou en attente : on le dit tout de suite (la réunion, elle, est bien enregistrée).
const notes = ref<string[]>([])
const noteBar = ref(false)
function onSaved(n: string[] = []) { notes.value = n; noteBar.value = n.length > 0; return refreshCurrent() }
watch([calRange, tab, orgId], () => { if (tab.value === 'calendar') loadCalendar() })
function fromCalendar(m: MeetingItem) { detail.value = m }
const whenLabel = (m: MeetingItem) => (m.scheduledAt ? new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: tz.value }).format(new Date(m.scheduledAt)) : '')
function planAt(s: { date: string, time: string }) { slot.value = s; editing.value = null; dialog.value = true }

let seq = 0
async function load() {
  if (!orgId.value) return
  const my = ++seq
  loading.value = true
  error.value = null
  try {
    const list = await api<MeetingItem[]>(`/api/orgs/${orgId.value}/meetings`, { query: { scope: tab.value } })
    if (my === seq) items.value = list
  } catch (e) {
    if (my === seq) { error.value = errorMessage(e); items.value = [] }
  } finally {
    if (my === seq) loading.value = false
  }
}
onMounted(() => { calAnchor.value = zonedParts(new Date(), tz.value).date })
onMounted(load)
// Temps passé en réunion cette semaine (personnel ; désactivable par l'organisation et par chacun).
const insight = ref<{ hours: number, meetings: number } | null>(null)
async function loadInsight() {
  if (!orgId.value) return
  const today = zonedParts(new Date(), tz.value).date
  const monday = addDays(today, -weekdayIndex(today))
  const r = await api<{ enabled: boolean, weeks?: { start: string, hours: number, meetings: number }[] }>(`/api/orgs/${orgId.value}/my-time`, {
    query: { from: zonedToDate(monday, '00:00', tz.value).toISOString(), to: zonedToDate(addDays(monday, 7), '00:00', tz.value).toISOString() },
  }).catch(() => null)
  insight.value = r?.enabled ? { hours: r.weeks?.[0]?.hours ?? 0, meetings: r.weeks?.[0]?.meetings ?? 0 } : null
}
onMounted(loadInsight)
watch(orgId, loadInsight)
// Rappel « Où travaillez-vous aujourd'hui ? » (si l'organisation a activé le lieu de travail).
const wlBanner = ref<{ text: string } | null>(null)
const wlBuildings = ref<{ id: string, code: string, name: string | null }[]>([])
const wlPickBuilding = ref(false)
const todayLocal = () => zonedParts(new Date(), tz.value).date
async function loadBanner() {
  wlBanner.value = null
  if (!orgId.value) return
  const r = await api<{ show: boolean, text?: string }>(`/api/orgs/${orgId.value}/working-locations/banner`, { query: { today: todayLocal() } }).catch(() => null)
  wlBanner.value = r?.show ? { text: r.text ?? '' } : null
}
async function pickOffice() {
  wlBuildings.value = await api<{ id: string, code: string, name: string | null }[]>(`/api/orgs/${orgId.value}/buildings`).catch(() => [])
  if (wlBuildings.value.length) wlPickBuilding.value = true
  else await setWorkplace('office', null)
}
async function setWorkplace(kind: 'home' | 'office' | 'other', buildingId: string | null) {
  try {
    await api(`/api/orgs/${orgId.value}/working-locations`, { method: 'PUT', body: { days: [todayLocal()], kind, buildingId } })
    wlBanner.value = null; wlPickBuilding.value = false
  } catch { /* le rappel reste affiché */ }
}
async function dismissBanner() {
  wlBanner.value = null; wlPickBuilding.value = false
  await api(`/api/orgs/${orgId.value}/working-locations/banner-dismiss`, { method: 'POST', body: {} }).catch(() => {})
}
onMounted(loadBanner)
watch(orgId, loadBanner)
watch([tab, orgId], () => { if (tab.value !== 'calendar') load() })
usePolling(() => { if (!dialog.value && !recDialog.value) return silent() }, 30_000)
async function silent() {
  if (!orgId.value) return
  if (tab.value === 'calendar') return loadCalendar()
  try { items.value = await api<MeetingItem[]>(`/api/orgs/${orgId.value}/meetings`, { query: { scope: tab.value } }) } catch { /* on garde l'affichage */ }
}

// Regroupement par période, dans le fuseau de l'utilisateur : « À venir » (aujourd'hui, demain, cette semaine, plus tard)
// et « Passées » (aujourd'hui, cette semaine, ce mois-ci, plus anciennes). Les groupes vides ne sont pas affichés.
const search = ref('')
const dayOf = (m: MeetingItem) => (m.scheduledAt ? zonedParts(new Date(m.scheduledAt), tz.value).date : '')
const filtered = computed(() => {
  const q = foldText(search.value.trim())
  if (tab.value !== 'past' || !q) return items.value
  return items.value.filter(m => foldText([m.title, m.description, m.creatorName, m.groupName, ...m.invitees.map(i => i.displayName)].filter(Boolean).join(' ')).includes(q))
})
const sections = computed(() => {
  const today = zonedParts(new Date(now.value), tz.value).date
  const tomorrow = addDays(today, 1)
  const weekStart = addDays(today, -weekdayIndex(today))
  const weekEnd = addDays(weekStart, 6)
  const buckets = tab.value === 'upcoming'
    ? [
        { key: 'today', label: 'Aujourd\'hui', test: (d: string) => d === today },
        { key: 'tomorrow', label: 'Demain', test: (d: string) => d === tomorrow },
        { key: 'week', label: 'Cette semaine', test: (d: string) => d <= weekEnd },
        { key: 'later', label: 'Plus tard', test: () => true },
      ]
    : [
        { key: 'today', label: 'Aujourd\'hui', test: (d: string) => d >= today },
        { key: 'week', label: 'Cette semaine', test: (d: string) => d >= weekStart },
        { key: 'month', label: 'Ce mois-ci', test: (d: string) => d.slice(0, 7) === today.slice(0, 7) },
        { key: 'older', label: 'Plus anciennes', test: () => true },
      ]
  const out = buckets.map(b => ({ key: b.key, label: b.label, list: [] as MeetingItem[] }))
  for (const m of filtered.value) {
    const d = dayOf(m)
    const i = buckets.findIndex(b => b.test(d))
    out[i < 0 ? out.length - 1 : i]!.list.push(m)
  }
  return out.filter(g => g.list.length)
})
const joining = ref(false)
async function join() {
  if (!joinCode.value.trim() || joining.value) return
  joining.value = true
  try { await meetings.joinWith(joinCode.value) } finally { joining.value = false }
}
/** Dans la fenêtre d'ouverture (10 min avant) ou déjà commencée. */
const joinable = (m: MeetingItem) => !m.cancelledAt && !m.endedAt && !!m.scheduledAt && new Date(m.scheduledAt).getTime() - 10 * 60_000 <= now.value
const link = (m: MeetingItem) => `${location.origin}/appel/${orgId.value}/${m.code}`

function plan() { slot.value = null; editing.value = null; dialog.value = true }

// Liens profonds (palette de commandes, accueil) : ?onglet=calendrier|passees, ?planifier=1 ouvre la planification.
const route = useRoute()
const router = useRouter()
const TAB_OF_QUERY: Record<string, typeof tab.value> = { 'a-venir': 'upcoming', 'passees': 'past', 'calendrier': 'calendar' }
watch(() => route.query, (q) => {
  const t = typeof q.onglet === 'string' ? TAB_OF_QUERY[q.onglet] : undefined
  if (t) tab.value = t
  if (q.planifier) {
    plan()
    router.replace({ query: { ...q, planifier: undefined } })
  }
}, { immediate: true })
function edit(m: MeetingItem) { slot.value = null; editing.value = m; dialog.value = true }
async function copy(m: MeetingItem) {
  try { await navigator.clipboard.writeText(link(m)); copied.value = m.id; setTimeout(() => (copied.value = null), 2000) } catch { /* presse-papiers indisponible */ }
}
async function rsvp(m: MeetingItem, value: 'yes' | 'no' | 'maybe') {
  busy.value = m.id
  try {
    await api(`/api/orgs/${orgId.value}/calls/${m.id}/rsvp`, { method: 'POST', body: { rsvp: value } })
    m.myRsvp = value
    const me = m.invitees.find(i => i.id === session.user.value?.id)
    if (me) me.rsvp = value
  } catch (e) { error.value = errorMessage(e) } finally { busy.value = null }
}
function askCancel(m: MeetingItem) {
  cancelScope.value = 'occurrence'
  cancelFor.value = m
}
async function cancel() {
  const m = cancelFor.value
  if (!m) return
  busy.value = m.id
  try {
    if (m.seriesId && cancelScope.value === 'series') await api(`/api/orgs/${orgId.value}/series/${m.seriesId}`, { method: 'DELETE' })
    else await api(`/api/orgs/${orgId.value}/calls/${m.id}`, { method: 'DELETE' })
    cancelFor.value = null
    detail.value = null
    await refreshCurrent()
  } catch (e) { error.value = errorMessage(e); cancelFor.value = null } finally { busy.value = null }
}
function recordings(m: MeetingItem) { recFor.value = m; recDialog.value = true }
</script>

<template>
  <div class="zk-page zk-page--narrow zk-meet">
    <v-alert v-if="wlBanner" type="info" variant="tonal" density="compact" class="mb-4" data-test="wl-banner" closable close-label="Fermer le rappel" @click:close="dismissBanner">
      <div class="d-flex flex-wrap align-center ga-2">
        <strong class="mr-2">{{ wlBanner.text }}</strong>
        <template v-if="!wlPickBuilding">
          <v-btn size="small" variant="tonal" data-test="wl-home" @click="setWorkplace('home', null)">À domicile</v-btn>
          <v-btn size="small" variant="tonal" data-test="wl-office" @click="pickOffice">Au bureau</v-btn>
          <v-btn size="small" variant="tonal" data-test="wl-other" @click="setWorkplace('other', null)">Autre lieu</v-btn>
        </template>
        <template v-else>
          <v-btn v-for="b in wlBuildings" :key="b.id" size="small" variant="tonal" data-test="wl-building" @click="setWorkplace('office', b.id)">{{ b.name ?? b.code }}</v-btn>
          <v-btn size="small" variant="text" @click="setWorkplace('office', null)">Autre bâtiment</v-btn>
        </template>
      </div>
    </v-alert>
    <PageHeader :icon="mdiCalendarCheckOutline" title="Réunions" subtitle="Planifiez, invitez, rejoignez et retrouvez les enregistrements.">
      <template v-if="insight" #meta>
        <p class="zk-meet__insight" data-test="time-insight"><v-icon :icon="mdiChartTimelineVariant" size="14" />Cette semaine : {{ String(insight.hours).replace('.', ',') }} h en réunion ({{ insight.meetings }} réunion{{ insight.meetings > 1 ? 's' : '' }}).</p>
      </template>
      <template #actions>
        <v-btn variant="tonal" :prepend-icon="mdiVideoPlusOutline" :loading="meetings.starting.value" @click="meetings.start()">Réunion instantanée</v-btn>
        <v-btn color="primary" variant="flat" :prepend-icon="mdiCalendarPlus" @click="plan">Planifier</v-btn>
      </template>
    </PageHeader>

    <form class="zk-meet__join" role="search" aria-label="Rejoindre une réunion" @submit.prevent="join">
      <label class="zk-meet__joinfield" :class="{ 'is-error': meetings.error.value }">
        <v-icon :icon="mdiKeyboardOutline" size="20" />
        <input v-model="joinCode" type="text" placeholder="Saisir un code ou coller un lien de réunion (abc-defg-hij)" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="Code ou lien de la réunion" :aria-invalid="!!meetings.error.value" @input="meetings.error.value = null">
      </label>
      <v-btn type="submit" color="primary" variant="tonal" :disabled="!joinCode.trim()" :loading="joining" :append-icon="mdiArrowRight">Rejoindre</v-btn>
    </form>
    <p v-if="meetings.error.value" class="zk-meet__joinerr" role="alert">{{ meetings.error.value }}</p>

    <v-tabs v-model="tab" density="comfortable" class="zk-meet__tabs" color="primary" aria-label="Affichage des réunions">
      <v-tab value="upcoming" :prepend-icon="mdiCalendarArrowRight">À venir<span v-if="tab === 'upcoming' && items.length" class="zk-meet__count zk-tabular">{{ items.length }}</span></v-tab>
      <v-tab value="past" :prepend-icon="mdiHistory">Passées<span v-if="tab === 'past' && items.length" class="zk-meet__count zk-tabular">{{ items.length }}</span></v-tab>
      <v-tab value="calendar" :prepend-icon="mdiCalendarMonthOutline">Calendrier</v-tab>
    </v-tabs>

    <MeetingCalendar
      v-if="tab === 'calendar'" v-model:view="calView" v-model:anchor="calAnchor" :items="calItems" :time-zone="tz"
      class="mb-6" @open="fromCalendar" @slot="planAt"
    />

    <v-alert v-if="error" type="error" density="compact" variant="tonal" class="mb-4" closable @click:close="error = null">{{ error }}</v-alert>

    <template v-if="tab !== 'calendar'">
      <div v-if="tab === 'past' && items.length" class="zk-meet__search">
        <v-icon :icon="mdiMagnify" size="18" />
        <input v-model="search" type="search" placeholder="Rechercher une réunion passée (titre, personne, groupe)…" aria-label="Rechercher dans les réunions passées" autocomplete="off">
        <button v-if="search" type="button" aria-label="Effacer la recherche" @click="search = ''"><v-icon :icon="mdiClose" size="16" /></button>
      </div>

      <div v-if="loading && !items.length" class="zk-meet__skel" aria-busy="true"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-three-line" /></div>

      <EmptyState v-else-if="!items.length && !error" :icon="tab === 'upcoming' ? mdiCalendarBlank : mdiHistory" :title="tab === 'upcoming' ? 'Aucune réunion à venir' : 'Aucune réunion passée'" :text="tab === 'upcoming' ? 'Planifiez une réunion pour inviter vos collègues et organiser vos prochains échanges.' : 'Vos réunions terminées apparaîtront ici, avec leurs enregistrements.'">
        <v-btn v-if="tab === 'upcoming'" color="primary" variant="flat" :prepend-icon="mdiCalendarPlus" @click="plan">Planifier une réunion</v-btn>
      </EmptyState>

      <p v-else-if="!sections.length" class="zk-meet__none" role="status">Aucune réunion ne correspond à « {{ search }} ».</p>

      <section v-for="g in sections" :key="`${tab}-${g.key}`" class="zk-meet__group" :aria-label="g.label">
        <h2 class="zk-meet__gh">{{ g.label }}<span class="zk-tabular">{{ g.list.length }}</span></h2>
        <MeetingCard
          v-for="m in g.list" :key="m.id" :m="m" :mode="tab === 'past' ? 'past' : 'upcoming'" :org-id="orgId" :tz="tz" :now="now" :copied="copied === m.id" :busy="busy === m.id"
          @open="detail = m" @edit="edit(m)" @cancel="askCancel(m)" @copy="copy(m)" @recordings="recordings(m)" @rsvp="v => rsvp(m, v)"
        />
      </section>
    </template>

    <ScheduleMeetingDialog v-model="dialog" :meeting="editing" :initial="slot" @saved="onSaved" />
    <v-snackbar v-model="noteBar" color="warning" timeout="9000" multi-line>
      <div v-for="(n, i) in notes" :key="i">{{ n }}</div>
    </v-snackbar>
    <RecordingsDialog v-model="recDialog" :call-id="recFor?.id ?? null" :title="recFor?.title" @changed="refreshCurrent" />

    <v-dialog :model-value="!!detail" max-width="460" @update:model-value="detail = null">
      <v-card v-if="detail" :title="detail.title ?? 'Réunion'" rounded="xl">
        <v-card-subtitle>
          {{ whenLabel(detail) }} · {{ detail.durationMin ?? 60 }} min
        </v-card-subtitle>
        <v-card-text>
          <p class="mb-2">{{ detail.mine ? 'Vous organisez cette réunion' : `Organisée par ${detail.creatorName}` }}</p>
          <p v-if="detail.description" class="zk-meet__desc mb-2">{{ detail.description }}</p>
          <MeetingNotes :key="detail.id" :org-id="orgId" :call-id="detail.id" />
          <v-chip v-if="detail.cancelledAt" color="error" variant="tonal" size="small">Annulée</v-chip>
          <v-chip v-else-if="detail.endedAt" variant="tonal" size="small">Terminée</v-chip>
          <v-chip v-if="detail.seriesId" variant="tonal" size="small" :prepend-icon="mdiRepeat" class="ml-1">Réunion récurrente</v-chip>
        </v-card-text>
        <v-card-actions class="flex-wrap ga-2 px-4 pb-4">
          <v-btn v-if="!detail.cancelledAt && !detail.endedAt && joinable(detail)" color="success" variant="flat" :prepend-icon="mdiVideoOutline" :to="`/appel/${orgId}/${detail.code}`">{{ detail.mine ? 'Démarrer' : 'Rejoindre' }}</v-btn>
          <v-btn variant="tonal" :prepend-icon="mdiCalendarExport" :href="`/api/orgs/${orgId}/calls/${detail.id}/ics`">Agenda (.ics)</v-btn>
          <v-btn variant="tonal" :prepend-icon="mdiContentCopy" @click="copy(detail)">Copier le lien</v-btn>
          <v-spacer />
          <template v-if="detail.mine && !detail.cancelledAt && !detail.endedAt">
            <v-btn variant="text" :prepend-icon="mdiPencilOutline" @click="() => { const m = detail!; detail = null; edit(m) }">Modifier</v-btn>
            <v-btn variant="text" color="error" :prepend-icon="mdiCloseCircleOutline" @click="() => { const m = detail!; detail = null; askCancel(m) }">Annuler</v-btn>
          </template>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog :model-value="!!cancelFor" max-width="460" @update:model-value="cancelFor = null">
      <v-card :title="cancelScope === 'series' ? 'Annuler toute la série ?' : 'Annuler cette réunion ?'">
        <v-card-text>
          <v-radio-group v-if="cancelFor?.seriesId" v-model="cancelScope" density="comfortable" hide-details class="mb-3" aria-label="Portée de l'annulation">
            <v-radio value="occurrence" label="Cette réunion seulement" />
            <v-radio value="series" label="Toute la série (toutes ses réunions à venir)" />
          </v-radio-group>
          <p v-if="cancelScope === 'series'">Les invités recevront un e-mail d'annulation de la série, et toutes ses réunions à venir disparaîtront de leur agenda.</p>
          <p v-else>Les {{ cancelFor?.invitees.length ?? 0 }} invité(s) recevront un e-mail d'annulation et l'événement disparaîtra de leur agenda.<span v-if="cancelFor?.seriesId"> Les autres réunions de la série restent prévues.</span></p>
        </v-card-text>
        <v-card-actions><v-spacer /><v-btn variant="text" @click="cancelFor = null">Retour</v-btn><v-btn color="error" variant="flat" :loading="busy === cancelFor?.id" @click="cancel">{{ cancelScope === 'series' ? 'Annuler la série' : 'Annuler la réunion' }}</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped lang="scss">
.zk-meet {
  &__insight { display: inline-flex; align-items: center; gap: 6px; margin: 6px 0 0; font-size: 0.8rem; color: rgba(var(--v-theme-on-surface), 0.58); }
  &__join { display: flex; gap: 10px; margin-bottom: 6px; align-items: stretch; }
  &__joinfield {
    flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 14px; border-radius: 12px; cursor: text;
    background: rgb(var(--v-theme-surface)); border: 1px solid rgba(var(--v-border-color), 0.16); color: rgba(var(--v-theme-on-surface), 0.55);
    transition: border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease);
    &:focus-within { border-color: rgb(var(--v-theme-primary)); box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.14); }
    &.is-error { border-color: rgb(var(--v-theme-error)); }
    input { flex: 1 1 auto; min-width: 0; border: 0; outline: 0; background: transparent; color: rgb(var(--v-theme-on-surface)); font: inherit; font-size: 0.92rem; &::placeholder { color: rgba(var(--v-theme-on-surface), 0.45); } }
  }
  &__join .v-btn { height: 44px; }
  &__joinerr { margin: 0 0 6px; font-size: 0.82rem; color: rgb(var(--v-theme-error)); }
  &__tabs { margin: 14px 0 18px; border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__count { margin-left: 8px; min-width: 20px; height: 20px; padding: 0 6px; display: inline-grid; place-items: center; border-radius: 999px; font-size: 0.7rem; font-weight: 700; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.12); }
  &__search {
    display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; margin-bottom: 16px; border-radius: 12px; max-width: 460px;
    background: rgb(var(--v-theme-surface)); border: 1px solid rgba(var(--v-border-color), 0.16); color: rgba(var(--v-theme-on-surface), 0.55);
    &:focus-within { border-color: rgb(var(--v-theme-primary)); box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.14); }
    input { flex: 1 1 auto; min-width: 0; border: 0; outline: 0; background: transparent; color: rgb(var(--v-theme-on-surface)); font: inherit; font-size: 0.9rem; }
    button { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; &:hover { background: rgba(var(--v-theme-on-surface), 0.08); } }
  }
  &__skel { display: grid; gap: 10px; }
  &__none { text-align: center; padding: 32px 0; color: rgba(var(--v-theme-on-surface), 0.6); }
  &__group { display: grid; gap: 10px; margin-bottom: 26px; }
  &__gh {
    display: flex; align-items: center; gap: 8px; margin: 0 2px; font-family: inherit; font-size: 0.76rem; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: rgba(var(--v-theme-on-surface), 0.55);
    span { padding: 1px 7px; border-radius: 999px; font-size: 0.7rem; letter-spacing: 0; background: rgba(var(--v-theme-on-surface), 0.06); }
  }
  &__desc { margin: 4px 0 0; font-size: 0.85rem; opacity: 0.75; white-space: pre-line; }
}
@media (max-width: 599px) { .zk-meet__join { flex-direction: column; } .zk-meet__join .v-btn { width: 100%; } }
</style>
