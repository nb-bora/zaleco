<script setup lang="ts">
import {
  mdiAccountOutline, mdiShieldLockOutline, mdiDomain, mdiLaptop, mdiCellphone, mdiLogout,
  mdiAccountPlusOutline, mdiAlertCircleOutline, mdiCheck, mdiPlus, mdiCheckDecagram, mdiEyeOutline, mdiEyeOffOutline,
} from '@mdi/js'

useHead({ title: 'Paramètres · ZALEKO' })

interface SessionRow { id: string, userAgent: string | null, ip: string | null, createdAt: string, lastSeenAt: string, current: boolean }
interface OrgMember { id: string, displayName: string, email: string, role: 'owner' | 'admin' | 'member', joinedAt: string }

const route = useRoute()
const router = useRouter()
const session = useSession()

const tabs = [
  { value: 'profil', label: 'Profil', icon: mdiAccountOutline },
  { value: 'securite', label: 'Appareils et sécurité', icon: mdiShieldLockOutline },
  { value: 'organisation', label: 'Organisation', icon: mdiDomain },
] as const
type Tab = typeof tabs[number]['value']
const tab = computed<Tab>({
  get: () => (tabs.some(t => t.value === route.query.onglet) ? route.query.onglet as Tab : 'profil'),
  set: v => router.replace({ query: { onglet: v } }),
})

const toast = ref<{ show: boolean, text: string, color: string }>({ show: false, text: '', color: 'success' })
function notify(text: string, color = 'success') {
  toast.value = { show: true, text, color }
}

// ---------------------------------------------------------------- profil
const displayName = ref(session.user.value?.displayName ?? '')
const savingProfile = ref(false)
const profileDirty = computed(() => displayName.value.trim() !== session.user.value?.displayName && displayName.value.trim().length > 0)
async function saveProfile() {
  savingProfile.value = true
  try {
    await api('/api/auth/me', { method: 'PATCH', body: { displayName: displayName.value } })
    await session.refresh()
    notify('Profil mis à jour')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    savingProfile.value = false
  }
}

// ---------------------------------------------------------------- sessions (appareils)
const sessions = ref<SessionRow[]>([])
const sessionsState = ref<'loading' | 'ready' | 'error'>('loading')
const revoking = ref<string | null>(null)
async function loadSessions() {
  sessionsState.value = 'loading'
  try {
    sessions.value = await api<SessionRow[]>('/api/auth/sessions')
    sessionsState.value = 'ready'
  } catch {
    sessionsState.value = 'error'
  }
}
async function revoke(s: SessionRow) {
  revoking.value = s.id
  try {
    await api(`/api/auth/sessions/${s.id}`, { method: 'DELETE' })
    if (s.current) {
      session.clear()
      await navigateTo('/connexion')
      return
    }
    sessions.value = sessions.value.filter(x => x.id !== s.id)
    notify('Appareil déconnecté')
  } catch (e) {
    notify(errorMessage(e), 'error')
  } finally {
    revoking.value = null
  }
}
// ---------------------------------------------------------------- mot de passe
const pwd = reactive({ current: '', next: '', show: false, busy: false, touched: false })
const pwdErrors = reactive<{ current: string | null, next: string | null }>({ current: null, next: null })
async function changePassword() {
  pwd.touched = true
  pwdErrors.current = pwd.current ? null : 'Saisissez votre mot de passe actuel.'
  const u = session.user.value
  const r = pwd.next ? await evaluatePassword(pwd.next, u?.displayName ?? '', u?.email ?? '') : null
  pwdErrors.next = !r ? 'Choisissez un nouveau mot de passe.' : r.ok ? null : passwordProblem(r)
  if (pwdErrors.current || pwdErrors.next) return
  pwd.busy = true
  try {
    const res = await api<{ closedSessions: number }>('/api/auth/password/change', { method: 'POST', body: { current: pwd.current, password: pwd.next } })
    Object.assign(pwd, { current: '', next: '', touched: false, show: false })
    notify(res.closedSessions ? `Mot de passe modifié · ${res.closedSessions} autre(s) appareil(s) déconnecté(s)` : 'Mot de passe modifié')
    loadSessions()
  } catch (e) {
    const f = fieldOf(e)
    if (f === 'current') pwdErrors.current = errorMessage(e)
    else if (f === 'password') pwdErrors.next = errorMessage(e)
    else notify(errorMessage(e), 'error')
  } finally {
    pwd.busy = false
  }
}

