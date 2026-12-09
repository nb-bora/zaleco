<script setup lang="ts">
import { mdiMagnify, mdiCalendarClock } from '@mdi/js'
import { DEFAULT_TIMEZONE, cityOf, zonedParts, zonedToDate } from '../../shared/utils/timezone'

// Planifier une réunion, ou modifier une réunion planifiée (prop `meeting`).
export interface MeetingItem {
  id: string, code: string, title: string | null, description: string | null, scheduledAt: string | null, durationMin: number | null
  conversationId: string | null, cancelledAt: string | null, endedAt: string | null, creatorName: string, mine: boolean
  invitees: { id: string, displayName: string, rsvp: string }[], myRsvp: string | null, recordings: number
}
interface OrgMember { id: string, displayName: string, email: string }

// `initial` : créneau choisi dans le calendrier (date « AAAA-MM-JJ » et heure « HH:mm », fuseau de l'utilisateur).
const props = defineProps<{ meeting?: MeetingItem | null, initial?: { date: string, time: string } | null }>()
const open = defineModel<boolean>({ default: false })
const emit = defineEmits<{ saved: [] }>()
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

const DURATIONS = [15, 30, 45, 60, 90, 120, 180]
// Date et heure saisies sont celles du fuseau de l'utilisateur (et non celui du navigateur).
const tz = computed(() => session.user.value?.timezone ?? DEFAULT_TIMEZONE)

const editing = computed(() => !!props.meeting)
const others = computed(() => members.value.filter(m => m.id !== session.user.value?.id))
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? others.value.filter(m => m.displayName.toLowerCase().includes(q) || m.email.includes(q)) : others.value
})
const startDate = computed(() => (date.value && time.value ? zonedToDate(date.value, time.value, tz.value) : null))
const inPast = computed(() => !!startDate.value && startDate.value.getTime() < Date.now() - 5 * 60_000)
const minDate = computed(() => zonedParts(new Date(), tz.value).date)

watch(open, async (v) => {
  if (!v) return
  error.value = null
  fieldError.value = null
  search.value = ''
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
    duration.value = 60
    invitees.value = []
  }
  const orgId = session.currentOrg.value?.id
  if (orgId && !members.value.length) members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`).catch(() => [])
})

function toggle(id: string) {
  invitees.value = invitees.value.includes(id) ? invitees.value.filter(x => x !== id) : [...invitees.value, id]
}

async function submit() {
  const orgId = session.currentOrg.value?.id
  if (!orgId || busy.value) return
  error.value = fieldError.value = null
  if (!title.value.trim()) { fieldError.value = 'Donnez un titre à la réunion.'; return }
  if (!startDate.value) { fieldError.value = 'Choisissez la date et l\'heure.'; return }
  if (inPast.value) { fieldError.value = 'Cette date est déjà passée.'; return }
  busy.value = true
  try {
    const body = {
      title: title.value.trim(), scheduledAt: startDate.value.toISOString(), durationMin: duration.value,
      inviteeIds: invitees.value, description: description.value.trim() || (editing.value ? null : undefined),
    }
    if (props.meeting) await api(`/api/orgs/${orgId}/calls/${props.meeting.id}`, { method: 'PATCH', body })
    else await api(`/api/orgs/${orgId}/calls`, { method: 'POST', body })
    open.value = false
    emit('saved')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <v-dialog v-model="open" max-width="560" scrollable>
    <v-card :title="editing ? 'Modifier la réunion' : 'Planifier une réunion'" :prepend-icon="mdiCalendarClock">
      <v-card-text class="px-6">
        <v-alert v-if="error" type="error" density="compact" class="mb-4" role="alert">{{ error }}</v-alert>
        <form id="zk-schedule" @submit.prevent="submit">
          <v-text-field v-model="title" label="Titre" maxlength="80" variant="outlined" density="comfortable" autofocus :error-messages="fieldError && !title.trim() ? fieldError : undefined" />
          <div class="zk-sched__when">
            <v-text-field v-model="date" type="date" label="Date" :min="minDate" variant="outlined" density="comfortable" :error="inPast" />
            <v-text-field v-model="time" type="time" label="Heure" variant="outlined" density="comfortable" :error="inPast" :hint="`Heure de ${cityOf(tz)}`" persistent-hint />
            <v-select v-model="duration" :items="DURATIONS.map(d => ({ title: d >= 60 ? `${d / 60 >= 1 && d % 60 === 0 ? d / 60 + ' h' : Math.floor(d / 60) + ' h ' + d % 60}` : `${d} min`, value: d }))" label="Durée" variant="outlined" density="comfortable" />
          </div>
          <p v-if="inPast" class="zk-sched__warn">Cette date est déjà passée.</p>
          <v-textarea v-model="description" label="Description (facultatif)" maxlength="2000" rows="2" auto-grow variant="outlined" density="comfortable" />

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
        </form>
      </v-card-text>
      <v-card-actions class="px-6 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="open = false">Annuler</v-btn>
        <v-btn type="submit" form="zk-schedule" color="primary" variant="flat" :loading="busy">{{ editing ? 'Enregistrer' : 'Planifier' }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-sched {
  &__when { display: grid; grid-template-columns: 1.3fr 1fr 1fr; gap: 10px; @media (max-width: 520px) { grid-template-columns: 1fr 1fr; } }
  &__warn { color: rgb(var(--v-theme-error)); font-size: 0.8rem; margin: -10px 0 10px; }
  &__h { font-size: 0.95rem; font-weight: 600; margin: 4px 0 2px; small { font-weight: 400; opacity: 0.6; } }
  &__hint { font-size: 0.8rem; opacity: 0.65; margin: 0 0 10px; }
  &__list { list-style: none; margin: 0; padding: 0; max-height: 220px; overflow-y: auto; li { display: flex; align-items: center; gap: 8px; padding: 2px 0; } }
  &__none { opacity: 0.6; font-size: 0.85rem; padding: 8px 4px; }
}
</style>
