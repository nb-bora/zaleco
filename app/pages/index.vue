<script setup lang="ts">
import {
  mdiArrowRight, mdiChatPlusOutline, mdiAccountPlusOutline, mdiChatOutline, mdiCheckCircleOutline, mdiProgressClock, mdiVideoPlusOutline,
  mdiKeyboardOutline, mdiAlertCircleOutline, mdiAccountGroup, mdiLockOutline, mdiMicrophone, mdiImageOutline, mdiPaperclip,
  mdiWhiteBalanceSunny, mdiWeatherSunsetUp, mdiWeatherNight, mdiChevronDown, mdiEmailFastOutline, mdiCheckCircle, mdiInformationOutline,
  mdiCalendarPlus, mdiCalendarBlankOutline, mdiDoorOpen, mdiAccountMultipleOutline, mdiRepeat, mdiCalendarMonthOutline, mdiClockOutline,
} from '@mdi/js'
import type { MeetingItem } from '~/components/ScheduleMeetingDialog.vue'
import { DEFAULT_TIMEZONE, zonedParts, zonedToDate } from '../../shared/utils/timezone'
import { addDays, weekdayIndex } from '../../shared/utils/calendar'

useHead({ title: 'Accueil · ZALEKO' })

const session = useSession()
const convs = useConversations()
const meetings = useMeetings()
const joinCode = ref('')
const live = ref<MeetingSummary[]>([])
const members = ref<{ id: string, displayName: string, role: string }[]>([])
const onlyUnread = ref(false)
const aboutOpen = ref(false)
const didMeet = ref(false)
const nowMs = ref(Date.now())
const tz = computed(() => session.user.value?.timezone ?? DEFAULT_TIMEZONE)

// ---------------------------------------------------------------- invitations reçues
interface MyInvite { id: string, org: string, inviter: string, role: 'admin' | 'member' }
const invites = ref<MyInvite[]>([])
const inviteBusy = ref<string | null>(null)
const inviteError = ref<string | null>(null)
async function loadInvites() { invites.value = await api<MyInvite[]>('/api/invitations/mine').catch(() => []) }
async function answerInvite(i: MyInvite, accept: boolean) {
  inviteBusy.value = i.id
  inviteError.value = null
  try {
    const r = await api<{ orgId: string }>(`/api/invitations/${i.id}/${accept ? 'accept' : 'reject'}`, { method: 'POST' })
    if (accept) { await session.refresh(); session.selectOrg(r.orgId); convs.refresh() }
    await loadInvites()
  } catch (e) {
    inviteError.value = errorMessage(e)
    await loadInvites()
  } finally {
    inviteBusy.value = null
  }
}

// ---------------------------------------------------------------- données
const orgId = computed(() => session.currentOrg.value?.id)
async function loadMembers() {
  if (!orgId.value) return
  const id = orgId.value
  const list = await api<typeof members.value>(`/api/orgs/${id}/members`).catch(() => null)
  if (list && id === orgId.value) members.value = list
}
async function loadLive() { live.value = await meetings.active().catch(() => []) }

// Agenda du jour (fuseau de l'utilisateur), et la prochaine réunion quand la journée est vide.
const today = ref<MeetingItem[]>([])
const nextOne = ref<MeetingItem | null>(null)
const agendaReady = ref(false)
const todayDate = computed(() => zonedParts(new Date(nowMs.value), tz.value).date)
async function loadAgenda() {
  const id = orgId.value
  if (!id) return
  const day = todayDate.value
  const from = zonedToDate(day, '00:00', tz.value).toISOString()
  const to = zonedToDate(addDays(day, 1), '00:00', tz.value).toISOString()
  const [list, upcoming] = await Promise.all([
    api<MeetingItem[]>(`/api/orgs/${id}/meetings`, { query: { from, to } }).catch(() => null),
    api<MeetingItem[]>(`/api/orgs/${id}/meetings`, { query: { scope: 'upcoming', limit: 10 } }).catch(() => []),
  ])
  if (id !== orgId.value) return
  if (list) today.value = list.filter(m => !m.cancelledAt)
  nextOne.value = upcoming.find(m => m.scheduledAt && zonedParts(new Date(m.scheduledAt), tz.value).date > day) ?? null
  agendaReady.value = true
}

// Cette semaine : temps en réunion (« time insights », si l'utilisateur ne l'a pas désactivé).
const week = ref<{ hours: number, meetings: number } | null>(null)
async function loadWeek() {
  if (!orgId.value) return
  const monday = addDays(todayDate.value, -weekdayIndex(todayDate.value))
  const r = await api<{ enabled: boolean, weeks?: { start: string, hours: number, meetings: number }[] }>(`/api/orgs/${orgId.value}/my-time`, {
    query: { from: zonedToDate(monday, '00:00', tz.value).toISOString(), to: zonedToDate(addDays(monday, 7), '00:00', tz.value).toISOString() },
  }).catch(() => null)
  week.value = r?.enabled ? { hours: r.weeks?.[0]?.hours ?? 0, meetings: r.weeks?.[0]?.meetings ?? 0 } : null
}