const isMobileUa = (ua: string | null) => !!ua && /Android|iPhone|iPad|Mobile/.test(ua)

// ---------------------------------------------------------------- organisation
const members = ref<OrgMember[]>([])
const membersState = ref<'loading' | 'ready' | 'error'>('loading')
const inviteEmail = ref('')
const inviteRole = ref<'member' | 'admin'>('member')
const inviting = ref(false)
const inviteError = ref<string | null>(null)
const newOrgDialog = ref(false)
const roleLabel: Record<OrgMember['role'], string> = { owner: 'Propriétaire', admin: 'Administrateur', member: 'Membre' }

async function loadMembers() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  membersState.value = 'loading'
  try {
    members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`)
    membersState.value = 'ready'
  } catch {
    membersState.value = 'error'
  }
}
async function invite() {
  const orgId = session.currentOrg.value?.id
  if (!orgId || !inviteEmail.value.trim()) return
  inviting.value = true
  inviteError.value = null
  try {
    const added = await api<{ displayName: string }>(`/api/orgs/${orgId}/members`, { method: 'POST', body: { email: inviteEmail.value, role: inviteRole.value } })
    inviteEmail.value = ''
    notify(`${added.displayName} a rejoint l'organisation`)
    await Promise.all([loadMembers(), session.refresh()])
  } catch (e) {
    inviteError.value = errorMessage(e)
  } finally {
    inviting.value = false
  }
}

watch(tab, (t) => {
  if (t === 'securite') loadSessions()
  if (t === 'organisation') loadMembers()
}, { immediate: true })
watch(() => session.currentOrg.value?.id, () => tab.value === 'organisation' && loadMembers())
</script>

