<script setup lang="ts">
import {
  mdiEyeOffOutline, mdiEyeOutline, mdiAlertCircleOutline, mdiLinkVariantOff, mdiEmailCheckOutline, mdiDomain,
  mdiCheckCircleOutline, mdiClockAlertOutline, mdiCancel, mdiArrowLeft,
} from '@mdi/js'

definePageMeta({ layout: 'auth', open: true })
useHead({ title: 'Invitation · ZALEKO', meta: [{ name: 'referrer', content: 'no-referrer' }] })

// Le lien arrive dans le fragment (#jeton=…) : jamais envoyé au serveur dans l'URL (ni journaux, ni Referer).
// Il est retiré de la barre d'adresse et gardé le temps de la session du navigateur, pour survivre à la connexion.
const KEY = 'zk-invite'
interface Inspect { id: string, status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'REVOKED', org: string, inviter: string, role: 'admin' | 'member', email: string, hasAccount: boolean, expiresAt: string }

const session = useSession()
const { remember } = useRememberedAccounts()
const token = ref<string | null>(null)
const inv = ref<Inspect | null>(null)
const state = ref<'loading' | 'invalid' | 'ready'>('loading')
const loadError = ref<string | null>(null)

const name = ref('')
const password = ref('')
const show = ref(false)
const busy = ref<'accept' | 'reject' | 'signup' | null>(null)
const touched = ref(false)
const nameError = ref<string | null>(null)
const passwordError = ref<string | null>(null)
const formError = ref<string | null>(null)
const nameField = ref<{ focus: () => void } | null>(null)
const passwordField = ref<{ focus: () => void } | null>(null)
const website = ref('')