onMounted(() => {
  didMeet.value = localStorage.getItem('zk-did-meet') === '1'
  void loadLive(); void loadInvites(); void loadMembers(); void loadAgenda(); void loadWeek()
})
usePolling(loadLive, 15000) // une réunion qui démarre apparaît sans recharger
usePolling(() => { nowMs.value = Date.now(); void loadAgenda() }, 60000)
watch(orgId, () => { members.value = []; today.value = []; agendaReady.value = false; void loadMembers(); void loadLive(); void loadAgenda(); void loadWeek() })

function startMeeting() {
  localStorage.setItem('zk-did-meet', '1')
  didMeet.value = true
  meetings.start()
}
function joinMeeting() {
  localStorage.setItem('zk-did-meet', '1')
  meetings.joinWith(joinCode.value)
}

// ---------------------------------------------------------------- agenda : présentation
const hm = computed(() => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: tz.value }))
const dayFmt = computed(() => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz.value }))
const startOf = (m: MeetingItem) => new Date(m.scheduledAt!).getTime()
const endOf = (m: MeetingItem) => startOf(m) + (m.durationMin ?? 60) * 60_000
type Phase = 'past' | 'live' | 'soon' | 'later'
function phaseOf(m: MeetingItem): Phase {
  if (m.endedAt || endOf(m) <= nowMs.value) return 'past'
  if (startOf(m) <= nowMs.value) return 'live'
  return startOf(m) - nowMs.value <= 15 * 60_000 ? 'soon' : 'later'
}
function relative(m: MeetingItem) {
  const p = phaseOf(m)
  if (p === 'past') return 'Terminée'
  if (p === 'live') return `En cours · encore ${Math.max(1, Math.round((endOf(m) - nowMs.value) / 60_000))} min`
  const min = Math.round((startOf(m) - nowMs.value) / 60_000)
  if (min < 60) return `Dans ${Math.max(1, min)} min`
  return `Dans ${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`
}
const roomOf = (m: MeetingItem) => m.bookings?.find(b => b.status === 'accepted')?.name ?? null
const agenda = computed(() => [...today.value].sort((a, b) => startOf(a) - startOf(b)))
// Repère « maintenant » : avant la première réunion qui n'est pas terminée (si au moins une l'est déjà).
const nowIndex = computed(() => {
  const i = agenda.value.findIndex(m => phaseOf(m) !== 'past')
  if (i === 0) return -1
  return i === -1 ? agenda.value.length : i
})
const remainingToday = computed(() => agenda.value.filter(m => phaseOf(m) !== 'past'))
// Les réunions déjà listées dans l'agenda du jour ne sont pas répétées dans la bannière « En cours ».
const liveOnly = computed(() => live.value.filter(m => !today.value.some(t => t.id === m.id)))
const callLink = (m: { code: string }) => `/appel/${orgId.value}/${m.code}`

// ---------------------------------------------------------------- en-tête
const hour = new Date().getHours()
const greeting = hour < 5 ? 'Bonne nuit' : hour < 18 ? 'Bonjour' : 'Bonsoir'
const greetIcon = hour < 5 || hour >= 20 ? mdiWeatherNight : hour < 9 || hour >= 18 ? mdiWeatherSunsetUp : mdiWhiteBalanceSunny
const dateLabel = computed(() => {
  const d = dayFmt.value.format(new Date(nowMs.value))
  return d.charAt(0).toUpperCase() + d.slice(1)
})
const firstName = computed(() => session.user.value?.displayName.split(/\s+/)[0] ?? '')

const unreadList = computed(() => convs.list.value.filter(c => convs.unread(c) > 0))
const recent = computed(() => (onlyUnread.value ? unreadList.value : convs.list.value).slice(0, 5))
const convsReady = computed(() => convs.status.value === 'ready')

const previews = computed(() => new Map(convs.list.value.map(c => [c.id, conversationPreview(c, session.user.value?.id)])))
const previewIcon = (k: Preview['kind']) => (k === 'audio' ? mdiMicrophone : k === 'image' ? mdiImageOutline : k === 'file' ? mdiPaperclip : k === 'encrypted' ? mdiLockOutline : null)

// Résumé en une phrase : réunions restantes aujourd'hui, puis messages non lus.
const summary = computed(() => {
  if (!convsReady.value || !agendaReady.value) return ''
  const parts: string[] = []
  const left = remainingToday.value
  if (left.length) {
    const first = left[0]!
    parts.push(phaseOf(first) === 'live'
      ? `Une réunion est en cours${left.length > 1 ? `, ${left.length - 1} autre${left.length > 2 ? 's' : ''} ensuite` : ''}.`
      : `${left.length} réunion${left.length > 1 ? 's' : ''} aujourd'hui, la prochaine à ${hm.value.format(new Date(first.scheduledAt!))}.`)
  }
  const n = convs.totalUnread.value
  if (n) parts.push(`${n} message${n > 1 ? 's' : ''} non lu${n > 1 ? 's' : ''} dans ${unreadList.value.length} discussion${unreadList.value.length > 1 ? 's' : ''}.`)
  return parts.length ? parts.join(' ') : 'Vous êtes à jour : aucune réunion restante aujourd\'hui, aucun message non lu.'
})

