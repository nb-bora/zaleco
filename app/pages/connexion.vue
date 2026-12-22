<script setup lang="ts">
import { mdiEyeOffOutline, mdiEyeOutline, mdiArrowLeft, mdiClose, mdiAccountPlusOutline, mdiAlertCircleOutline, mdiKeyboardCaps, mdiEmailOutline, mdiLockOutline, mdiShieldCheckOutline, mdiCheckCircleOutline } from '@mdi/js'

definePageMeta({ layout: 'auth', public: true })
useHead({ title: 'Connexion · ZALEKO' })

// Parcours « identifiant d'abord » : choix du compte (si mémorisé) → e-mail → mot de passe.
type Step = 'chooser' | 'email' | 'password' | 'otp'

const route = useRoute()
const session = useSession()
const { accounts, remember: rememberAccount, forget } = useRememberedAccounts()
const { capsLock, trackCapsLock } = useCapsLock()
const countdown = useCountdown()
const resend = useCountdown()

const prefill = typeof route.query.email === 'string' ? normalizeEmail(route.query.email) : ''
const step = ref<Step>(prefill ? 'password' : accounts.value.length ? 'chooser' : 'email')
const email = ref(prefill)
const password = ref('')
const remember = ref(true)
const show = ref(false)
const busy = ref(false)
const emailError = ref<string | null>(null)
const formError = ref<string | null>(null)
const suggestion = computed(() => (step.value === 'email' ? suggestEmail(email.value) : null))

const emailField = ref<{ focus: () => void } | null>(null)
const passwordField = ref<{ focus: () => void } | null>(null)
const codeInput = ref<{ focus: () => void } | null>(null)

// Seconde étape : code reçu par e-mail (double authentification à chaque connexion).
const code = ref('')
const otpBusy = ref(false)
const otpEmail = ref('')
const otpError = ref<string | null>(null)
const otpInfo = ref<string | null>(null)
const otpDead = ref(false) // code expiré / épuisé : il faut recommencer avec le mot de passe
const shake = ref(false)
const knownName = computed(() => accounts.value.find(a => a.email === normalizeEmail(email.value))?.name ?? null)
const locked = computed(() => countdown.remaining.value > 0)

function go(next: Step) {
  formError.value = null
  step.value = next
}

// Appelé quand le nouvel écran est réellement affiché (après la transition).
function focusStep() {
  if (step.value === 'email') emailField.value?.focus()
  else if (step.value === 'password') passwordField.value?.focus()
  else if (step.value === 'otp') codeInput.value?.focus()
}

function submitEmail() {
  const v = normalizeEmail(email.value)
  if (!v) { emailError.value = 'Saisissez votre adresse e-mail.'; return }
  if (!EMAIL_RE.test(v)) { emailError.value = 'Cette adresse e-mail ne semble pas valide.'; return }
  email.value = v
  emailError.value = null
  password.value = ''
  go('password')
}

function choose(account: RememberedAccount) {
  email.value = account.email
  password.value = ''
  go('password')
}

interface LoginDone { ok: true, displayName: string, emailVerified: boolean }
interface LoginOtp { otpRequired: true, email: string, retryAfter: number, expiresIn: number }
type LoginResult = LoginDone | LoginOtp

async function finish(res: LoginDone) {
  if (remember.value) rememberAccount(email.value, res.displayName)
  await session.refresh()
  // Adresse pas encore confirmée : on passe d'abord par la vérification, en gardant la destination.
  if (!res.emailVerified) await navigateTo({ path: '/verification', query: route.query.suite ? { suite: route.query.suite } : {} }, { replace: true })
  else await navigateTo(safeNext(route.query.suite), { replace: true })
}

async function submitCode() {
  if (otpBusy.value || otpDead.value || code.value.length !== 6) return
  otpBusy.value = true
  otpError.value = null
  otpInfo.value = null
  try {
    await finish(await api<LoginDone>('/api/auth/login/verify', { method: 'POST', body: { code: code.value } }))
  } catch (e) {
    otpError.value = errorMessage(e)
    const reason = (e as { data?: { data?: { reason?: string } } })?.data?.data?.reason
    otpDead.value = reason === 'locked' || reason === 'missing'
    code.value = ''
    shake.value = false
    nextTick(() => { shake.value = true; codeInput.value?.focus() })
  } finally {
    otpBusy.value = false
  }
}

