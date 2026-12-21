<script setup lang="ts">
import { mdiMagnify, mdiCalendarClock, mdiRepeat, mdiDoorOpen, mdiAlertOutline } from '@mdi/js'
import { MAX_RESOURCES_PER_MEETING } from '../../shared/utils/bookings'
import { BUFFER_LABEL, applyBuffer, type BufferMode } from '../../shared/utils/calendar-settings'
import { DEFAULT_TIMEZONE, cityOf, zonedParts, zonedToDate } from '../../shared/utils/timezone'
import { MAX_OCCURRENCES, recurrenceText, type Freq, type Rule } from '../../shared/utils/recurrence'
import { addDays, weekdayIndex } from '../../shared/utils/calendar'

// Planifier une réunion (éventuellement récurrente), ou modifier une réunion planifiée (prop `meeting`).
// Une réunion d'une série se modifie pour « cette réunion » (date, heure, titre) ou pour « toute la série » (titre, durée, heure, invités).
export interface MeetingItem {
  id: string, code: string, title: string | null, description: string | null, scheduledAt: string | null, durationMin: number | null
  conversationId: string | null, cancelledAt: string | null, endedAt: string | null, creatorName: string, mine: boolean
  invitees: { id: string, displayName: string, rsvp: string }[], myRsvp: string | null, recordings: number
  seriesId?: string | null, detached?: boolean
  groupId?: string | null, groupName?: string | null
  bookings?: BookingItem[]
}
export interface BookingItem { id: string, resourceId: string | null, name: string, status: 'pending' | 'accepted' | 'declined', reason: string | null, autoAction?: 'released' | 'replaced' | null, replacedName?: string | null }
interface RoomItem { id: string, name: string, autoName: string, capacity: number, buildingCode: string, floorName: string, autoAccept: 'conflict_free' | 'all' | 'manual', features: { id: string, name: string }[], userDescription: string | null }
interface OrgMember { id: string, displayName: string, email: string }

// `initial` : créneau choisi dans le calendrier (date « AAAA-MM-JJ » et heure « HH:mm », fuseau de l'utilisateur).
const props = defineProps<{ meeting?: MeetingItem | null, initial?: { date: string, time: string } | null }>()
const open = defineModel<boolean>({ default: false })
const emit = defineEmits<{ saved: [notes: string[]] }>()
const session = useSession()

const members = ref<OrgMember[]>([])
const search = ref('')
const title = ref('')
const description = ref('')
const date = ref('')
const time = ref('')
const duration = ref(60)
const invitees = ref<string[]>([])
const busy = ref(false)
const error = ref<string | null>(null)
const fieldError = ref<string | null>(null)
const scope = ref<'occurrence' | 'series'>('occurrence')

// Répétition (création seulement).
const repeat = ref(false)
const freq = ref<Freq>('weekly')
const interval = ref(1)
const weekdays = ref<number[]>([])
const endMode = ref<'count' | 'until'>('count')
const count = ref(4)
const until = ref('')

const BASE_DURATIONS = [15, 30, 45, 60, 90, 120, 180]
// Réglages d'agenda : durée par défaut de l'organisation et marge de la personne.
const orgDuration = ref(60)
// Agenda de groupe : seuls ceux où l'on peut ajouter une réunion sont proposés.
const groupChoices = ref<{ id: string, name: string }[]>([])
const groupId = ref<string | null>(null)
const groupInitial = ref<string | null>(null)
const margin = ref<BufferMode>('none')
const useMargin = ref(true)
const DURATIONS = computed(() => [...new Set([...BASE_DURATIONS, orgDuration.value])].sort((a, b) => a - b))
const marginApplied = computed(() => (editing.value || seriesScope.value || !startDate.value ? null : applyBuffer(startDate.value, duration.value, margin.value)))
const marginActive = computed(() => !!marginApplied.value && useMargin.value && margin.value !== 'none' && duration.value >= 30)
const marginHint = computed(() => {
  const a = marginApplied.value
  if (!a || !marginActive.value) return ''
  const end = new Date(a.start.getTime() + a.durationMin * 60_000)
  return `Réunion de ${hourOf(a.start.toISOString())} à ${hourOf(end.toISOString())}`
})
const FREQS: { title: string, value: Freq }[] = [
  { title: 'jour(s)', value: 'daily' },
  { title: 'semaine(s)', value: 'weekly' },
  { title: 'mois', value: 'monthly' },
]
// Lundi = 0, comme dans shared/utils/calendar.ts.
const DAYS = [
  { value: 0, short: 'Lu', long: 'lundi' }, { value: 1, short: 'Ma', long: 'mardi' }, { value: 2, short: 'Me', long: 'mercredi' },
  { value: 3, short: 'Je', long: 'jeudi' }, { value: 4, short: 'Ve', long: 'vendredi' }, { value: 5, short: 'Sa', long: 'samedi' },
  { value: 6, short: 'Di', long: 'dimanche' },
]
// Date et heure saisies sont celles du fuseau de l'utilisateur (et non celui du navigateur).
const tz = computed(() => session.user.value?.timezone ?? DEFAULT_TIMEZONE)