const stack = computed(() => members.value.filter(m => m.id !== session.user.value?.id).slice(0, 5))
const more = computed(() => Math.max(0, (session.currentOrg.value?.memberCount ?? 0) - 1 - stack.value.length))

// Premiers pas : disparaît dès que tout est fait.
const steps = computed(() => [
  { done: (session.currentOrg.value?.memberCount ?? 0) > 1, label: 'Inviter un collègue', to: '/parametres?onglet=organisation', icon: mdiEmailFastOutline, show: session.canManage.value },
  { done: convs.list.value.length > 0, label: 'Démarrer une discussion', to: '/discussions?nouveau=1', icon: mdiChatPlusOutline, show: true },
  { done: didMeet.value, label: 'Lancer une réunion vidéo', action: startMeeting, icon: mdiVideoPlusOutline, show: true },
].filter(s => s.show))
const stepsDone = computed(() => steps.value.filter(s => s.done).length)
const showSteps = computed(() => convsReady.value && stepsDone.value < steps.value.length)

// Transparence : ce qui fonctionne aujourd'hui, ce qui ne l'est pas encore.
const status = [
  { ok: true, text: 'Discussions privées et de groupe' },
  { ok: true, text: 'Messages vocaux, images, fichiers (aperçu) et emojis' },
  { ok: true, text: 'Envoi fiable : nouvel essai sans doublon, ordre garanti' },
  { ok: true, text: 'Isolation des organisations (RLS PostgreSQL)' },
  { ok: true, text: 'Gestion des appareils connectés et code de connexion par e-mail' },
  { ok: true, text: 'Invitations à une organisation, avec ou sans compte' },
  { ok: true, text: 'Chiffrement de bout en bout des discussions directes (texte ; fichiers et groupes : à venir)' },
  { ok: true, text: 'Réunions vidéo (aperçu) : micro, caméra, partage d\'écran, main levée, réactions' },
  { ok: true, text: 'Réunions : planification avec invitations et rappels, enregistrement, salles de groupe' },
  { ok: true, text: 'Salles et ressources : bâtiments, équipements, réservations, automatisations' },
  { ok: false, text: 'Notifications, application mobile' },
]
</script>

