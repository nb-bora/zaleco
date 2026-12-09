<script setup lang="ts">
import { mdiEyeOffOutline, mdiEyeOutline, mdiCheckCircle, mdiCircleOutline, mdiCloseCircle, mdiAlertCircleOutline, mdiKeyboardCaps, mdiAccountOutline, mdiEmailOutline, mdiLockOutline } from '@mdi/js'

definePageMeta({ layout: 'auth', public: true })
useHead({ title: 'Créer un compte · ZALEKO' })

const route = useRoute()
const session = useSession()
const { remember } = useRememberedAccounts()
const { capsLock, trackCapsLock } = useCapsLock()
const countdown = useCountdown()

const name = ref('')
const email = ref(typeof route.query.email === 'string' ? normalizeEmail(route.query.email) : '')
const password = ref('')
const website = ref('') // piège à robots (invisible)
const show = ref(false)
const busy = ref(false)
const formError = ref<string | null>(null)
const errors = reactive<Record<'name' | 'email' | 'password', string | null>>({ name: null, email: null, password: null })
// « Récompenser tôt, punir tard » : une erreur n'apparaît qu'après avoir quitté le champ ou tenté l'envoi.
const touched = reactive({ name: false, email: false, password: false })
const emailExists = ref(false)

const nameField = ref<{ focus: () => void } | null>(null)
const emailField = ref<{ focus: () => void } | null>(null)
const passwordField = ref<{ focus: () => void } | null>(null)

const suggestion = computed(() => suggestEmail(email.value))
const locked = computed(() => countdown.remaining.value > 0)

// ---------------------------------------------------------------- validation
function checkName() {
  const v = name.value.replace(/\s+/g, ' ').trim()
  return v.length < 2 ? 'Indiquez votre nom (2 caractères minimum).' : v.length > 80 ? '80 caractères maximum.' : null
}
function checkEmail() {
  const v = normalizeEmail(email.value)
  return !v ? 'Saisissez votre adresse e-mail.' : !EMAIL_RE.test(v) ? 'Cette adresse e-mail ne semble pas valide.' : null
}

// ---------------------------------------------------------------- robustesse du mot de passe (en direct)
const report = ref<PasswordReport | null>(null)
let seq = 0
watch([password, name, email], async () => {
  const id = ++seq
  if (!password.value) { report.value = null; return }
  const r = await evaluatePassword(password.value, name.value, email.value)
  if (id === seq) report.value = r // ignore les résultats arrivés dans le désordre
  if (touched.password) errors.password = r.ok ? null : passwordProblem(r)
})

const meter = computed(() => {
  const r = report.value
  if (!r) return { level: 0, label: '', color: '' }
  const level = !r.length ? 1 : Math.max(1, r.score)
  const labels = ['', 'Trop faible', 'Faible', 'Correct', 'Excellent']
  const colors = ['', 'error', 'warning', 'success', 'success']
  const lvl = !r.ok ? Math.min(level, 2) : r.score >= 4 ? 4 : 3
  return { level: lvl, label: labels[lvl]!, color: colors[lvl]! }
})

const rules = computed(() => {
  const r = report.value
  return [
    { ok: r?.length ?? false, text: `Au moins ${PASSWORD_MIN} caractères` },
    { ok: r ? r.personal : false, text: 'Sans votre nom ni votre adresse e-mail' },
    { ok: r?.strong ?? false, text: 'Difficile à deviner' },
  ]
})

function blur(field: 'name' | 'email' | 'password') {
  touched[field] = true
  if (field === 'name') errors.name = checkName()
  if (field === 'email') errors.email = checkEmail()
  if (field === 'password' && report.value) errors.password = report.value.ok ? null : passwordProblem(report.value)
  if (field === 'password' && !password.value) errors.password = null
}

// ---------------------------------------------------------------- envoi
async function submit() {
  if (busy.value || locked.value) return
  touched.name = touched.email = touched.password = true
  errors.name = checkName()
  errors.email = checkEmail()
  const r = password.value ? await evaluatePassword(password.value, name.value, email.value) : null
  errors.password = !r ? 'Choisissez un mot de passe.' : r.ok ? null : passwordProblem(r)
  // Focus sur le premier champ en erreur (comportement attendu au clavier et au lecteur d'écran).
  const first = errors.name ? nameField : errors.email ? emailField : errors.password ? passwordField : null
  if (first) { first.value?.focus(); return }

  busy.value = true
  formError.value = null
  emailExists.value = false
  try {
    await api('/api/auth/register', {
      method: 'POST',
      body: { displayName: name.value, email: normalizeEmail(email.value), password: password.value, website: website.value || undefined },
    })
    remember(normalizeEmail(email.value), name.value.replace(/\s+/g, ' ').trim())
    await session.refresh()
    // Étape suivante : confirmer l'adresse avec le code reçu par e-mail.
    await navigateTo({ path: '/verification', query: route.query.suite ? { suite: route.query.suite } : {} }, { replace: true })
  } catch (e) {
    const field = fieldOf(e)
    const msg = errorMessage(e)
    const wait = retryAfterOf(e)
    if (wait) countdown.start(wait)
    if (field === 'email' || field === 'name' || field === 'password') {
      errors[field] = msg
      if (field === 'email' && statusOf(e) === 409) emailExists.value = true
      ;({ name: nameField, email: emailField, password: passwordField })[field].value?.focus()
    } else {
      formError.value = msg
    }
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  preloadPasswordEngine()
  nameField.value?.focus()
})

const loginLink = computed(() => ({ path: '/connexion', query: { ...(EMAIL_RE.test(normalizeEmail(email.value)) ? { email: normalizeEmail(email.value) } : {}), ...(route.query.suite ? { suite: route.query.suite } : {}) } }))
</script>