const roleText = computed(() => (inv.value?.role === 'admin' ? 'administrateur' : 'membre'))
const me = computed(() => session.user.value)
const mine = computed(() => !!me.value && !!inv.value && me.value.email.toLowerCase() === inv.value.email.toLowerCase())
const expires = computed(() => (inv.value ? new Date(inv.value.expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : ''))

onMounted(async () => {
  const m = /(?:^|[#&])jeton=([A-Za-z0-9_-]{20,100})/.exec(location.hash)
  if (m) {
    sessionStorage.setItem(KEY, m[1]!)
    history.replaceState(history.state, '', location.pathname)
  }
  token.value = m?.[1] ?? sessionStorage.getItem(KEY)
  if (!token.value) { state.value = 'invalid'; loadError.value = 'Ce lien est incomplet. Ouvrez à nouveau le lien reçu par e-mail.'; return }
  try {
    inv.value = await api<Inspect>('/api/invitations/inspect', { method: 'POST', body: { token: token.value } })
    state.value = 'ready'
    nextTick(() => nameField.value?.focus())
  } catch (e) {
    sessionStorage.removeItem(KEY)
    state.value = 'invalid'
    loadError.value = errorMessage(e)
  }
})

async function joined(orgId: string) {
  sessionStorage.removeItem(KEY)
  await session.refresh()
  session.selectOrg(orgId)
  await navigateTo('/', { replace: true })
}

async function answer(accept: boolean) {
  if (busy.value || !inv.value) return
  busy.value = accept ? 'accept' : 'reject'
  formError.value = null
  try {
    const r = await api<{ orgId: string }>(`/api/invitations/${inv.value.id}/${accept ? 'accept' : 'reject'}`, { method: 'POST' })
    if (accept) await joined(r.orgId)
    else { sessionStorage.removeItem(KEY); inv.value = { ...inv.value, status: 'REJECTED' } }
  } catch (e) {
    formError.value = errorMessage(e)
  } finally {
    busy.value = null
  }
}

async function signup() {
  if (busy.value || !inv.value || !token.value) return
  touched.value = true
  const n = name.value.replace(/\s+/g, ' ').trim()
  nameError.value = n.length < 2 ? 'Indiquez votre nom (2 caractères minimum).' : null
  const r = password.value ? await evaluatePassword(password.value, n, inv.value.email) : null
  passwordError.value = !r ? 'Choisissez un mot de passe.' : r.ok ? null : passwordProblem(r)
  if (nameError.value) { nameField.value?.focus(); return }
  if (passwordError.value) { passwordField.value?.focus(); return }
  busy.value = 'signup'
  formError.value = null
  try {
    const res = await api<{ orgId: string, displayName: string, email: string }>('/api/invitations/signup', {
      method: 'POST', body: { token: token.value, displayName: n, password: password.value, website: website.value || undefined },
    })
    remember(res.email, res.displayName)
    await joined(res.orgId)
  } catch (e) {
    const f = fieldOf(e)
    const msg = errorMessage(e)
    if (f === 'password') { passwordError.value = msg; passwordField.value?.focus() }
    else if (f === 'name') { nameError.value = msg; nameField.value?.focus() }
    else {
      formError.value = msg
      if (codeOf(e) === 'ACCOUNT_EXISTS' && inv.value) inv.value = { ...inv.value, hasAccount: true }
    }
  } finally {
    busy.value = null
  }
}

const loginTo = computed(() => ({ path: '/connexion', query: { email: inv.value?.email ?? '', suite: '/invitation' } }))
</script>

<template>
  <div>
    <section v-if="state === 'loading'" aria-live="polite">
      <v-skeleton-loader type="heading, paragraph, button" />
    </section>

    <!-- Lien inconnu, remplacé ou incomplet -->
    <section v-else-if="state === 'invalid'" role="alert">
      <div class="zk-badge-icon zk-badge-icon--error"><v-icon :icon="mdiLinkVariantOff" size="26" /></div>
      <h1 class="zk-title">Lien non valable</h1>
      <p class="zk-lead">{{ loadError }}</p>
      <p class="zk-note">Un nouvel envoi remplace le précédent : seul le lien du dernier e-mail fonctionne. Demandez à la personne qui vous a invité de vous renvoyer l'invitation.</p>
      <v-btn to="/connexion" color="primary" size="large" block class="zk-cta mt-6">Aller à la connexion</v-btn>
    </section>

    <template v-else-if="inv">
      <!-- Invitation déjà traitée -->
      <section v-if="inv.status !== 'PENDING'" role="status">
        <div class="zk-badge-icon" :class="inv.status === 'ACCEPTED' ? '' : 'zk-badge-icon--error'">
          <v-icon :icon="inv.status === 'ACCEPTED' ? mdiCheckCircleOutline : inv.status === 'EXPIRED' ? mdiClockAlertOutline : mdiCancel" size="26" />
        </div>
        <h1 class="zk-title">
          {{ inv.status === 'ACCEPTED' ? 'Invitation déjà acceptée' : inv.status === 'EXPIRED' ? 'Invitation expirée' : inv.status === 'REJECTED' ? 'Invitation refusée' : 'Invitation annulée' }}
        </h1>
        <p class="zk-lead">
          <template v-if="inv.status === 'ACCEPTED'">Cette invitation à rejoindre <strong class="zk-strong">{{ inv.org }}</strong> a déjà été utilisée. Un lien ne sert qu'une seule fois.</template>
          <template v-else-if="inv.status === 'EXPIRED'">L'invitation à rejoindre <strong class="zk-strong">{{ inv.org }}</strong> n'est plus valable. Demandez à {{ inv.inviter }} de vous la renvoyer : un nouveau lien vous sera envoyé.</template>
          <template v-else-if="inv.status === 'REJECTED'">Vous avez refusé de rejoindre <strong class="zk-strong">{{ inv.org }}</strong>. Pour changer d'avis, demandez une nouvelle invitation.</template>
          <template v-else>{{ inv.inviter }} a annulé cette invitation à rejoindre <strong class="zk-strong">{{ inv.org }}</strong>.</template>
        </p>
        <v-btn :to="me ? '/' : '/connexion'" color="primary" size="large" block class="zk-cta mt-6">{{ me ? 'Ouvrir ZALEKO' : 'Aller à la connexion' }}</v-btn>
      </section>

      <!-- Invitation en attente -->
      <section v-else>
        <div class="zk-badge-icon"><v-icon :icon="mdiDomain" size="26" /></div>
        <h1 class="zk-title">Rejoindre « {{ inv.org }} »</h1>
        <p class="zk-lead">
          <strong class="zk-strong">{{ inv.inviter }}</strong> vous invite comme <strong class="zk-strong">{{ roleText }}</strong>.
          Invitation valable jusqu'au {{ expires }}.
        </p>

        <div v-if="formError" class="zk-alert" role="alert"><v-icon :icon="mdiAlertCircleOutline" size="18" /><span>{{ formError }}</span></div>

        <!-- Compte connecté, bonne adresse -->
        <template v-if="mine">
          <template v-if="me?.emailVerified">
            <v-btn color="primary" size="large" block class="zk-cta mt-4" :loading="busy === 'accept'" :disabled="!!busy" @click="answer(true)">Accepter et rejoindre</v-btn>
            <v-btn variant="text" size="large" block class="mt-2" :loading="busy === 'reject'" :disabled="!!busy" @click="answer(false)">Refuser</v-btn>
          </template>
          <template v-else>
            <p class="zk-note">Confirmez d'abord votre adresse e-mail pour pouvoir répondre à cette invitation.</p>
            <v-btn to="/verification" color="primary" size="large" block class="zk-cta mt-4">Confirmer mon adresse</v-btn>
          </template>
        </template>

        <!-- Connecté avec une autre adresse -->
        <template v-else-if="me">
          <div class="zk-alert" role="alert">
            <v-icon :icon="mdiAlertCircleOutline" size="18" />
            <span>Cette invitation est destinée à <strong>{{ inv.email }}</strong>, mais vous êtes connecté avec <strong>{{ me.email }}</strong>.</span>
          </div>
          <v-btn color="primary" size="large" block class="zk-cta mt-4" @click="session.logout()">Changer de compte</v-btn>
        </template>

        <!-- Non connecté, compte existant -->
        <template v-else-if="inv.hasAccount">
          <p class="zk-note">Connectez-vous avec <strong>{{ inv.email }}</strong> pour accepter ou refuser. Vous reviendrez ici automatiquement.</p>
          <v-btn :to="loginTo" color="primary" size="large" block class="zk-cta mt-4">Se connecter</v-btn>
        </template>

        <!-- Non connecté, pas de compte : création immédiate -->
        <form v-else novalidate @submit.prevent="signup">
          <div class="zk-sr" aria-hidden="true">
            <label for="website">Site web</label>
            <input id="website" v-model="website" name="website" type="text" tabindex="-1" autocomplete="off">
          </div>
          <div class="zk-fixed-email">
            <v-icon :icon="mdiEmailCheckOutline" size="20" />
            <div>
              <div class="text-caption zk-muted">Adresse de l'invitation</div>
              <div class="font-weight-semibold">{{ inv.email }}</div>
            </div>
          </div>
          <AuthField id="inv-name" ref="nameField" v-model="name" label="Votre nom" name="name" autocomplete="name" :error="nameError" :disabled="!!busy" @update:model-value="nameError = null" />
          <AuthField
            id="inv-password" ref="passwordField" v-model="password" label="Mot de passe" :type="show ? 'text' : 'password'" name="new-password"
            autocomplete="new-password" :error="passwordError" :disabled="!!busy" @update:model-value="passwordError = null" @blur="touched = true"
          >
            <template #append-inner>
              <button type="button" class="zk-eye" :aria-pressed="show" :aria-label="show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'" @click="show = !show">
                <v-icon :icon="show ? mdiEyeOffOutline : mdiEyeOutline" size="20" />
              </button>
            </template>
            <template #below>
              <AuthPasswordMeter :password="password" :name="name" :email="inv.email" :touched="touched" />
            </template>
          </AuthField>
          <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-6" :loading="busy === 'signup'">Créer mon compte et rejoindre</v-btn>
          <p class="zk-note mt-4">Votre adresse est confirmée par ce lien reçu dans votre boîte e-mail. Vous aurez aussi votre propre espace personnel.</p>
        </form>
      </section>
    </template>

    <NuxtLink v-if="state !== 'loading'" to="/connexion" class="zk-back mt-8"><v-icon :icon="mdiArrowLeft" size="16" /> Retour à la connexion</NuxtLink>
  </div>
</template>

<style scoped lang="scss">
.zk-fixed-email {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 16px;
  border-radius: var(--zk-radius);
  background: rgba(var(--v-theme-primary), 0.08);
  color: rgb(var(--v-theme-primary));
  > div { color: rgb(var(--v-theme-on-surface)); }
}
</style>