<template>
  <div class="zk-page zk-home">
    <header class="zk-home__hero">
      <div class="min-w-0">
        <div class="zk-eyebrow mb-2 d-flex align-center ga-2">
          <v-icon :icon="greetIcon" size="16" />
          <span class="text-no-wrap">{{ dateLabel }}</span>
          <span class="d-none d-sm-inline" aria-hidden="true">·</span>
          <span class="d-none d-sm-inline text-truncate">{{ session.currentOrg.value?.name }}</span>
        </div>
        <h1 class="zk-home__title">{{ greeting }}, {{ firstName }}</h1>
        <p class="zk-home__summary" aria-live="polite">{{ summary }}<span v-if="!summary" class="zk-home__summary-skel" aria-hidden="true" /></p>
      </div>
      <div v-if="stack.length" class="zk-home__team" :title="`${session.currentOrg.value?.memberCount} membres`">
        <div class="zk-home__stack">
          <UserAvatar v-for="m in stack" :id="m.id" :key="m.id" :name="m.displayName" :size="32" />
          <span v-if="more" class="zk-home__more zk-tabular">+{{ more }}</span>
        </div>
        <v-btn v-if="session.canManage.value" size="small" variant="tonal" :prepend-icon="mdiAccountPlusOutline" to="/parametres?onglet=organisation">Inviter</v-btn>
      </div>
    </header>

    <section v-if="invites.length" class="zk-panel zk-invites mb-5" aria-labelledby="inv-title">
      <h2 id="inv-title" class="zk-card-title mb-3">Invitation{{ invites.length > 1 ? 's' : '' }} en attente</h2>
      <v-alert v-if="inviteError" type="error" density="compact" variant="tonal" class="mb-3">{{ inviteError }}</v-alert>
      <div v-for="i in invites" :key="i.id" class="d-flex align-center ga-3 flex-wrap py-2">
        <UserAvatar :id="i.id" :name="i.org" :size="40" />
        <div class="flex-1-1 min-w-0">
          <div class="font-weight-semibold text-truncate">{{ i.org }}</div>
          <div class="text-caption zk-muted">Invité par {{ i.inviter }} · {{ i.role === 'admin' ? 'administrateur' : 'membre' }}</div>
        </div>
        <v-btn variant="text" :disabled="inviteBusy === i.id" @click="answerInvite(i, false)">Refuser</v-btn>
        <v-btn color="primary" :loading="inviteBusy === i.id" @click="answerInvite(i, true)">Accepter</v-btn>
      </div>
    </section>

    <!-- Actions rapides -->
    <section class="zk-actions" aria-label="Actions rapides">
      <button type="button" class="zk-action zk-action--primary" :disabled="meetings.starting.value" data-test="home-start" @click="startMeeting">
        <span class="zk-action__icon"><v-icon :icon="mdiVideoPlusOutline" size="22" /></span>
        <span class="zk-action__text">
          <span class="zk-action__t">Nouvelle réunion</span>
          <span class="zk-action__s">Démarrer maintenant</span>
        </span>
      </button>
      <NuxtLink class="zk-action" to="/reunions?planifier=1">
        <span class="zk-action__icon"><v-icon :icon="mdiCalendarPlus" size="22" /></span>
        <span class="zk-action__text">
          <span class="zk-action__t">Planifier</span>
          <span class="zk-action__s">Inviter, réserver une salle</span>
        </span>
      </NuxtLink>
      <NuxtLink class="zk-action" to="/discussions?nouveau=1">
        <span class="zk-action__icon"><v-icon :icon="mdiChatPlusOutline" size="22" /></span>
        <span class="zk-action__text">
          <span class="zk-action__t">Nouvelle discussion</span>
          <span class="zk-action__s">Écrire à un membre</span>
        </span>
      </NuxtLink>
      <form class="zk-action zk-action--join" @submit.prevent="joinMeeting">
        <label class="zk-action__t" for="join-code">Rejoindre avec un code</label>
        <div class="zk-join">
          <v-icon :icon="mdiKeyboardOutline" size="18" class="zk-join__icon" />
          <input id="join-code" v-model="joinCode" class="zk-join__input" placeholder="abc-defg-hij" autocapitalize="none" autocomplete="off" spellcheck="false" aria-label="Code ou lien de la réunion">
          <v-btn type="submit" size="small" color="primary" variant="flat" :disabled="!joinCode.trim()" aria-label="Rejoindre" :icon="mdiArrowRight" />
        </div>
      </form>
    </section>
    <p v-if="meetings.error.value" class="text-error text-body-2 mt-n3 mb-4" role="alert">{{ meetings.error.value }}</p>

    <!-- Réunions instantanées en cours dans l'organisation -->
    <section v-if="liveOnly.length" class="zk-live mb-5" aria-labelledby="live-title">
      <span class="zk-live__dot" aria-hidden="true" />
      <h2 id="live-title" class="zk-live__title">En cours maintenant</h2>
      <ul class="zk-live__list">
        <li v-for="m in liveOnly" :key="m.id">
          <span class="text-truncate">{{ m.title ?? m.conversationTitle ?? `Réunion de ${m.creatorName}` }}</span>
          <v-btn size="small" variant="flat" color="success" :to="callLink(m)">Rejoindre</v-btn>
        </li>
      </ul>
    </section>

    <div class="zk-home__grid">
      <div class="zk-home__main">
        <!-- Aujourd'hui -->
        <section class="zk-panel zk-card" aria-labelledby="today-title" data-test="home-today">
          <div class="zk-card__head">
            <div>
              <h2 id="today-title" class="zk-card-title">Aujourd'hui</h2>
              <p class="zk-card-sub">{{ agendaReady ? (agenda.length ? `${agenda.length} réunion${agenda.length > 1 ? 's' : ''} au programme` : 'Rien au programme') : 'Chargement…' }}</p>
            </div>
            <v-btn variant="text" size="small" :append-icon="mdiCalendarMonthOutline" to="/reunions?onglet=calendrier">Calendrier</v-btn>
          </div>

          <div v-if="!agendaReady" class="px-1"><v-skeleton-loader v-for="i in 2" :key="i" type="list-item-two-line" /></div>
          <div v-else-if="!agenda.length" class="zk-agenda-empty">
            <span class="zk-agenda-empty__icon"><v-icon :icon="mdiCalendarBlankOutline" size="22" /></span>
            <div class="min-w-0 flex-1-1">
              <div class="font-weight-semibold">Journée libre</div>
              <div v-if="nextOne" class="text-body-2 zk-muted text-truncate">
                Prochaine réunion : <strong>{{ nextOne.title ?? 'Réunion ZALEKO' }}</strong>, {{ dayFmt.format(new Date(nextOne.scheduledAt!)) }} à {{ hm.format(new Date(nextOne.scheduledAt!)) }}
              </div>
              <div v-else class="text-body-2 zk-muted">Aucune réunion planifiée pour les jours à venir.</div>
            </div>
            <v-btn variant="tonal" size="small" :prepend-icon="mdiCalendarPlus" to="/reunions?planifier=1">Planifier</v-btn>
          </div>
          <ol v-else class="zk-agenda">
            <template v-for="(m, i) in agenda" :key="m.id">
              <li v-if="i === nowIndex" class="zk-agenda__now" aria-label="Maintenant"><span>{{ hm.format(new Date(nowMs)) }}</span></li>
              <li class="zk-agenda__item" :class="[`is-${phaseOf(m)}`, { 'is-declined': m.myRsvp === 'no' }]">
                <div class="zk-agenda__time zk-tabular">
                  <span>{{ hm.format(new Date(m.scheduledAt!)) }}</span>
                  <span class="zk-subtle">{{ hm.format(new Date(endOf(m))) }}</span>
                </div>
                <span class="zk-agenda__bar" aria-hidden="true" />
                <div class="zk-agenda__body">
                  <div class="zk-agenda__title">
                    <span class="text-truncate">{{ m.title ?? 'Réunion ZALEKO' }}</span>
                    <v-icon v-if="m.seriesId" :icon="mdiRepeat" size="14" class="zk-subtle flex-none" aria-label="Réunion récurrente" />
                  </div>
                  <div class="zk-agenda__meta">
                    <span :class="{ 'zk-agenda__rel': phaseOf(m) !== 'past' }"><v-icon :icon="mdiClockOutline" size="13" />{{ relative(m) }}</span>
                    <span v-if="roomOf(m)"><v-icon :icon="mdiDoorOpen" size="13" />{{ roomOf(m) }}</span>
                    <span v-if="m.invitees.length"><v-icon :icon="mdiAccountMultipleOutline" size="13" />{{ m.invitees.length + 1 }} participants</span>
                    <span v-if="m.myRsvp === 'no'">Vous avez décliné</span>
                  </div>
                </div>
                <v-btn
                  v-if="phaseOf(m) !== 'past'" :to="callLink(m)" size="small" class="flex-none"
                  :color="phaseOf(m) === 'later' ? undefined : 'primary'" :variant="phaseOf(m) === 'later' ? 'tonal' : 'flat'"
                >
                  {{ phaseOf(m) === 'later' ? 'Salle d\'attente' : 'Rejoindre' }}
                </v-btn>
              </li>
            </template>
          </ol>
        </section>

        <!-- Discussions récentes -->
        <section class="zk-panel zk-card" aria-labelledby="recent-title">
          <div class="zk-card__head">
            <div>
              <h2 id="recent-title" class="zk-card-title">Discussions récentes</h2>
              <p class="zk-card-sub">{{ unreadList.length ? `${unreadList.length} avec des messages non lus` : 'Tout est lu' }}</p>
            </div>
            <div class="d-flex align-center ga-1">
              <v-chip v-if="unreadList.length" size="small" :variant="onlyUnread ? 'flat' : 'tonal'" color="primary" :aria-pressed="onlyUnread" @click="onlyUnread = !onlyUnread">
                Non lues · {{ unreadList.length }}
              </v-chip>
              <v-btn variant="text" size="small" :append-icon="mdiArrowRight" to="/discussions">Tout voir</v-btn>
            </div>
          </div>

          <div v-if="!convsReady && convs.status.value !== 'error'" class="px-1">
            <v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-two-line" />
          </div>
          <EmptyState v-else-if="convs.status.value === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible" :text="convs.error.value ?? undefined">
            <v-btn variant="tonal" @click="convs.refresh()">Réessayer</v-btn>
          </EmptyState>
          <EmptyState v-else-if="!recent.length" :icon="mdiChatOutline" title="Aucune discussion" text="Lancez une conversation avec un membre de votre organisation.">
            <v-btn color="primary" variant="tonal" to="/discussions?nouveau=1">Commencer</v-btn>
          </EmptyState>
          <ul v-else class="zk-convs">
            <li v-for="c in recent" :key="c.id">
              <NuxtLink :to="`/discussions/${c.id}`" class="zk-conv" :class="{ 'is-unread': convs.unread(c) }">
                <UserAvatar :id="convs.peerOf(c)?.id ?? c.id" :name="convs.titleOf(c)" :size="40" />
                <span class="zk-conv__body">
                  <span class="zk-conv__title">
                    <span class="text-truncate">{{ convs.titleOf(c) }}</span>
                    <v-icon v-if="c.e2ee" :icon="mdiLockOutline" size="13" class="zk-subtle flex-none" aria-label="Chiffrée de bout en bout" />
                    <v-icon v-else-if="c.kind === 'group'" :icon="mdiAccountGroup" size="13" class="zk-subtle flex-none" aria-label="Groupe" />
                  </span>
                  <span class="zk-conv__preview">
                    <template v-for="p in [previews.get(c.id)!]" :key="`${c.id}-${p.kind}`">
                      <span v-if="p.who" class="zk-subtle">{{ p.who }} : </span>
                      <v-icon v-if="previewIcon(p.kind)" :icon="previewIcon(p.kind)!" size="13" class="mr-1" style="vertical-align: -2px" />
                      <span :class="{ 'font-italic': p.kind === 'none' || p.kind === 'encrypted' }">{{ p.text }}</span>
                    </template>
                  </span>
                </span>
                <span class="zk-conv__aside">
                  <span class="zk-conv__date zk-tabular">{{ formatListDate(c.last?.at ?? c.updatedAt) }}</span>
                  <span v-if="convs.unread(c)" class="zk-conv__badge zk-tabular">{{ convs.unread(c) > 99 ? '99+' : convs.unread(c) }}</span>
                </span>
              </NuxtLink>
            </li>
          </ul>
        </section>
      </div>

      <aside class="zk-home__side">
        <!-- Cette semaine -->
        <section class="zk-panel zk-card" aria-labelledby="week-title">
          <h2 id="week-title" class="zk-card-title mb-3">Cette semaine</h2>
          <dl class="zk-stats">
            <div v-if="week" class="zk-stat">
              <dt>En réunion</dt>
              <dd class="zk-tabular">{{ String(week.hours).replace('.', ',') }}<small> h</small></dd>
            </div>
            <div v-if="week" class="zk-stat">
              <dt>Réunions</dt>
              <dd class="zk-tabular">{{ week.meetings }}</dd>
            </div>
            <div class="zk-stat">
              <dt>Non lus</dt>
              <dd class="zk-tabular">{{ convs.totalUnread.value }}</dd>
            </div>
            <div v-if="!week" class="zk-stat">
              <dt>Aujourd'hui</dt>
              <dd class="zk-tabular">{{ remainingToday.length }}<small> à venir</small></dd>
            </div>
          </dl>
          <p v-if="week" class="text-caption zk-subtle mt-3 mb-0">Visible par vous seul. Réglable dans Paramètres › Agenda.</p>
        </section>

        <!-- Premiers pas -->
        <section v-if="showSteps" class="zk-panel zk-card" aria-labelledby="steps-title">
          <div class="zk-card__head">
            <h2 id="steps-title" class="zk-card-title">Premiers pas</h2>
            <span class="text-caption zk-muted zk-tabular">{{ stepsDone }}/{{ steps.length }}</span>
          </div>
          <v-progress-linear :model-value="(stepsDone / steps.length) * 100" height="4" rounded color="primary" class="mb-3" />
          <ul class="zk-steps">
            <li v-for="s in steps" :key="s.label" :class="{ 'is-done': s.done }">
              <v-icon :icon="s.done ? mdiCheckCircle : s.icon" size="20" :color="s.done ? 'success' : undefined" />
              <NuxtLink v-if="s.to" :to="s.to">{{ s.label }}</NuxtLink>
              <a v-else href="#" @click.prevent="s.action?.()">{{ s.label }}</a>
            </li>
          </ul>
        </section>

        <!-- À propos de cette version (replié par défaut) -->
        <section class="zk-about" aria-labelledby="about-title">
          <button type="button" class="zk-about__toggle" :aria-expanded="aboutOpen" aria-controls="about-body" @click="aboutOpen = !aboutOpen">
            <v-icon :icon="mdiInformationOutline" size="18" />
            <h2 id="about-title" class="zk-about__title">Version 0.1 · aperçu</h2>
            <v-icon :icon="mdiChevronDown" size="18" class="ml-auto zk-about__chev" :class="{ 'is-open': aboutOpen }" />
          </button>
          <div v-show="aboutOpen" id="about-body" class="zk-about__body">
            <p class="text-body-2 mb-3">
              Les discussions directes entre deux personnes équipées sont chiffrées de bout en bout. Groupes, pièces jointes et anciennes conversations
              ne le sont pas encore : le serveur peut les lire (l'étiquette de chaque conversation l'indique).
            </p>
            <ul class="zk-about__list">
              <li v-for="s in status" :key="s.text" :class="{ 'is-pending': !s.ok }">
                <v-icon :icon="s.ok ? mdiCheckCircleOutline : mdiProgressClock" size="16" :color="s.ok ? 'success' : undefined" />
                <span>{{ s.text }}</span>
              </li>
            </ul>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-home {
  &__hero {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    flex-wrap: wrap;
    margin-bottom: 24px;
  }
  &__title { font-size: clamp(1.7rem, 3vw, 2.25rem); }
  &__summary { margin: 8px 0 0; color: rgba(var(--v-theme-on-surface), 0.66); font-size: 0.98rem; min-height: 1.5em; }
  &__summary-skel { display: inline-block; width: 280px; max-width: 70vw; height: 0.9em; border-radius: 6px; background: rgba(var(--v-theme-on-surface), 0.07); }
  &__team { display: flex; align-items: center; gap: 10px; }
  &__stack {
    display: flex;
    :deep(.v-avatar), :deep(.zk-avatar) { box-shadow: 0 0 0 2px rgb(var(--v-theme-background)); }
    > * + * { margin-left: -8px; }
  }
  &__more {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 32px; height: 32px; padding: 0 6px; border-radius: var(--zk-radius); font-size: 0.72rem; font-weight: 600;
    background: rgba(var(--v-theme-on-surface), 0.08); box-shadow: 0 0 0 2px rgb(var(--v-theme-background));
  }
  &__grid {
    display: grid;
    grid-template-columns: minmax(0, 1.65fr) minmax(280px, 1fr);
    gap: 20px;
    align-items: start;
    @media (max-width: 959px) { grid-template-columns: minmax(0, 1fr); }
  }
  &__main, &__side { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; min-width: 0; }
}