const editing = computed(() => !!props.meeting)
const inSeries = computed(() => !!props.meeting?.seriesId)
const seriesScope = computed(() => inSeries.value && scope.value === 'series')
const others = computed(() => members.value.filter(m => m.id !== session.user.value?.id))
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? others.value.filter(m => m.displayName.toLowerCase().includes(q) || m.email.includes(q)) : others.value
})
const startDate = computed(() => (date.value && time.value ? zonedToDate(date.value, time.value, tz.value) : null))
const inPast = computed(() => !seriesScope.value && !!startDate.value && startDate.value.getTime() < Date.now() - 5 * 60_000)
const minDate = computed(() => zonedParts(new Date(), tz.value).date)

// Disponibilité des invités au créneau choisi : seules leurs réunions planifiées comptent (aucun titre n'est affiché).
const occupied = ref<{ userId: string, start: string, end: string }[]>([])
const hiddenAgendas = ref<string[]>([])
const availChecked = ref(false)
let availTimer: ReturnType<typeof setTimeout> | undefined
let availSeq = 0
const hourOf = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz.value, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
const busyInvitees = computed(() => {
  const names = new Map(members.value.map(m => [m.id, m.displayName]))
  return invitees.value
    .map(id => ({ id, name: names.get(id) ?? 'Invité', slots: occupied.value.filter(b => b.userId === id) }))
    .filter(x => x.slots.length)
})
async function checkAvailability() {
  const seq = ++availSeq
  const orgId = session.currentOrg.value?.id
  if (!orgId || !open.value || seriesScope.value || !startDate.value || !invitees.value.length) {
    occupied.value = []
    availChecked.value = false
    return
  }
  const s = startDate.value
  const qs = new URLSearchParams({
    from: s.toISOString(), to: new Date(s.getTime() + duration.value * 60_000).toISOString(), userIds: invitees.value.join(','),
  })
  if (props.meeting) qs.set('exclude', props.meeting.id)
  const r = await api<{ busy: typeof occupied.value, hidden?: string[] }>(`/api/orgs/${orgId}/availability?${qs}`).catch(() => null)
  if (seq !== availSeq) return // une réponse plus récente est arrivée entre-temps
  occupied.value = r?.busy ?? []
  hiddenAgendas.value = r?.hidden ?? []
  availChecked.value = !!r
}
// Salles et ressources : le catalogue de l'organisation, et ce qui est déjà pris au créneau choisi (informatif : la décision se prend à la réservation).
const rooms = ref<RoomItem[]>([])
const resourceIds = ref<string[]>([])
const roomBusy = ref<string[]>([])
const roomPending = ref<string[]>([])
const roomSearch = ref('')
let roomSeq = 0
// Salles suggérées d'après les lieux de travail déclarés ce jour-là (bâtiment le plus fréquenté d'abord).
const suggested = ref<string[]>([])
const filteredRooms = computed(() => {
  const q = roomSearch.value.trim().toLowerCase()
  const list = q ? rooms.value.filter(r => r.autoName.toLowerCase().includes(q)) : rooms.value
  if (!suggested.value.length) return list
  const rank = (id: string) => { const i = suggested.value.indexOf(id); return i < 0 ? Infinity : i }
  return [...list].sort((a, b) => rank(a.id) - rank(b.id))
})
const participants = computed(() => invitees.value.length + 1)
const tooSmall = computed(() => rooms.value.filter(r => resourceIds.value.includes(r.id) && r.capacity < participants.value))
const existingBooking = (id: string) => props.meeting?.bookings?.find(b => b.resourceId === id)
const bookingBadge = (b?: BookingItem) => (b?.status === 'pending' ? 'En attente' : b?.status === 'declined' ? 'Refusée' : b ? 'Réservée' : '')
async function checkRooms() {
  const seq = ++roomSeq
  const orgId = session.currentOrg.value?.id
  if (!orgId || !open.value || seriesScope.value || !startDate.value || !rooms.value.length) { roomBusy.value = []; roomPending.value = []; return }
  const qs = new URLSearchParams({ start: startDate.value.toISOString(), durationMin: String(duration.value) })
  if (props.meeting) qs.set('ignoreCallId', props.meeting.id)
  const r = await api<{ busy: string[], pending: string[] }>(`/api/orgs/${orgId}/resources/availability?${qs}`).catch(() => null)
  if (seq !== roomSeq) return
  roomBusy.value = r?.busy ?? []
  roomPending.value = r?.pending ?? []
  const sg = await api<{ resourceIds: string[] }>(`/api/orgs/${orgId}/resources/suggestions?day=${date.value}&userIds=${invitees.value.join(',')}`).catch(() => null)
  if (seq === roomSeq) suggested.value = sg?.resourceIds ?? []
}
watch([startDate, duration, () => invitees.value.join(','), seriesScope, open], () => {
  clearTimeout(availTimer)
  availTimer = setTimeout(() => { checkAvailability(); checkRooms() }, 300)
})