async function resendCode() {
  if (resend.remaining.value || otpDead.value) return
  otpError.value = null
  otpInfo.value = null
  try {
    const r = await api<{ retryAfter: number }>('/api/auth/login/resend', { method: 'POST' })
    otpInfo.value = 'Nouveau code envoyé. Le précédent ne fonctionne plus.'
    resend.start(r.retryAfter)
    code.value = ''
    codeInput.value?.focus()
  } catch (e) {
    const wait = retryAfterOf(e)
    if (wait) resend.start(wait)
    else otpDead.value = true
    otpError.value = errorMessage(e)
  }
}

function restart() {
  code.value = ''
  otpError.value = null
  otpInfo.value = null
  otpDead.value = false
  go('password')
}

async function submitPassword() {
  if (busy.value || locked.value) return
  if (!password.value) { formError.value = 'Saisissez votre mot de passe.'; return }
  busy.value = true
  formError.value = null
  try {
    const res = await api<LoginResult>('/api/auth/login', {
      method: 'POST',
      body: { email: email.value, password: password.value, remember: remember.value },
    })
    if ('otpRequired' in res) {
      // Mot de passe correct : aucune session n'existe encore, le code reçu par e-mail est exigé.
      otpEmail.value = res.email
      code.value = ''
      otpError.value = null
      otpInfo.value = null
      otpDead.value = false
      resend.start(res.retryAfter)
      password.value = ''
      go('otp')
    } else {
      await finish(res)
    }
  } catch (e) {
    const wait = retryAfterOf(e)
    if (wait) countdown.start(wait)
    formError.value = errorMessage(e)
    password.value = ''
    nextTick(() => passwordField.value?.focus())
  } finally {
    busy.value = false
  }
}

onMounted(focusStep)

const signupLink = computed(() => ({ path: '/inscription', query: { ...(email.value && EMAIL_RE.test(normalizeEmail(email.value)) ? { email: normalizeEmail(email.value) } : {}), ...(route.query.suite ? { suite: route.query.suite } : {}) } }))
</script>