// Cartes : titre, sous-titre, action à droite.
.zk-card { padding: 20px; }
.zk-card__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.zk-card-title { font-family: var(--zk-font-display); font-size: 1.08rem; font-weight: 650; letter-spacing: -0.01em; }
.zk-card-sub { margin: 2px 0 0; font-size: 0.82rem; color: rgba(var(--v-theme-on-surface), 0.55); }

// Actions rapides
.zk-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.25fr);
  gap: 12px;
  margin-bottom: 24px;
  @media (max-width: 1199px) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (max-width: 599px) { grid-template-columns: minmax(0, 1fr); gap: 8px; }
}
@media (max-width: 599px) { .zk-action { padding: 10px 14px; } .zk-card { padding: 16px; } }
.zk-action {
  display: flex; align-items: center; gap: 12px; min-width: 0;
  padding: 14px 16px; border-radius: var(--zk-radius-lg); text-align: left; text-decoration: none; cursor: pointer;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  transition: border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease), background-color 140ms var(--zk-ease);
  &:hover:not(:disabled) { border-color: rgba(var(--v-theme-primary), 0.35); box-shadow: var(--zk-shadow-2); }
  &__icon {
    flex: none; width: 40px; height: 40px; display: grid; place-items: center; border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1);
  }
  &__text { display: flex; flex-direction: column; min-width: 0; }
  &__t { font-weight: 600; font-size: 0.95rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__s { font-size: 0.8rem; color: rgba(var(--v-theme-on-surface), 0.58); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &--primary {
    background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); border-color: transparent;
    .zk-action__icon { color: rgb(var(--v-theme-on-primary)); background: rgba(var(--v-theme-on-primary), 0.16); }
    .zk-action__s { color: rgba(var(--v-theme-on-primary), 0.8); }
    &:hover:not(:disabled) { border-color: transparent; background: rgb(var(--v-theme-primary-darken-1)); }
  }
  &--join {
    flex-direction: column; align-items: stretch; gap: 8px; cursor: default; padding: 12px 14px;
    .zk-action__t { font-size: 0.8rem; font-weight: 600; color: rgba(var(--v-theme-on-surface), 0.62); }
    &:hover { box-shadow: none; }
    &:focus-within { border-color: rgba(var(--v-theme-primary), 0.5); }
  }
  &:disabled { opacity: .7; cursor: progress; }
}
.zk-join {
  display: flex; align-items: center; gap: 6px; padding: 3px 3px 3px 10px; border-radius: var(--zk-radius);
  background: rgba(var(--v-theme-on-surface), 0.045);
  &__icon { color: rgba(var(--v-theme-on-surface), 0.5); }
  &__input {
    flex: 1 1 auto; min-width: 0; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: 0.92rem; letter-spacing: 0.02em;
    &::placeholder { color: rgba(var(--v-theme-on-surface), 0.4); }
    &:focus-visible { outline: 0; }
  }
}