<template>
  <div class="zk-settings">
    <header class="mb-6">
      <h1 class="text-h4">Paramètres</h1>
      <p class="zk-muted mt-1 mb-0">Votre profil, vos appareils et votre organisation.</p>
    </header>

    <div class="zk-settings__layout">
      <nav class="zk-settings__nav" aria-label="Sections des paramètres">
        <button
          v-for="t in tabs" :key="t.value" type="button" class="zk-settings__tab" :class="{ 'is-active': tab === t.value }"
          :aria-current="tab === t.value ? 'page' : undefined" @click="tab = t.value"
        >
          <v-icon :icon="t.icon" size="20" />
          <span>{{ t.label }}</span>
        </button>
      </nav>

      <div class="zk-settings__content">
        <!-- PROFIL -->
        <section v-if="tab === 'profil'" class="zk-panel pa-6">
          <h2 class="text-h6 mb-1">Profil</h2>
          <p class="zk-muted text-body-2 mb-6">Votre nom est visible par les membres de vos organisations.</p>
          <div class="d-flex align-center ga-4 mb-6">
            <UserAvatar :id="session.user.value?.id" :name="displayName || '?'" :size="64" />
            <div>
              <div class="font-weight-semibold">{{ displayName || '—' }}</div>
              <div class="text-body-2 zk-muted d-flex align-center ga-1">
                {{ session.user.value?.email }}
                <v-icon v-if="session.user.value?.emailVerified" :icon="mdiCheckDecagram" color="success" size="16" aria-label="Adresse vérifiée" title="Adresse vérifiée" />
              </div>
            </div>
          </div>
          <v-form class="zk-settings__form" @submit.prevent="saveProfile">
            <v-text-field v-model="displayName" label="Nom complet" maxlength="80" />
            <v-text-field :model-value="session.user.value?.email" label="Adresse e-mail" disabled hint="La modification de l'adresse n'est pas encore disponible." persistent-hint />
            <div class="d-flex justify-end mt-2">
              <v-btn color="primary" type="submit" :loading="savingProfile" :disabled="!profileDirty">Enregistrer</v-btn>
            </div>
          </v-form>
        </section>

        <!-- SÉCURITÉ -->
        <section v-else-if="tab === 'securite'" class="d-flex flex-column ga-5">
          <div class="zk-panel pa-6">
            <h2 class="text-h6 mb-1">Mot de passe</h2>
            <p class="zk-muted text-body-2 mb-6">Après la modification, vos autres appareils sont déconnectés et un e-mail de confirmation vous est envoyé.</p>
            <form class="zk-settings__form" novalidate @submit.prevent="changePassword">
              <input type="email" name="username" autocomplete="username" :value="session.user.value?.email" hidden readonly>
              <AuthField id="pwd-current" v-model="pwd.current" label="Mot de passe actuel" :type="pwd.show ? 'text' : 'password'" autocomplete="current-password" :error="pwdErrors.current" :disabled="pwd.busy" @update:model-value="pwdErrors.current = null" />
              <AuthField id="pwd-new" v-model="pwd.next" class="mt-4" label="Nouveau mot de passe" :type="pwd.show ? 'text' : 'password'" autocomplete="new-password" :error="pwdErrors.next" :disabled="pwd.busy" @update:model-value="pwdErrors.next = null" @blur="pwd.touched = true">
                <template #append-inner>
                  <button type="button" class="zk-eye" :aria-pressed="pwd.show" :aria-label="pwd.show ? 'Masquer les mots de passe' : 'Afficher les mots de passe'" @click="pwd.show = !pwd.show">
                    <v-icon :icon="pwd.show ? mdiEyeOffOutline : mdiEyeOutline" size="20" />
                  </button>
                </template>
                <template #below>
                  <AuthPasswordMeter :password="pwd.next" :name="session.user.value?.displayName ?? ''" :email="session.user.value?.email ?? ''" :touched="pwd.touched" />
                </template>
              </AuthField>
              <div class="d-flex justify-end mt-6">
                <v-btn color="primary" type="submit" :loading="pwd.busy">Modifier le mot de passe</v-btn>
              </div>
            </form>
          </div>
          <div class="zk-panel pa-6">
          <h2 class="text-h6 mb-1">Appareils connectés</h2>
          <p class="zk-muted text-body-2 mb-6">Déconnectez un appareil perdu ou que vous ne reconnaissez pas : l'effet est immédiat.</p>

          <div v-if="sessionsState === 'loading'"><v-skeleton-loader v-for="i in 2" :key="i" type="list-item-avatar-two-line" /></div>
          <EmptyState v-else-if="sessionsState === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible">
            <v-btn variant="tonal" @click="loadSessions">Réessayer</v-btn>
          </EmptyState>
          <ul v-else class="zk-devices">
            <li v-for="s in sessions" :key="s.id" class="zk-devices__item">
              <span class="zk-devices__icon"><v-icon :icon="isMobileUa(s.userAgent) ? mdiCellphone : mdiLaptop" /></span>
              <div class="flex-1-1 min-w-0">
                <div class="d-flex align-center ga-2 flex-wrap">
                  <span class="font-weight-semibold">{{ describeDevice(s.userAgent) }}</span>
                  <v-chip v-if="s.current" size="x-small" color="success" variant="tonal" :prepend-icon="mdiCheck">Cet appareil</v-chip>
                </div>
                <div class="text-caption zk-muted">
                  Dernière activité {{ formatListDate(s.lastSeenAt) }}<template v-if="s.ip"> · {{ s.ip }}</template>
                  · connecté le {{ new Date(s.createdAt).toLocaleDateString('fr-FR') }}
                </div>
              </div>
              <v-btn
                :variant="s.current ? 'text' : 'tonal'" :color="s.current ? undefined : 'error'" size="small" :prepend-icon="mdiLogout"
                :loading="revoking === s.id" @click="revoke(s)"
              >
                {{ s.current ? 'Se déconnecter' : 'Déconnecter' }}
              </v-btn>
            </li>
          </ul>
          </div>
        </section>

        <!-- ORGANISATION -->
        <section v-else class="d-flex flex-column ga-5">
          <div class="zk-panel pa-6">
            <div class="d-flex align-start justify-space-between ga-4 flex-wrap mb-6">
              <div>
                <div class="zk-eyebrow mb-1">{{ session.currentOrg.value?.kind === 'personal' ? 'Espace personnel' : 'Organisation' }}</div>
                <h2 class="text-h6">{{ session.currentOrg.value?.name }}</h2>
                <p class="zk-muted text-body-2 mb-0">Votre rôle : {{ roleLabel[session.currentOrg.value?.role ?? 'member'] }}</p>
              </div>
              <v-btn variant="tonal" :prepend-icon="mdiPlus" @click="newOrgDialog = true">Nouvelle organisation</v-btn>
            </div>

            <template v-if="session.canManage.value">
              <h3 class="text-subtitle-1 font-weight-semibold mb-1">Ajouter un membre</h3>
              <p class="zk-muted text-body-2 mb-4">La personne doit déjà avoir un compte ZALEKO (elle est prévenue par e-mail).</p>
              <v-form class="zk-invite" @submit.prevent="invite">
                <v-text-field v-model="inviteEmail" label="Adresse e-mail" type="email" inputmode="email" :prepend-inner-icon="mdiAccountPlusOutline" />
                <v-select v-model="inviteRole" :items="[{ title: 'Membre', value: 'member' }, { title: 'Administrateur', value: 'admin' }]" label="Rôle" />
                <v-btn color="primary" type="submit" size="large" :loading="inviting" :disabled="!inviteEmail.trim()">Ajouter</v-btn>
              </v-form>
              <v-alert v-if="inviteError" type="error" density="compact" class="mt-3">{{ inviteError }}</v-alert>
            </template>
          </div>

          <div class="zk-panel pa-6">
            <h3 class="text-subtitle-1 font-weight-semibold mb-4">
              Membres <span class="zk-subtle">· {{ members.length }}</span>
            </h3>
            <div v-if="membersState === 'loading'"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-two-line" /></div>
            <EmptyState v-else-if="membersState === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible">
              <v-btn variant="tonal" @click="loadMembers">Réessayer</v-btn>
            </EmptyState>
            <ul v-else class="zk-members">
              <li v-for="m in members" :key="m.id">
                <UserAvatar :id="m.id" :name="m.displayName" :size="40" />
                <div class="flex-1-1 min-w-0">
                  <div class="font-weight-semibold text-truncate">
                    {{ m.displayName }} <span v-if="m.id === session.user.value?.id" class="zk-subtle font-weight-regular">(vous)</span>
                  </div>
                  <div class="text-caption zk-muted text-truncate">{{ m.email }}</div>
                </div>
                <v-chip size="small" :color="m.role === 'owner' ? 'secondary' : m.role === 'admin' ? 'primary' : undefined" variant="tonal">{{ roleLabel[m.role] }}</v-chip>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </div>

    <v-snackbar v-model="toast.show" :color="toast.color" :timeout="3500" location="bottom">{{ toast.text }}</v-snackbar>
    <NewOrgDialog v-model="newOrgDialog" />
  </div>
