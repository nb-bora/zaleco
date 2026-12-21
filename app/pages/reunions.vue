<script setup lang="ts">
import {
  mdiVideoPlusOutline, mdiCalendarPlus, mdiKeyboardOutline, mdiVideoOutline, mdiCalendarBlank, mdiCalendarArrowRight, mdiDotsVertical,
  mdiPencilOutline, mdiCloseCircleOutline, mdiCalendarExport, mdiContentCopy, mdiRecordCircleOutline, mdiAccountMultipleOutline, mdiCheck,
  mdiCalendarMonthOutline, mdiRepeat, mdiDoorOpen,
} from '@mdi/js'
import type { MeetingItem } from '~/components/ScheduleMeetingDialog.vue'
import { DEFAULT_TIMEZONE, zonedParts, zonedToDate } from '../../shared/utils/timezone'
import { addDays, monthCells, weekDays, weekdayIndex } from '../../shared/utils/calendar'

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

// Jours et heures affichés dans le fuseau de l'utilisateur.
const fmtDay = computed(() => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz.value }))
const fmtTime = computed(() => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: tz.value }))
const dayKey = (m: MeetingItem) => (m.scheduledAt ? fmtDay.value.format(new Date(m.scheduledAt)) : 'Sans date')
const groups = computed(() => {
  const out: { day: string, list: MeetingItem[] }[] = []
  for (const m of items.value) {
    const d = dayKey(m)
    const g = out.find(x => x.day === d)
    if (g) g.list.push(m); else out.push({ day: d, list: [m] })
  }
  return out
})
const range = (m: MeetingItem) => {
  if (!m.scheduledAt) return ''
  const s = new Date(m.scheduledAt)
  const e = new Date(s.getTime() + (m.durationMin ?? 60) * 60_000)
  return `${fmtTime.value.format(s)} – ${fmtTime.value.format(e)}`
}
/** Dans la fenêtre d'ouverture (10 min avant) ou déjà commencée. */
const joinable = (m: MeetingItem) => !m.cancelledAt && !m.endedAt && !!m.scheduledAt && new Date(m.scheduledAt).getTime() - 10 * 60_000 <= now.value
const startsIn = (m: MeetingItem) => {
  const min = Math.round((new Date(m.scheduledAt!).getTime() - now.value) / 60_000)
  if (min <= 0) return 'En cours'
  if (min < 60) return `Dans ${min} min`
  if (min < 1440) return `Dans ${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`
  return ''
}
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
const rsvpCount = (m: MeetingItem, v: string) => m.invitees.filter(i => i.rsvp === v).length
const RSVP = [['yes', 'Oui'], ['maybe', 'Peut-être'], ['no', 'Non']] as const
</script>

