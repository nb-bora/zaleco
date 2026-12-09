<script setup lang="ts">
import {
  mdiArrowRight, mdiChatPlusOutline, mdiAccountPlusOutline, mdiChatOutline, mdiCheckCircleOutline, mdiProgressClock, mdiVideoPlusOutline,
  mdiVideoOutline, mdiKeyboardOutline, mdiAlertCircleOutline, mdiAccountGroup, mdiLockOutline, mdiMicrophone, mdiImageOutline, mdiPaperclip,
  mdiWhiteBalanceSunny, mdiWeatherSunsetUp, mdiWeatherNight, mdiChevronDown, mdiEmailFastOutline, mdiCheckCircle, mdiInformationOutline,
} from '@mdi/js'

useHead({ title: 'Accueil · ZALEKO' })

const session = useSession()
const convs = useConversations()
const meetings = useMeetings()
const joinCode = ref('')
const live = ref<MeetingSummary[]>([])
const members = ref<{ id: string, displayName: string, role: string }[]>([])
const onlyUnread = ref(false)
const statusOpen = ref(false)
const didMeet = ref(false)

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
onMounted(() => {
  didMeet.value = localStorage.getItem('zk-did-meet') === '1'
  loadLive(); loadInvites(); loadMembers()
})
usePolling(loadLive, 15000) // une réunion qui démarre apparaît sans recharger
watch(orgId, () => { members.value = []; loadMembers(); loadLive() })

function startMeeting() {
  localStorage.setItem('zk-did-meet', '1')
  didMeet.value = true
  meetings.start()
}
function joinMeeting() {
  localStorage.setItem('zk-did-meet', '1')
  meetings.joinWith(joinCode.value)
}