// En cours maintenant (réunions instantanées)
.zk-live {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 14px 10px 16px; border-radius: var(--zk-radius-lg);
  background: rgba(var(--v-theme-success), 0.08); border: 1px solid rgba(var(--v-theme-success), 0.22);
  &__dot { width: 8px; height: 8px; border-radius: 50%; background: rgb(var(--v-theme-success)); animation: zk-pulse 1.6s ease-in-out infinite; }
  &__title { font-family: inherit; font-size: 0.9rem; font-weight: 600; color: rgb(var(--v-theme-success)); }
  &__list {
    list-style: none; margin: 0; padding: 0; display: flex; gap: 8px; flex-wrap: wrap; flex: 1 1 auto; min-width: 0;
    li { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 4px 4px 4px 12px; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface)); font-size: 0.9rem; }
  }
}
@keyframes zk-pulse { 50% { opacity: .35; } }

// Agenda du jour
.zk-agenda {
  list-style: none; margin: 0; padding: 0; display: grid; gap: 4px;
  &__item {
    display: flex; align-items: center; gap: 14px; padding: 10px 10px 10px 4px; border-radius: var(--zk-radius);
    transition: background-color 140ms var(--zk-ease);
    &:hover { background: rgba(var(--v-theme-on-surface), 0.03); }
    &.is-past { .zk-agenda__title, .zk-agenda__time span:first-child { color: rgba(var(--v-theme-on-surface), 0.5); } .zk-agenda__bar { background: rgba(var(--v-theme-on-surface), 0.15); } }
    &.is-live { background: rgba(var(--v-theme-primary), 0.06); .zk-agenda__bar { background: rgb(var(--v-theme-primary)); } .zk-agenda__rel { color: rgb(var(--v-theme-primary)); font-weight: 600; } }
    &.is-soon .zk-agenda__rel { color: rgb(var(--v-theme-warning)); font-weight: 600; }
    &.is-declined .zk-agenda__title span { text-decoration: line-through; }
  }
  @media (max-width: 599px) {
    &__item { flex-wrap: wrap; gap: 4px 12px; padding-left: 10px; }
    &__item &__time { width: auto; flex-direction: row; gap: 6px; align-items: baseline; }
    &__item &__bar { display: none; }
    &__item &__body { flex-basis: 100%; }
  }
  &__time { flex: none; width: 52px; display: flex; flex-direction: column; align-items: flex-end; font-size: 0.86rem; font-weight: 600; line-height: 1.35; span:last-child { font-weight: 500; font-size: 0.78rem; } }
  &__bar { flex: none; align-self: stretch; width: 3px; border-radius: 3px; background: rgba(var(--v-theme-primary), 0.45); }
  &__body { flex: 1 1 auto; min-width: 0; }
  &__title { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 0.95rem; min-width: 0; }
  &__meta {
    display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 2px; font-size: 0.8rem; color: rgba(var(--v-theme-on-surface), 0.6);
    span { display: inline-flex; align-items: center; gap: 4px; }
  }
  &__now {
    position: relative; height: 14px; margin: 2px 0;
    &::before { content: ''; position: absolute; left: 62px; right: 0; top: 50%; height: 2px; background: rgb(var(--v-theme-error)); border-radius: 2px; }
    &::after { content: ''; position: absolute; left: 58px; top: 50%; width: 10px; height: 10px; margin-top: -5px; border-radius: 50%; background: rgb(var(--v-theme-error)); }
    span { position: absolute; left: 0; width: 52px; top: 50%; transform: translateY(-50%); text-align: right; font-size: 0.7rem; font-weight: 700; color: rgb(var(--v-theme-error)); }
  }
}
.zk-agenda-empty {
  display: flex; align-items: center; gap: 14px; padding: 14px; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), 0.03);
  border: 1px dashed rgba(var(--v-border-color), 0.18);
  &__icon { flex: none; width: 42px; height: 42px; display: grid; place-items: center; border-radius: var(--zk-radius); color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1); }
  @media (max-width: 599px) { flex-wrap: wrap; }
}