</template>

<style scoped lang="scss">
.zk-settings {
  max-width: 1080px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;

  &__layout {
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr);
    gap: 28px;
    align-items: start;
    @media (max-width: 959px) { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  }
  &__nav {
    display: flex;
    flex-direction: column;
    gap: 4px;
    position: sticky;
    top: 88px;
    @media (max-width: 959px) {
      position: static;
      flex-direction: row;
      overflow-x: auto;
    }
  }
  &__tab {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 12px;
    font-size: 0.92rem;
    text-align: left;
    white-space: nowrap;
    color: rgba(var(--v-theme-on-surface), 0.72);
    transition: background-color 140ms var(--zk-ease);
    &:hover { background: rgba(var(--v-theme-on-surface), 0.05); }
    &.is-active {
      color: rgb(var(--v-theme-primary));
      background: rgba(var(--v-theme-primary), 0.11);
      font-weight: 600;
    }
  }
  &__form {
    display: grid;
    gap: 16px;
    max-width: 520px;
  }
}

.zk-invite {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 180px auto;
  gap: 12px;
  align-items: start;
  @media (max-width: 599px) { grid-template-columns: minmax(0, 1fr); }
}

.zk-devices, .zk-members {
  list-style: none;
  padding: 0;
  margin: 0;
  li {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 0;
    & + li { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  }
}
.zk-devices__icon {
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.min-w-0 { min-width: 0; }
</style>