<template>
  <div class="zk-meet">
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
    <header class="zk-meet__head">
      <div>
        <h1>Réunions</h1>
        <p>Planifiez, invitez, rejoignez et retrouvez les enregistrements.</p>
        <p v-if="insight" class="zk-meet__insight" data-test="time-insight">Cette semaine : {{ insight.hours }} h en réunion ({{ insight.meetings }} réunion{{ insight.meetings > 1 ? 's' : '' }}).</p>
      </div>
      <div class="zk-meet__actions">
        <v-btn variant="tonal" :prepend-icon="mdiVideoPlusOutline" :loading="meetings.starting.value" @click="meetings.start()">Réunion instantanée</v-btn>
        <v-btn color="primary" variant="flat" :prepend-icon="mdiCalendarPlus" @click="plan">Planifier</v-btn>
      </div>
    </header>

    <form class="zk-meet__join" @submit.prevent="meetings.joinWith(joinCode)">
      <v-text-field v-model="joinCode" :prepend-inner-icon="mdiKeyboardOutline" placeholder="Saisir un code ou coller un lien (abc-defg-hij)" variant="outlined" density="comfortable" hide-details aria-label="Code de réunion" />
      <v-btn type="submit" variant="tonal" :disabled="!joinCode.trim()">Rejoindre</v-btn>
    </form>
    <p v-if="meetings.error.value" class="text-error text-body-2" role="alert">{{ meetings.error.value }}</p>

    <v-tabs v-model="tab" density="comfortable" class="mb-4">
      <v-tab value="upcoming" :prepend-icon="mdiCalendarArrowRight">À venir</v-tab>
      <v-tab value="past" :prepend-icon="mdiCalendarBlank">Passées</v-tab>
      <v-tab value="calendar" :prepend-icon="mdiCalendarMonthOutline">Calendrier</v-tab>
    </v-tabs>

    <MeetingCalendar
      v-if="tab === 'calendar'" v-model:view="calView" v-model:anchor="calAnchor" :items="calItems" :time-zone="tz"
      class="mb-6" @open="fromCalendar" @slot="planAt"
    />

    <v-alert v-if="error" type="error" density="compact" class="mb-4" closable @click:close="error = null">{{ error }}</v-alert>
    <div v-if="tab !== 'calendar' && loading && !items.length" class="zk-meet__skel" aria-busy="true"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-two-line" /></div>

    <EmptyState v-else-if="tab !== 'calendar' && !items.length && !error" :icon="mdiCalendarBlank" :title="tab === 'upcoming' ? 'Aucune réunion à venir' : 'Aucune réunion passée'" :text="tab === 'upcoming' ? 'Planifiez une réunion pour inviter vos collègues : ils reçoivent un e-mail avec l\'invitation d\'agenda.' : 'Les réunions terminées ou annulées apparaîtront ici, avec leurs enregistrements.'">
      <v-btn v-if="tab === 'upcoming'" color="primary" variant="flat" :prepend-icon="mdiCalendarPlus" @click="plan">Planifier une réunion</v-btn>
    </EmptyState>

    <template v-if="tab !== 'calendar'">
    <section v-for="g in groups" :key="g.day" class="zk-meet__day">
      <h2>{{ g.day }}</h2>
      <article v-for="m in g.list" :key="m.id" class="zk-meet__card" :class="{ 'is-cancelled': m.cancelledAt }">
        <div class="zk-meet__time">
          <strong>{{ range(m) || '—' }}</strong>
          <small v-if="tab === 'upcoming'">{{ startsIn(m) }}</small>
        </div>
        <div class="zk-meet__main">
          <h3>
            {{ m.title ?? 'Réunion' }}
            <v-chip v-if="m.cancelledAt" size="x-small" color="error" variant="tonal" class="ml-2">Annulée</v-chip>
            <v-chip v-else-if="m.endedAt" size="x-small" variant="tonal" class="ml-2">Terminée</v-chip>
            <v-chip v-if="m.seriesId" size="x-small" variant="tonal" :prepend-icon="mdiRepeat" class="ml-2">Série</v-chip>
          </h3>
          <p v-if="m.description" class="zk-meet__desc">{{ m.description }}</p>
          <p class="zk-meet__meta">
            <span>{{ m.mine ? 'Vous organisez' : `Organisée par ${m.creatorName}` }}</span>
            <span v-if="m.groupName" class="zk-meet__room" data-test="group-chip">Groupe : {{ m.groupName }}</span>
          <span v-for="b in m.bookings ?? []" :key="b.id" class="zk-meet__room" data-test="booking"><v-icon :icon="mdiDoorOpen" size="14" /> {{ b.name }}<v-chip size="x-small" variant="tonal" class="ml-1" :color="b.status === 'accepted' ? 'success' : b.status === 'pending' ? 'warning' : 'error'" :title="b.autoAction === 'replaced' ? `Remplace ${b.replacedName}` : (b.reason ?? undefined)">{{ b.autoAction === 'released' ? 'Libérée' : b.autoAction === 'replaced' ? 'Remplaçante' : b.status === 'accepted' ? 'Réservée' : b.status === 'pending' ? 'En attente' : 'Refusée' }}</v-chip></span>
            <span v-if="m.invitees.length"><v-icon :icon="mdiAccountMultipleOutline" size="14" /> {{ m.invitees.length }} invité{{ m.invitees.length > 1 ? 's' : '' }}<template v-if="m.mine"> · {{ rsvpCount(m, 'yes') }} oui, {{ rsvpCount(m, 'maybe') }} peut-être, {{ rsvpCount(m, 'no') }} non</template></span>
          </p>
          <div v-if="tab === 'upcoming' && m.myRsvp !== null && !m.mine" class="zk-meet__rsvp" role="group" aria-label="Votre réponse">
            <span>Participez-vous ?</span>
            <button v-for="[v, label] in RSVP" :key="v" type="button" :class="{ on: m.myRsvp === v }" :aria-pressed="m.myRsvp === v" :disabled="busy === m.id" @click="rsvp(m, v)">{{ label }}</button>
          </div>
        </div>
        <div class="zk-meet__side">
          <v-btn v-if="tab === 'upcoming' && joinable(m)" color="success" variant="flat" :prepend-icon="mdiVideoOutline" :to="`/appel/${orgId}/${m.code}`">{{ m.mine ? 'Démarrer' : 'Rejoindre' }}</v-btn>
          <v-btn v-else-if="tab === 'upcoming'" variant="tonal" :to="`/appel/${orgId}/${m.code}`">Salle d'attente</v-btn>
          <v-btn v-if="m.recordings" variant="tonal" :prepend-icon="mdiRecordCircleOutline" @click="recordings(m)">{{ m.recordings }} enreg.</v-btn>
          <v-menu v-if="tab === 'upcoming'" location="bottom end">
            <template #activator="{ props }"><v-btn v-bind="props" :icon="mdiDotsVertical" variant="text" size="small" aria-label="Actions" /></template>
            <v-list density="compact">
              <v-list-item :prepend-icon="copied === m.id ? mdiCheck : mdiContentCopy" :title="copied === m.id ? 'Lien copié' : 'Copier le lien'" @click="copy(m)" />
              <v-list-item :prepend-icon="mdiCalendarExport" title="Ajouter à mon agenda (.ics)" :href="`/api/orgs/${orgId}/calls/${m.id}/ics`" />
              <template v-if="m.mine">
                <v-list-item :prepend-icon="mdiPencilOutline" title="Modifier" @click="edit(m)" />
                <v-list-item :prepend-icon="mdiCloseCircleOutline" title="Annuler la réunion" base-color="error" @click="askCancel(m)" />
              </template>
            </v-list>
          </v-menu>
        </div>
      </article>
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
.zk-meet { max-width: 920px; margin: 0 auto; padding: 24px 20px 48px;
  &__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; h1 { font-size: 1.6rem; font-weight: 700; } p { margin: 4px 0 0; opacity: 0.65; } }
  &__actions { display: flex; gap: 8px; flex-wrap: wrap; }
  &__join { display: flex; gap: 10px; margin-bottom: 18px; max-width: 560px; }
  &__day { margin-bottom: 20px; h2 { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.6; margin: 0 0 8px; font-weight: 600; } }
  &__card { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 14px 16px; margin-bottom: 8px; border-radius: 14px; border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); background: rgb(var(--v-theme-surface)); &.is-cancelled { opacity: 0.6; h3 { text-decoration: line-through; } } }
  &__time { display: flex; flex-direction: column; font-variant-numeric: tabular-nums; small { opacity: 0.65; margin-top: 2px; } }
  &__main { min-width: 0; h3 { font-size: 1rem; font-weight: 600; display: flex; align-items: center; flex-wrap: wrap; } }
  &__desc { margin: 4px 0 0; font-size: 0.85rem; opacity: 0.75; white-space: pre-line; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  &__insight { margin: 2px 0 0; font-size: 0.82rem; opacity: 0.7; }
  &__meta { margin: 6px 0 0; display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 0.8rem; opacity: 0.65; span { display: inline-flex; align-items: center; gap: 4px; } }
  &__rsvp { margin-top: 10px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; span { font-size: 0.8rem; opacity: 0.65; margin-right: 4px; } button { border: 1px solid rgba(var(--v-border-color), 0.3); background: transparent; border-radius: 16px; padding: 3px 12px; font-size: 0.8rem; cursor: pointer; color: inherit; &:hover:not(:disabled) { background: rgba(var(--v-theme-primary), 0.08); } &.on { background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); border-color: transparent; } } }
  &__side { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
}
@media (max-width: 720px) { .zk-meet__card { grid-template-columns: 1fr; gap: 8px; } .zk-meet__time { flex-direction: row; gap: 10px; align-items: baseline; } .zk-meet__side { justify-content: flex-start; } }
</style>