<template>
  <div class="zk-signup">
    <h1 class="zk-title">Créer votre compte</h1>
    <p class="zk-lead">Gratuit. Votre espace de travail est prêt en un instant.</p>

    <form novalidate @submit.prevent="submit">
      <!-- Piège à robots : hors écran, ignoré par les humains et les lecteurs d'écran. -->
      <div class="zk-sr" aria-hidden="true">
        <label for="website">Site web</label>
        <input id="website" v-model="website" name="website" type="text" tabindex="-1" autocomplete="off">
      </div>

      <div class="zk-signup__fields">
        <AuthField
          id="su-name" ref="nameField" v-model="name" label="Nom complet" :prepend-inner-icon="mdiAccountOutline" name="name" autocomplete="name"
          autocapitalize="words" maxlength="80" placeholder="Awa Ngono" :disabled="busy"
          :error="touched.name ? errors.name : null" @blur="blur('name')"
          @update:model-value="touched.name && (errors.name = checkName())"
        />

        <AuthField
          id="su-email" ref="emailField" v-model="email" label="Adresse e-mail" type="email" :prepend-inner-icon="mdiEmailOutline"
          name="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false"
          placeholder="nom@exemple.com" :disabled="busy" :error="touched.email ? errors.email : null"
          @blur="blur('email')" @update:model-value="emailExists = false; touched.email && (errors.email = checkEmail())"
        >
          <template #below>
            <p v-if="suggestion" class="zk-suggest">
              Vouliez-vous dire <button type="button" @click="email = suggestion!; errors.email = null">{{ suggestion }}</button> ?
            </p>
            <p v-if="emailExists" class="zk-suggest">
              <NuxtLink :to="loginLink" class="zk-inline-link">Se connecter avec cette adresse</NuxtLink>
            </p>
          </template>
        </AuthField>

        <AuthField
          id="su-password" ref="passwordField" v-model="password" label="Mot de passe" :prepend-inner-icon="mdiLockOutline" :type="show ? 'text' : 'password'"
          name="new-password" autocomplete="new-password" :disabled="busy" :maxlength="PASSWORD_MAX"
          :error="touched.password ? errors.password : null" aria-describedby="su-password-rules"
          @blur="blur('password')" @keydown="trackCapsLock" @keyup="trackCapsLock"
        >
          <template #append-inner>
            <button type="button" class="zk-eye" :aria-pressed="show" :aria-label="show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'" @click="show = !show">
              <v-icon :icon="show ? mdiEyeOffOutline : mdiEyeOutline" size="20" />
            </button>
          </template>
          <template #below>
            <p v-if="capsLock" class="zk-caps"><v-icon :icon="mdiKeyboardCaps" size="16" /> Verrouillage majuscule activé</p>

            <div class="zk-meter" :class="`is-${meter.color}`" aria-hidden="true">
              <span v-for="i in 4" :key="i" :class="{ on: password && i <= meter.level }" />
            </div>
            <div class="zk-meter__row">
              <ul id="su-password-rules" class="zk-rules" aria-live="polite">
                <li v-for="r in rules" :key="r.text" :class="{ ok: r.ok, ko: !r.ok && touched.password && password }">
                  <v-icon :icon="r.ok ? mdiCheckCircle : !r.ok && touched.password && password ? mdiCloseCircle : mdiCircleOutline" size="15" />
                  {{ r.text }}
                </li>
              </ul>
              <span v-if="password && meter.label" class="zk-meter__label" :class="`text-${meter.color}`">{{ meter.label }}</span>
            </div>
          </template>
        </AuthField>
      </div>

      <Transition name="zk-fade">
        <div v-if="formError" class="zk-alert" role="alert">
          <v-icon :icon="mdiAlertCircleOutline" size="18" />
          <span>
            {{ formError }}
            <template v-if="locked"><br><strong>Nouvel essai possible dans {{ countdown.label.value }}.</strong></template>
          </span>
        </div>
      </Transition>

      <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-7" :loading="busy" :disabled="locked">
        {{ locked ? `Patientez ${countdown.label.value}` : 'Créer mon compte' }}
      </v-btn>

      <p class="zk-note">
        Votre mot de passe est vérifié contre les fuites de données publiques sans jamais être transmis :
        seule une empreinte partielle anonyme est comparée.
      </p>
    </form>

    <p class="zk-switch">
      Vous avez déjà un compte ?
      <NuxtLink :to="loginLink">Se connecter</NuxtLink>
    </p>
  </div>
</template>

<style scoped lang="scss">
.zk-signup__fields {
  display: grid;
  gap: 20px;
}

.zk-inline-link {
  font-weight: 600;
  color: rgb(var(--v-theme-primary));
  text-underline-offset: 3px;
}

.zk-meter {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin-top: 12px;
  span {
    height: 4px;
    border-radius: 2px;
    background: rgba(var(--v-theme-on-surface), 0.1);
    transition: background-color 220ms var(--zk-ease);
  }
  &.is-error span.on { background: rgb(var(--v-theme-error)); }
  &.is-warning span.on { background: rgb(var(--v-theme-warning)); }
  &.is-success span.on { background: rgb(var(--v-theme-success)); }

  &__row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-top: 10px;
  }
  &__label {
    flex: none;
    font-size: 0.78rem;
    font-weight: 600;
  }
}

.zk-rules {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
  li {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.6);
    transition: color 160ms var(--zk-ease);
    .v-icon { opacity: 0.55; }
    &.ok { color: rgb(var(--v-theme-success)); .v-icon { opacity: 1; } }
    &.ko { color: rgb(var(--v-theme-error)); .v-icon { opacity: 1; } }
  }
}
</style>