const rule = computed<Rule>(() => {
  const r: Rule = { freq: freq.value, interval: Math.min(12, Math.max(1, Number(interval.value) || 1)) }
  if (freq.value === 'weekly') r.weekdays = weekdays.value.length ? [...weekdays.value].sort((a, b) => a - b) : [weekdayIndex(date.value)]
  if (endMode.value === 'until') r.until = until.value
  else r.count = Math.min(MAX_OCCURRENCES, Math.max(2, Number(count.value) || 2))
  return r
})
const preview = computed(() => (repeat.value && date.value && time.value ? recurrenceText(rule.value, time.value.slice(0, 5), date.value) : ''))

watch(open, async (v) => {
  if (!v) return
  error.value = null
  fieldError.value = null
  search.value = ''
  scope.value = 'occurrence'
  const m = props.meeting
  if (m) {
    const p = zonedParts(new Date(m.scheduledAt!), tz.value)
    title.value = m.title ?? ''
    description.value = m.description ?? ''
    date.value = p.date
    time.value = p.time
    duration.value = m.durationMin ?? 60
    invitees.value = m.invitees.map(i => i.id)
  } else {
    // Créneau du calendrier, sinon la prochaine demi-heure ronde.
    const p = props.initial ?? zonedParts(new Date(Math.ceil((Date.now() + 15 * 60_000) / 1_800_000) * 1_800_000), tz.value)
    title.value = ''
    description.value = ''
    date.value = p.date
    time.value = p.time
    duration.value = orgDuration.value
    invitees.value = []
  }
  repeat.value = false
  freq.value = 'weekly'
  interval.value = 1
  weekdays.value = [weekdayIndex(date.value)]
  endMode.value = 'count'
  count.value = 4
  until.value = addDays(date.value, 28)
  resourceIds.value = (m?.bookings ?? []).map(b => b.resourceId).filter((x): x is string => !!x)
  roomSearch.value = ''
  groupId.value = m?.groupId ?? null
  groupInitial.value = groupId.value
  const orgId = session.currentOrg.value?.id
  if (orgId && !members.value.length) members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`).catch(() => [])
  if (orgId) rooms.value = await api<RoomItem[]>(`/api/orgs/${orgId}/resources`).catch(() => [])
  if (orgId) groupChoices.value = (await api<{ id: string, name: string, canAdd: boolean }[]>(`/api/orgs/${orgId}/groups`).catch(() => [])).filter(g => g.canAdd || g.id === groupId.value)
  if (orgId && !m) {
    const cs = await api<{ defaultDurationMin: number, me: { margin: BufferMode } }>(`/api/orgs/${orgId}/calendar-settings`).catch(() => null)
    if (cs) { orgDuration.value = cs.defaultDurationMin; margin.value = cs.me.margin; duration.value = cs.defaultDurationMin; useMargin.value = true }
  }
  checkRooms()
}, { immediate: true }) // immédiat : la boîte peut être montée déjà ouverte (lien ?planifier=1, palette de commandes)

function toggleRoom(id: string) {
  if (resourceIds.value.includes(id)) resourceIds.value = resourceIds.value.filter(x => x !== id)
  else if (resourceIds.value.length < MAX_RESOURCES_PER_MEETING) resourceIds.value = [...resourceIds.value, id]
}
function toggle(id: string) {
  invitees.value = invitees.value.includes(id) ? invitees.value.filter(x => x !== id) : [...invitees.value, id]
}

// Au moins un jour reste coché.
function toggleDay(d: number) {
  if (weekdays.value.includes(d)) {
    if (weekdays.value.length > 1) weekdays.value = weekdays.value.filter(x => x !== d)
  } else {
    weekdays.value = [...weekdays.value, d]
  }
}

// Après une modification : ce qui n'est pas simplement « réservé » est dit à l'organisateur.
function bookingNotes(list: BookingItem[]) {
  const out: string[] = []
  for (const b of list) {
    if (b.autoAction === 'replaced') out.push(`${b.replacedName} était prise : ${b.name} a été réservée à la place.`)
    else if (b.status === 'pending') out.push(`${b.name} : en attente de l'accord d'un gestionnaire.`)
    else if (b.status === 'declined') out.push(`${b.name} : refusée. ${b.reason ?? ''}`.trim())
  }
  return out
}

async function submit() {
  const orgId = session.currentOrg.value?.id
  if (!orgId || busy.value) return
  error.value = fieldError.value = null
  if (!title.value.trim()) { fieldError.value = 'Donnez un titre à la réunion.'; return }
  if (!seriesScope.value) {
    if (!startDate.value) { fieldError.value = 'Choisissez la date et l\'heure.'; return }
    if (inPast.value) { fieldError.value = 'Cette date est déjà passée.'; return }
    if (repeat.value && !editing.value && endMode.value === 'until' && until.value < date.value) {
      fieldError.value = 'La dernière date doit être après la première réunion.'
      return
    }
  }
  busy.value = true
  try {
    const m = props.meeting
    const notes: string[] = []
    if (m && seriesScope.value) {
      // Toute la série : titre, durée, heure et invités des réunions à venir.
      await api(`/api/orgs/${orgId}/series/${m.seriesId}`, {
        method: 'PATCH',
        body: {
          title: title.value.trim(), durationMin: duration.value, time: time.value.slice(0, 5),
          description: description.value.trim() || null, inviteeIds: invitees.value, resourceIds: resourceIds.value,
          ...(groupId.value !== groupInitial.value ? { groupId: groupId.value } : {}),
        },
      })
    } else if (m) {
      // Une réunion : date et détails ; les invités d'une occurrence se gèrent pour toute la série.
      const body = {
        title: title.value.trim(), scheduledAt: startDate.value!.toISOString(), durationMin: duration.value,
        description: description.value.trim() || null,
        ...(m.seriesId ? {} : { inviteeIds: invitees.value }),
        resourceIds: resourceIds.value,
        ...(groupId.value !== groupInitial.value ? { groupId: groupId.value } : {}),
      }
      const out = await api<{ bookings?: BookingItem[] }>(`/api/orgs/${orgId}/calls/${m.id}`, { method: 'PATCH', body })
      notes.push(...bookingNotes(out.bookings ?? []))
    } else {
      const body = {
        title: title.value.trim(), scheduledAt: (marginActive.value ? marginApplied.value!.start : startDate.value!).toISOString(), durationMin: marginActive.value ? marginApplied.value!.durationMin : duration.value,
        inviteeIds: invitees.value, description: description.value.trim() || undefined,
        ...(repeat.value ? { recurrence: rule.value } : {}),
        ...(resourceIds.value.length ? { resourceIds: resourceIds.value } : {}),
        ...(groupId.value ? { groupId: groupId.value } : {}),
      }
      const out = await api<{ bookings?: { name: string, outcomes: { status: string, reason: string | null, replacedBy?: string }[] }[] }>(`/api/orgs/${orgId}/calls`, { method: 'POST', body })
      for (const b of out.bookings ?? []) {
        const swapped = b.outcomes.filter(o => o.replacedBy)
        if (swapped.length) notes.push(`${b.name} était prise : ${[...new Set(swapped.map(o => o.replacedBy))].join(', ')} a été réservée à la place${swapped.length > 1 ? ` (${swapped.length} dates)` : ''}.`)
        const declined = b.outcomes.filter(o => o.status === 'declined' && !o.replacedBy).length
        const pending = b.outcomes.filter(o => o.status === 'pending').length
        if (declined) notes.push(`${b.name} : refusée${b.outcomes.length > 1 ? ` pour ${declined} date(s) sur ${b.outcomes.length}` : ''}. ${b.outcomes.find(o => o.reason)?.reason ?? ''}`.trim())
        else if (pending) notes.push(`${b.name} : en attente de l'accord d'un gestionnaire.`)
      }
    }
    open.value = false
    emit('saved', notes)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <v-dialog v-model="open" max-width="560" scrollable>
    <v-card :title="editing ? (inSeries ? 'Modifier la réunion récurrente' : 'Modifier la réunion') : 'Planifier une réunion'" :prepend-icon="inSeries ? mdiRepeat : mdiCalendarClock">
      <v-card-text class="px-6">
        <v-alert v-if="error" type="error" density="compact" class="mb-4" role="alert">{{ error }}</v-alert>
        <form id="zk-schedule" @submit.prevent="submit">
          <div v-if="inSeries" class="zk-sched__scope">
            <v-btn-toggle v-model="scope" mandatory divided variant="outlined" density="comfortable" color="primary" aria-label="Portée de la modification">
              <v-btn value="occurrence">Cette réunion</v-btn>
              <v-btn value="series">Toute la série</v-btn>
            </v-btn-toggle>
            <p class="zk-sched__hint mt-2">
              {{ seriesScope
                ? 'Le titre, la durée, l\'heure et les invités changent pour toutes les réunions à venir de la série. Les dates et la règle de répétition ne changent pas.'
                : 'Seule cette date change. Elle reste liée à la série, sauf si vous la déplacez.' }}
            </p>
          </div>
          <v-text-field v-model="title" label="Titre" maxlength="80" variant="outlined" density="comfortable" autofocus :error-messages="fieldError && !title.trim() ? fieldError : undefined" />
          <div class="zk-sched__when" :class="{ 'zk-sched__when--two': seriesScope }">
            <v-text-field v-if="!seriesScope" v-model="date" type="date" label="Date" :min="minDate" variant="outlined" density="comfortable" :error="inPast" />
            <v-text-field v-model="time" type="time" label="Heure" variant="outlined" density="comfortable" :error="inPast" :hint="`Heure de ${cityOf(tz)}`" persistent-hint />
            <v-select v-model="duration" :items="DURATIONS.map(d => ({ title: d >= 60 ? `${d / 60 >= 1 && d % 60 === 0 ? d / 60 + ' h' : Math.floor(d / 60) + ' h ' + d % 60}` : `${d} min`, value: d }))" label="Durée" variant="outlined" density="comfortable" />
          </div>
          <p v-if="inPast" class="zk-sched__warn">Cette date est déjà passée.</p>
          <div v-if="marginApplied && margin !== 'none' && duration >= 30" class="zk-sched__margin" data-test="margin">
            <v-switch v-model="useMargin" color="primary" density="compact" hide-details :label="`${BUFFER_LABEL[margin]}`" />
            <small v-if="marginHint">{{ marginHint }}</small>
          </div>
          <v-textarea v-model="description" label="Description (facultatif)" maxlength="2000" rows="2" auto-grow variant="outlined" density="comfortable" />

          <template v-if="!editing">
            <v-switch v-model="repeat" color="primary" density="comfortable" hide-details inset label="Répéter cette réunion" class="zk-sched__switch" />
            <div v-if="repeat" class="zk-sched__rule">
              <div class="zk-sched__row">
                <span class="zk-sched__every">Tous les</span>
                <v-text-field :model-value="interval" type="number" min="1" max="12" aria-label="Intervalle" variant="outlined" density="compact" hide-details class="zk-sched__num" @update:model-value="v => (interval = Number(v))" />
                <v-select v-model="freq" :items="FREQS" aria-label="Fréquence" variant="outlined" density="compact" hide-details class="zk-sched__unit" />
              </div>
              <div v-if="freq === 'weekly'" class="zk-sched__days" role="group" aria-label="Jours de la semaine">
                <v-btn v-for="d in DAYS" :key="d.value" size="small" :variant="weekdays.includes(d.value) ? 'flat' : 'tonal'" :color="weekdays.includes(d.value) ? 'primary' : undefined" :aria-label="d.long" :aria-pressed="weekdays.includes(d.value)" @click="toggleDay(d.value)">{{ d.short }}</v-btn>
              </div>
              <div class="zk-sched__row">
                <v-btn-toggle v-model="endMode" mandatory divided variant="outlined" density="compact" color="primary" aria-label="Fin de la répétition">
                  <v-btn value="count">Nombre</v-btn>
                  <v-btn value="until">Jusqu'au</v-btn>
                </v-btn-toggle>
                <v-text-field v-if="endMode === 'count'" :model-value="count" type="number" min="2" :max="MAX_OCCURRENCES" aria-label="Nombre de réunions" variant="outlined" density="compact" hide-details class="zk-sched__num" @update:model-value="v => (count = Number(v))" />
                <v-text-field v-else v-model="until" type="date" :min="date" aria-label="Dernière date" variant="outlined" density="compact" hide-details class="zk-sched__until" />
              </div>
              <p class="zk-sched__preview" aria-live="polite">{{ preview }}</p>
            </div>
          </template>

          <v-select v-if="groupChoices.length" v-model="groupId" :items="groupChoices" item-title="name" item-value="id" label="Agenda de groupe" clearable density="compact" variant="outlined" hide-details class="mb-3" data-test="group-select" />
          <h3 class="zk-sched__h">Invités <small>({{ invitees.length }})</small></h3>
          <p class="zk-sched__hint">Chaque invité reçoit un e-mail avec l'invitation à ajouter à son agenda, puis un rappel 15 minutes avant.</p>
          <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher un membre" variant="outlined" density="compact" hide-details class="mb-2" />
          <ul class="zk-sched__list">
            <li v-for="m in filtered" :key="m.id">
              <v-checkbox-btn :model-value="invitees.includes(m.id)" :aria-label="`Inviter ${m.displayName}`" @update:model-value="toggle(m.id)" />
              <UserAvatar :id="m.id" :name="m.displayName" :size="28" />
              <span class="flex-1-1 text-truncate">{{ m.displayName }}</span>
            </li>
            <li v-if="!filtered.length" class="zk-sched__none">Aucun membre à inviter.</li>
          </ul>
          <template v-if="availChecked && !seriesScope && invitees.length">
            <p v-if="hiddenAgendas.length" class="zk-sched__avail" data-test="hidden-agendas">{{ hiddenAgendas.length }} invité(s) ne partage(nt) pas leur agenda : leur disponibilité est inconnue.</p>
            <p class="zk-sched__avail" aria-live="polite">
              {{ busyInvitees.length ? `${busyInvitees.length} invité(s) occupé(s) à ce créneau.` : 'Tous les invités sont libres à ce créneau.' }}
            </p>
            <ul v-if="busyInvitees.length" class="zk-sched__busy">
              <li v-for="b in busyInvitees" :key="b.id">
                <strong>{{ b.name }}</strong> : occupé {{ b.slots.map(s => `de ${hourOf(s.start)} à ${hourOf(s.end)}`).join(', ') }}
              </li>
            </ul>
          </template>
          <template v-if="rooms.length">
            <h3 class="zk-sched__h"><v-icon :icon="mdiDoorOpen" size="16" class="mr-1" />Salles et ressources <small>({{ resourceIds.length }})</small></h3>
            <p class="zk-sched__hint">
              {{ seriesScope ? 'Appliqué à toutes les réunions à venir de la série.' : 'Chaque ressource accepte ou refuse selon ses propres règles : sans conflit, ou après l\'accord d\'un gestionnaire.' }}
            </p>
            <v-text-field v-if="rooms.length > 6" v-model="roomSearch" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher une salle" variant="outlined" density="compact" hide-details class="mb-2" />
            <ul class="zk-sched__list" data-test="room-list">
              <li v-for="r in filteredRooms" :key="r.id">
                <v-checkbox-btn :model-value="resourceIds.includes(r.id)" :aria-label="`Réserver ${r.autoName}`" @update:model-value="toggleRoom(r.id)" />
                <span class="flex-1-1 text-truncate">{{ r.autoName }}</span>
                <v-chip v-if="existingBooking(r.id)" size="x-small" :color="existingBooking(r.id)!.status === 'declined' ? 'error' : existingBooking(r.id)!.status === 'pending' ? 'warning' : 'success'" variant="tonal">{{ bookingBadge(existingBooking(r.id)) }}</v-chip>
                <v-chip v-else-if="!seriesScope && roomBusy.includes(r.id)" size="x-small" color="error" variant="tonal">Occupée</v-chip>
                <v-chip v-else-if="!seriesScope && roomPending.includes(r.id)" size="x-small" color="warning" variant="tonal">Demandée</v-chip>
                <v-chip v-else-if="suggested.includes(r.id)" size="x-small" color="primary" variant="tonal" data-test="suggested">Suggérée</v-chip>
                <v-chip v-else-if="r.autoAccept === 'manual'" size="x-small" variant="tonal">Sur approbation</v-chip>
              </li>
              <li v-if="!filteredRooms.length" class="zk-sched__none">Aucune ressource.</li>
            </ul>
            <p v-for="r in tooSmall" :key="r.id" class="zk-sched__warn zk-sched__warn--inline"><v-icon :icon="mdiAlertOutline" size="14" /> {{ r.name }} : {{ r.capacity }} places pour {{ participants }} participant(s).</p>
          </template>
        </form>
      </v-card-text>
      <v-card-actions class="px-6 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="open = false">Annuler</v-btn>
        <v-btn type="submit" form="zk-schedule" color="primary" variant="flat" :loading="busy">{{ editing ? 'Enregistrer' : repeat ? 'Planifier la série' : 'Planifier' }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-sched {
  &__scope { margin-bottom: 14px; }
  &__when { display: grid; grid-template-columns: 1.3fr 1fr 1fr; gap: 10px; @media (max-width: 520px) { grid-template-columns: 1fr 1fr; } &--two { grid-template-columns: 1fr 1fr; } }
  &__warn { color: rgb(var(--v-theme-error)); font-size: 0.8rem; margin: -10px 0 10px; }
  &__switch { margin: 4px 0 6px; }
  &__rule { border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); border-radius: 12px; padding: 12px; margin-bottom: 14px; display: grid; gap: 10px; }
  &__row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  &__every { font-size: 0.9rem; }
  &__num { max-width: 88px; }
  &__unit { min-width: 150px; max-width: 180px; }
  &__until { max-width: 200px; }
  &__days { display: flex; gap: 6px; flex-wrap: wrap; }
  &__preview { font-size: 0.85rem; margin: 0; opacity: 0.8; }
  &__h { font-size: 0.95rem; font-weight: 600; margin: 4px 0 2px; small { font-weight: 400; opacity: 0.6; } }
  &__hint { font-size: 0.8rem; opacity: 0.65; margin: 0 0 10px; }
  &__list { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow-y: auto; li { display: flex; align-items: center; gap: 8px; padding: 2px 0; } }
  &__list li span.flex-1-1 { text-align: left; }
  &__none { opacity: 0.6; font-size: 0.85rem; padding: 8px 4px; }
  &__avail { font-size: 0.85rem; margin: 10px 0 2px; }
  &__margin { margin: -6px 0 10px; small { opacity: 0.7; margin-left: 46px; } }
  &__warn--inline { margin: 6px 0 0; }
  &__busy { font-size: 0.82rem; margin: 0 0 4px; padding-left: 18px; opacity: 0.85; }
}
</style>