// Discussions récentes
.zk-convs { list-style: none; margin: 0 -8px; padding: 0; display: grid; gap: 2px; }
.zk-conv {
  display: flex; align-items: center; gap: 12px; padding: 9px 8px; border-radius: var(--zk-radius); text-decoration: none; color: inherit;
  transition: background-color 140ms var(--zk-ease);
  &:hover { background: rgba(var(--v-theme-on-surface), 0.04); }
  &__body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
  &__title { display: flex; align-items: center; gap: 5px; min-width: 0; font-weight: 550; font-size: 0.93rem; }
  &__preview { font-size: 0.84rem; color: rgba(var(--v-theme-on-surface), 0.58); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__aside { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  &__date { font-size: 0.74rem; color: rgba(var(--v-theme-on-surface), 0.48); }
  &__badge { min-width: 20px; height: 20px; padding: 0 6px; display: grid; place-items: center; border-radius: var(--zk-radius); font-size: 0.7rem; font-weight: 700; color: rgb(var(--v-theme-on-primary)); background: rgb(var(--v-theme-primary)); }
  &.is-unread {
    .zk-conv__title { font-weight: 700; }
    .zk-conv__preview { color: rgba(var(--v-theme-on-surface), 0.82); }
    .zk-conv__date { color: rgb(var(--v-theme-primary)); font-weight: 600; }
  }
}

// Statistiques de la semaine
.zk-stats {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0;
}
.zk-stat {
  padding: 12px; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), 0.035);
  dt { font-size: 0.74rem; color: rgba(var(--v-theme-on-surface), 0.58); }
  dd { margin: 2px 0 0; font-family: var(--zk-font-display); font-size: 1.45rem; font-weight: 650; letter-spacing: -0.02em; small { font-size: 0.72rem; font-weight: 500; font-family: 'Inter Variable', system-ui, sans-serif; color: rgba(var(--v-theme-on-surface), 0.55); } }
}