<template>
  <div class="zk-login">
    <Transition name="zk-step" mode="out-in" @after-enter="focusStep">
      <!-- 1. Choix d'un compte mémorisé sur cet appareil -->
      <section v-if="step === 'chooser'" key="chooser" aria-labelledby="t-chooser">
        <h1 id="t-chooser" class="zk-title">Choisissez un compte</h1>
        <p class="zk-lead">pour continuer vers ZALEKO</p>

        <ul class="zk-accounts">
          <li v-for="a in accounts" :key="a.email" class="zk-accounts__row">
            <button type="button" class="zk-accounts__pick" @click="choose(a)">
              <UserAvatar :name="a.name" :id="a.email" :size="40" />
              <span class="zk-accounts__text">
                <span class="zk-accounts__name">{{ a.name }}</span>
                <span class="zk-accounts__mail">{{ a.email }}</span>
              </span>
            </button>
            <v-tooltip text="Retirer de cet appareil">
              <template #activator="{ props }">
                <v-btn v-bind="props" :icon="mdiClose" variant="text" size="small" density="comfortable" class="zk-accounts__forget" :aria-label="`Retirer ${a.email} de cet appareil`" @click="forget(a.email); if (!accounts.length) go('email')" />
              </template>
            </v-tooltip>
          </li>
          <li>
            <button type="button" class="zk-accounts__pick zk-accounts__other" @click="email = ''; go('email')">
              <span class="zk-accounts__plus"><v-icon :icon="mdiAccountPlusOutline" size="20" /></span>
              <span class="zk-accounts__name">Utiliser un autre compte</span>
            </button>
          </li>
        </ul>
      </section>

      <!-- 2. Adresse e-mail -->
      <section v-else-if="step === 'email'" key="email" aria-labelledby="t-email">
        <h1 id="t-email" class="zk-title">Connexion</h1>
        <p class="zk-lead">Heureux de vous revoir sur ZALEKO.</p>

        <form novalidate @submit.prevent="submitEmail">
          <AuthField
            id="login-email" ref="emailField" v-model="email" label="Adresse e-mail" type="email" :prepend-inner-icon="mdiEmailOutline"
            name="username" autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false"
            placeholder="nom@exemple.com" :error="emailError" @update:model-value="emailError = null"
          >
            <template #below>
              <p v-if="suggestion" class="zk-suggest">
                Vouliez-vous dire
                <button type="button" @click="email = suggestion!; emailError = null">{{ suggestion }}</button> ?
              </p>
            </template>
          </AuthField>

          <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-6">Continuer</v-btn>
        </form>

        <p class="zk-switch">
          Nouveau sur ZALEKO ?
          <NuxtLink :to="signupLink">Créer un compte</NuxtLink>
        </p>
        <button v-if="accounts.length" type="button" class="zk-back" @click="go('chooser')">
          <v-icon :icon="mdiArrowLeft" size="16" /> Comptes enregistrés sur cet appareil
        </button>
      </section>

      <!-- 3. Mot de passe -->
      <section v-else-if="step === 'password'" key="password" aria-labelledby="t-password">
        <h1 id="t-password" class="zk-title">{{ knownName ? `Bonjour ${knownName.split(' ')[0]}` : 'Bienvenue' }}</h1>

        <button type="button" class="zk-chip" :aria-label="`Changer de compte (actuel : ${email})`" @click="go(accounts.length ? 'chooser' : 'email')">
          <UserAvatar :name="knownName ?? email" :id="email" :size="24" />
          <span class="zk-chip__mail">{{ email }}</span>
          <span class="zk-chip__change">Changer</span>
        </button>

        <form novalidate @submit.prevent="submitPassword">
          <!-- Identifiant présent dans le formulaire pour les gestionnaires de mots de passe. -->
          <input type="email" name="username" autocomplete="username" :value="email" class="zk-sr" tabindex="-1" aria-hidden="true" readonly>

          <AuthField
            id="login-password" ref="passwordField" v-model="password" label="Mot de passe" :prepend-inner-icon="mdiLockOutline"
            :type="show ? 'text' : 'password'" name="password" autocomplete="current-password"
            :disabled="busy" @keydown="trackCapsLock" @keyup="trackCapsLock" @update:model-value="formError = null"
          >
            <template #aside>
              <NuxtLink :to="{ path: '/mot-de-passe-oublie', query: { email } }" class="zk-aside-link">Mot de passe oublié ?</NuxtLink>
            </template>
            <template #append-inner>
              <button type="button" class="zk-eye" :aria-pressed="show" :aria-label="show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'" @click="show = !show">
                <v-icon :icon="show ? mdiEyeOffOutline : mdiEyeOutline" size="20" />
              </button>
            </template>
            <template #below>
              <p v-if="capsLock" class="zk-caps"><v-icon :icon="mdiKeyboardCaps" size="16" /> Verrouillage majuscule activé</p>
            </template>
          </AuthField>

          <v-checkbox v-model="remember" color="primary" density="compact" hide-details class="zk-remember">
            <template #label>
              <span>Rester connecté sur cet appareil</span>
            </template>
          </v-checkbox>

          <Transition name="zk-fade">
            <div v-if="formError" class="zk-alert" role="alert" aria-live="assertive">
              <v-icon :icon="mdiAlertCircleOutline" size="18" />
              <span>
                {{ formError }}
                <template v-if="locked"><br><strong>Nouvel essai possible dans {{ countdown.label.value }}.</strong></template>
              </span>
            </div>
          </Transition>

          <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-6" :loading="busy" :disabled="locked">
            {{ locked ? `Patientez ${countdown.label.value}` : 'Se connecter' }}
          </v-btn>
        </form>

        <p class="zk-note">
          Sur un appareil partagé, décochez « Rester connecté » : la session se fermera avec le navigateur.
        </p>
      </section>

      <!-- 4. Code de connexion reçu par e-mail -->
      <section v-else key="otp" aria-labelledby="t-otp">
        <div class="zk-otp-icon"><v-icon :icon="mdiShieldCheckOutline" size="26" /></div>
        <h1 id="t-otp" class="zk-title">Confirmez votre connexion</h1>
        <p class="zk-lead">
          Nous avons envoyé un code à 6 chiffres à<br>
          <strong class="zk-strong">{{ otpEmail }}</strong>
        </p>

        <form novalidate @submit.prevent="submitCode">
          <AuthCodeInput ref="codeInput" v-model="code" :disabled="otpBusy || otpDead" :error="shake && !!otpError" @complete="submitCode" />

          <Transition name="zk-fade" mode="out-in">
            <div v-if="otpError" key="e" class="zk-alert" role="alert">
              <v-icon :icon="mdiAlertCircleOutline" size="18" /><span>{{ otpError }}</span>
            </div>
            <div v-else-if="otpInfo" key="i" class="zk-alert zk-alert--ok" role="status">
              <v-icon :icon="mdiCheckCircleOutline" size="18" /><span>{{ otpInfo }}</span>
            </div>
          </Transition>

          <v-btn v-if="otpDead" color="primary" size="large" block class="zk-cta mt-6" @click="restart">Recommencer la connexion</v-btn>
          <v-btn v-else type="submit" color="primary" size="large" block class="zk-cta mt-6" :loading="otpBusy" :disabled="code.length !== 6 || !resend.remaining.value">Se connecter</v-btn>
        </form>

        <p v-if="!otpDead && resend.remaining.value" class="zk-switch">
          Ce code est valable 2 minutes. Rien reçu ? Regardez dans les courriers indésirables ;
          un nouveau code pourra être demandé dans <strong class="zk-strong">{{ resend.label.value }}</strong>.
        </p>
        <div v-else-if="!otpDead" class="zk-expired" role="status">
          <p class="zk-switch">Le code a expiré.</p>
          <v-btn variant="tonal" color="primary" block class="mt-2" @click="resendCode">Envoyer un nouveau code</v-btn>
        </div>
        <button type="button" class="zk-back" @click="restart"><v-icon :icon="mdiArrowLeft" size="16" /> Retour</button>
        <p class="zk-note">Ce code protège votre compte : même avec votre mot de passe, personne ne peut se connecter sans l'avoir reçu dans votre boîte e-mail.</p>
      </section>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.zk-accounts {
  list-style: none;
  margin: 28px 0 0;
  padding: 0;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--zk-radius);
  overflow: hidden;
  background: rgb(var(--v-theme-surface));

  li + li { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__row { position: relative; }
  &__pick {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 52px 14px 16px;
    text-align: left;
    transition: background-color 140ms var(--zk-ease);
    &:hover { background: rgba(var(--v-theme-on-surface), 0.04); }
  }
  &__text { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  &__name { font-weight: 600; font-size: 0.95rem; }
  &__mail {
    font-size: 0.84rem;
    color: rgba(var(--v-theme-on-surface), 0.6);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &__forget {
    position: absolute;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    opacity: 0.55;
    &:hover { opacity: 1; }
  }
  &__other { padding-right: 16px; }
  &__plus {
    width: 40px;
    height: 40px;
    border-radius: var(--zk-radius);
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.1);
  }
}

.zk-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  margin: 14px 0 28px;
  padding: 4px 12px 4px 4px;
  border-radius: var(--zk-radius);
  border: 1px solid rgba(var(--v-border-color), 0.16);
  background: rgb(var(--v-theme-surface));
  transition: border-color 140ms var(--zk-ease), background-color 140ms;
  &:hover { border-color: rgba(var(--v-theme-primary), 0.5); }
  &__mail {
    font-size: 0.88rem;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &__change {
    font-size: 0.8rem;
    font-weight: 600;
    color: rgb(var(--v-theme-primary));
  }
}

.zk-remember {
  margin-top: 14px;
  margin-left: -6px;
  :deep(.v-label) { font-size: 0.9rem; opacity: 0.85; }
}

.zk-otp-icon {
  width: 52px;
  height: 52px;
  margin-bottom: 20px;
  display: grid;
  place-items: center;
  border-radius: var(--zk-radius);
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}
.zk-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  font-size: 0.85rem;
  color: rgba(var(--v-theme-on-surface), 0.65);
  &:hover { color: rgb(var(--v-theme-on-surface)); }
}
</style>