// ---------------------------------------------------------------- présentation
const now = new Date()
const hour = now.getHours()
const greeting = hour < 5 ? 'Bonne nuit' : hour < 18 ? 'Bonjour' : 'Bonsoir'
const greetIcon = hour < 5 || hour >= 20 ? mdiWeatherNight : hour < 9 || hour >= 18 ? mdiWeatherSunsetUp : mdiWhiteBalanceSunny
const dateLabel = (() => {
  const d = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(now)
  return d.charAt(0).toUpperCase() + d.slice(1)
})()
const firstName = computed(() => session.user.value?.displayName.split(/\s+/)[0] ?? '')
const roleLabel = { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre' } as const

const unreadList = computed(() => convs.list.value.filter(c => convs.unread(c) > 0))
const recent = computed(() => (onlyUnread.value ? unreadList.value : convs.list.value).slice(0, 6))
const convsReady = computed(() => convs.status.value === 'ready')

const previews = computed(() => new Map(convs.list.value.map(c => [c.id, conversationPreview(c, session.user.value?.id)])))
const previewIcon = (k: Preview['kind']) => (k === 'audio' ? mdiMicrophone : k === 'image' ? mdiImageOutline : k === 'file' ? mdiPaperclip : k === 'encrypted' ? mdiLockOutline : null)

const summary = computed(() => {
  const n = convs.totalUnread.value
  if (!convsReady.value) return ''
  if (!n) return live.value.length ? 'Une réunion est en cours dans votre organisation.' : 'Vous êtes à jour.'
  return `${n} message${n > 1 ? 's' : ''} non lu${n > 1 ? 's' : ''} dans ${unreadList.value.length} discussion${unreadList.value.length > 1 ? 's' : ''}.`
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
  { ok: false, text: 'Notifications, application mobile' },
]
</script>

<template>
  <div class="zk-home">
    <header class="zk-home__hero">
      <div class="min-w-0">
        <div class="zk-eyebrow mb-2 d-flex align-center ga-2">
          <v-icon :icon="greetIcon" size="16" />
          <span class="text-no-wrap">{{ dateLabel }}</span>
          <span class="d-none d-sm-inline" aria-hidden="true">·</span>
          <span class="d-none d-sm-inline text-truncate">{{ session.currentOrg.value?.name }}</span>
        </div>
        <h1 class="zk-home__title">{{ greeting }}, {{ firstName }}</h1>
        <p class="zk-muted mt-2 mb-0" aria-live="polite">{{ summary }}</p>
      </div>
      <div v-if="stack.length" class="zk-home__team" :title="`${session.currentOrg.value?.memberCount} membres`">
        <div class="zk-home__stack">
          <UserAvatar v-for="m in stack" :id="m.id" :key="m.id" :name="m.displayName" :size="34" />
          <span v-if="more" class="zk-home__more zk-tabular">+{{ more }}</span>
        </div>
        <v-btn v-if="session.canManage.value" size="small" variant="text" :prepend-icon="mdiAccountPlusOutline" to="/parametres?onglet=organisation">Inviter</v-btn>
      </div>
    </header>

    <section v-if="invites.length" class="zk-panel zk-invites pa-5 mb-5" aria-labelledby="inv-title">
      <h2 id="inv-title" class="text-subtitle-1 font-weight-semibold mb-3">
        Invitation{{ invites.length > 1 ? 's' : '' }} en attente
      </h2>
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
      <button type="button" class="zk-action zk-action--primary" :disabled="meetings.starting.value" @click="startMeeting">
        <v-icon :icon="mdiVideoPlusOutline" size="26" />
        <span class="zk-action__t">Nouvelle réunion</span>
        <span class="zk-action__s">Démarrer maintenant</span>
      </button>
      <NuxtLink class="zk-action" to="/discussions?nouveau=1">
        <v-icon :icon="mdiChatPlusOutline" size="26" />
        <span class="zk-action__t">Nouvelle discussion</span>
        <span class="zk-action__s">Écrire à un membre</span>
      </NuxtLink>
      <form class="zk-action zk-action--join" @submit.prevent="joinMeeting">
        <v-icon :icon="mdiKeyboardOutline" size="26" />
        <label class="zk-action__t" for="join-code">Rejoindre une réunion</label>
        <div class="d-flex ga-2 w-100">
          <v-text-field id="join-code" v-model="joinCode" placeholder="abc-defg-hij" density="compact" hide-details variant="outlined" autocapitalize="none" spellcheck="false" aria-label="Code ou lien de la réunion" />
          <v-btn type="submit" variant="tonal" :disabled="!joinCode.trim()" aria-label="Rejoindre">
            <v-icon :icon="mdiArrowRight" />
          </v-btn>
        </div>
      </form>
    </section>
    <p v-if="meetings.error.value" class="text-error text-body-2 mt-n3 mb-4" role="alert">{{ meetings.error.value }}</p>

    <!-- Réunions en cours -->
    <section v-if="live.length" class="zk-panel zk-live mb-5" aria-labelledby="live-title">
      <h2 id="live-title" class="text-subtitle-1 font-weight-semibold mb-2 d-flex align-center ga-2">
        <span class="zk-live__dot" aria-hidden="true" />
        En cours maintenant
      </h2>
      <ul class="zk-live__list">
        <li v-for="m in live" :key="m.id">
          <v-icon :icon="mdiVideoOutline" size="18" color="success" />
          <span class="flex-1-1 text-truncate">{{ m.title ?? m.conversationTitle ?? `Réunion de ${m.creatorName}` }}</span>
          <v-btn size="small" variant="flat" color="success" :to="`/appel/${session.currentOrg.value?.id}/${m.code}`">Rejoindre</v-btn>
        </li>
      </ul>
    </section>

    <div class="zk-home__grid">
      <!-- Discussions récentes -->
      <section class="zk-panel zk-home__recent" aria-labelledby="recent-title">
        <div class="zk-home__section-head">
          <h2 id="recent-title" class="text-h6">Discussions récentes</h2>
          <div class="d-flex align-center ga-1">
            <v-chip v-if="unreadList.length" size="small" :variant="onlyUnread ? 'flat' : 'tonal'" color="primary" :aria-pressed="onlyUnread" @click="onlyUnread = !onlyUnread">
              Non lues · {{ unreadList.length }}
            </v-chip>
            <v-btn variant="text" size="small" :append-icon="mdiArrowRight" to="/discussions">Tout voir</v-btn>
          </div>
        </div>

        <div v-if="!convsReady && convs.status.value !== 'error'" class="pa-2">
          <v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-two-line" />
        </div>
        <EmptyState v-else-if="convs.status.value === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible" :text="convs.error.value ?? undefined">
          <v-btn variant="tonal" @click="convs.refresh()">Réessayer</v-btn>
        </EmptyState>
        <EmptyState v-else-if="!recent.length" :icon="mdiChatOutline" title="Aucune discussion" text="Lancez une conversation avec un membre de votre organisation.">
          <v-btn color="primary" variant="tonal" to="/discussions?nouveau=1">Commencer</v-btn>
        </EmptyState>
        <v-list v-else class="py-0" lines="two">
          <v-list-item v-for="c in recent" :key="c.id" :to="`/discussions/${c.id}`" class="zk-home__conv" rounded="lg">
            <template #prepend>
              <UserAvatar :id="convs.peerOf(c)?.id ?? c.id" :name="convs.titleOf(c)" :size="42" class="mr-3" />
            </template>
            <v-list-item-title class="d-flex align-center ga-1" :class="convs.unread(c) ? 'font-weight-bold' : 'font-weight-medium'">
              <span class="text-truncate">{{ convs.titleOf(c) }}</span>
              <v-icon v-if="c.e2ee" :icon="mdiLockOutline" size="14" class="zk-subtle flex-none" aria-label="Chiffrée de bout en bout" />
              <v-icon v-else-if="c.kind === 'group'" :icon="mdiAccountGroup" size="14" class="zk-subtle flex-none" aria-label="Groupe" />
            </v-list-item-title>
            <v-list-item-subtitle :class="{ 'zk-unread-text': convs.unread(c) }">
              <template v-for="p in [previews.get(c.id)!]" :key="c.id">
                <span v-if="p.who" class="zk-subtle">{{ p.who }} : </span>
                <v-icon v-if="previewIcon(p.kind)" :icon="previewIcon(p.kind)!" size="14" class="mr-1" style="vertical-align: -2px" />
                <span :class="{ 'font-italic': p.kind === 'none' || p.kind === 'encrypted' }">{{ p.text }}</span>
              </template>
            </v-list-item-subtitle>
            <template #append>
              <div class="d-flex flex-column align-end ga-1">
                <span class="text-caption zk-tabular" :class="convs.unread(c) ? 'text-primary font-weight-semibold' : 'zk-subtle'">{{ formatListDate(c.last?.at ?? c.updatedAt) }}</span>
                <v-badge v-if="convs.unread(c)" :content="convs.unread(c)" color="primary" inline />
              </div>
            </template>
          </v-list-item>
        </v-list>
      </section>

      <aside class="zk-home__side">
        <!-- Premiers pas -->
        <section v-if="showSteps" class="zk-panel zk-home__panel" aria-labelledby="steps-title">
          <div class="zk-home__section-head">
            <h2 id="steps-title" class="text-h6">Premiers pas</h2>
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

        <!-- État de la plateforme -->
        <section class="zk-panel zk-home__panel" aria-labelledby="status-title">
          <button type="button" class="zk-status-toggle" :aria-expanded="statusOpen" aria-controls="status-body" @click="statusOpen = !statusOpen">
            <h2 id="status-title" class="text-h6">Version 0.1</h2>
            <v-chip size="small" color="secondary" variant="tonal">Aperçu</v-chip>
            <v-icon :icon="mdiChevronDown" class="ml-auto" :style="{ transform: statusOpen ? 'rotate(180deg)' : '', transition: 'transform .2s' }" />
          </button>
          <div id="status-body">
            <v-alert :icon="mdiInformationOutline" density="compact" class="mt-3 text-body-2" color="info" variant="tonal">
              Les discussions directes entre deux personnes équipées sont chiffrées de bout en bout. Groupes, pièces jointes et anciennes conversations ne le sont pas encore : le serveur peut les lire (l'étiquette de chaque conversation l'indique).
            </v-alert>
            <ul v-show="statusOpen" class="zk-home__status-list mt-4">
              <li v-for="s in status" :key="s.text" :class="{ 'is-pending': !s.ok }">
                <v-icon :icon="s.ok ? mdiCheckCircleOutline : mdiProgressClock" size="18" :color="s.ok ? 'success' : undefined" />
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
  max-width: 1180px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;

  &__hero {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    flex-wrap: wrap;
    margin-bottom: 28px;
  }
  &__title { font-size: clamp(1.75rem, 3vw, 2.4rem); }
  &__team { display: flex; align-items: center; gap: 8px; }
  &__stack {
    display: flex;
    :deep(.v-avatar), :deep(.zk-avatar) { box-shadow: 0 0 0 2px rgb(var(--v-theme-background)); }
    > * + * { margin-left: -8px; }
  }
  &__more {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 34px; height: 34px; padding: 0 6px; border-radius: 999px; font-size: 0.75rem; font-weight: 600;
    background: rgba(var(--v-theme-on-surface), 0.08); box-shadow: 0 0 0 2px rgb(var(--v-theme-background));
  }
  &__grid {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
    gap: 20px;
    align-items: start;
    @media (max-width: 959px) { grid-template-columns: minmax(0, 1fr); }
  }
  &__recent, &__panel { padding: 20px; }
  &__side { display: grid; gap: 20px; }
  &__section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
  &__conv { margin: 2px 0; }
  &__status-list {
    list-style: none; padding: 0; margin: 0; display: grid; gap: 10px;
    li {
      display: flex; gap: 10px; align-items: flex-start; font-size: 0.9rem; line-height: 1.4;
      &.is-pending { color: rgba(var(--v-theme-on-surface), 0.55); }
    }
  }
}

.zk-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 24px;
  @media (max-width: 959px) { grid-template-columns: minmax(0, 1fr); gap: 10px; }
}
.zk-action {
  display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
  padding: 18px 20px; border-radius: var(--zk-radius, 14px); text-align: left; text-decoration: none; cursor: pointer;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  box-shadow: var(--zk-shadow-1);
  transition: transform .15s, box-shadow .15s, border-color .15s;
  &:hover:not(:disabled) { transform: translateY(-2px); box-shadow: var(--zk-shadow-2); border-color: rgba(var(--v-theme-primary), 0.5); }
  &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 2px; }
  &__t { font-weight: 600; font-size: 1rem; margin-top: 6px; }
  &__s { font-size: 0.85rem; color: rgba(var(--v-theme-on-surface), 0.6); }
  &--primary {
    background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); border-color: transparent;
    .zk-action__s { color: rgba(var(--v-theme-on-primary), 0.8); }
    &:hover:not(:disabled) { border-color: transparent; }
  }
  &--join { cursor: default; &:hover { transform: none; } }
  &:disabled { opacity: .7; cursor: progress; }
}

.zk-invites { border-left: 3px solid rgb(var(--v-theme-primary)); }
.zk-live {
  padding: 16px 20px;
  &__dot { width: 8px; height: 8px; border-radius: 50%; background: rgb(var(--v-theme-success)); animation: zk-pulse 1.6s ease-in-out infinite; }
  &__list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; li { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(var(--v-theme-success), 0.08); } }
}
@keyframes zk-pulse { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .zk-live__dot { animation: none; } .zk-action { transition: none; } }

.zk-unread-text { color: rgba(var(--v-theme-on-surface), 0.85) !important; font-weight: 500; }
.zk-steps {
  list-style: none; margin: 0; padding: 0; display: grid; gap: 10px;
  li { display: flex; align-items: center; gap: 10px; font-size: 0.92rem; &.is-done { color: rgba(var(--v-theme-on-surface), 0.55); text-decoration: line-through; } }
  a { color: inherit; text-decoration: none; &:hover { text-decoration: underline; } }
}
.zk-status-toggle {
  display: flex; align-items: center; gap: 10px; width: 100%; background: none; border: 0; padding: 0; cursor: pointer; color: inherit; text-align: left;
  &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 4px; border-radius: 6px; }
}
</style>