.zk-invites { padding: 18px 20px; border-left: 3px solid rgb(var(--v-theme-primary)); }
.zk-steps {
  list-style: none; margin: 0; padding: 0; display: grid; gap: 10px;
  li { display: flex; align-items: center; gap: 10px; font-size: 0.92rem; &.is-done { color: rgba(var(--v-theme-on-surface), 0.55); text-decoration: line-through; } }
  a { color: inherit; text-decoration: none; &:hover { text-decoration: underline; } }
}

// À propos (discret, replié)
.zk-about {
  border-radius: var(--zk-radius-lg); border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  &__toggle {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 12px 16px; text-align: left; color: rgba(var(--v-theme-on-surface), 0.7); border-radius: inherit;
    &:hover { background: rgba(var(--v-theme-on-surface), 0.03); }
  }
  &__title { font-family: inherit; font-size: 0.86rem; font-weight: 600; letter-spacing: 0; }
  &__chev { transition: transform 200ms var(--zk-ease); &.is-open { transform: rotate(180deg); } }
  &__body { padding: 0 16px 16px; color: rgba(var(--v-theme-on-surface), 0.75); }
  &__list {
    list-style: none; padding: 0; margin: 0; display: grid; gap: 8px;
    li { display: flex; gap: 8px; align-items: flex-start; font-size: 0.84rem; line-height: 1.4; &.is-pending { color: rgba(var(--v-theme-on-surface), 0.5); } }
  }
}

@media (prefers-reduced-motion: reduce) { .zk-live__dot { animation: none; } }
</style>
