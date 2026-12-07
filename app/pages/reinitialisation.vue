<script setup lang="ts">
import { mdiEyeOffOutline, mdiEyeOutline, mdiLockCheckOutline, mdiAlertCircleOutline, mdiLinkVariantOff, mdiArrowLeft } from '@mdi/js'

definePageMeta({ layout: 'auth', open: true })
useHead({ title: 'Nouveau mot de passe · ZALEKO', meta: [{ name: 'referrer', content: 'no-referrer' }] })

// Le jeton arrive dans le fragment (#jeton=…) : il n'est jamais envoyé au serveur dans l'URL,
// donc absent des journaux et de l'en-tête Referer. On l'efface de la barre d'adresse dès la lecture.
const session = useSession()
const { remember } = useRememberedAccounts()
const token = ref<string | null>(null)
const password = ref('')
const show = ref(false)
const busy = ref(false)
const touched = ref(false)
const report = ref<PasswordReport | null>(null)
const fieldError = ref<string | null>(null)
const linkError = ref<string | null>(null)
const field = ref<{ focus: () => void } | null>(null)

onMounted(() => {
  const m = /(?:^|[#&])jeton=([A-Za-z0-9_-]{20,100})/.exec(location.hash)
  token.value = m?.[1] ?? null
  if (m) history.replaceState(history.state, '', location.pathname)
  else linkError.value = 'Ce lien est incomplet. Ouvrez à nouveau le lien reçu par e-mail, ou demandez-en un nouveau.'
  nextTick(() => field.value?.focus())
})

async function submit() {
  if (busy.value || !token.value) return
  touched.value = true
  const r = password.value ? await evaluatePassword(password.value, '', '') : null
  fieldError.value = !r ? 'Choisissez un mot de passe.' : r.ok ? null : passwordProblem(r)
  if (fieldError.value) { field.value?.focus(); return }
  busy.value = true
  try {
    const res = await api<{ displayName: string, email: string }>('/api/auth/password/reset', { method: 'POST', body: { token: token.value, password: password.value } })
    remember(res.email, res.displayName)
    await session.refresh()
    await navigateTo('/', { replace: true })
  } catch (e) {
    if (fieldOf(e) === 'token') linkError.value = errorMessage(e)
    else { fieldError.value = errorMessage(e); field.value?.focus() }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <section v-if="linkError" role="alert">
      <div class="zk-badge-icon zk-badge-icon--error"><v-icon :icon="mdiLinkVariantOff" size="26" /></div>
      <h1 class="zk-title">Lien non valable</h1>
      <p class="zk-lead">{{ linkError }}</p>
      <v-btn to="/mot-de-passe-oublie" color="primary" size="large" block class="zk-cta mt-6">Demander un nouveau lien</v-btn>
    </section>

    <section v-else>
      <div class="zk-badge-icon"><v-icon :icon="mdiLockCheckOutline" size="26" /></div>
      <h1 class="zk-title">Choisissez un nouveau mot de passe</h1>
      <p class="zk-lead">Toutes vos sessions ouvertes seront fermées : vous resterez connecté uniquement ici.</p>

      <form novalidate @submit.prevent="submit">
        <AuthField
          id="reset-password" ref="field" v-model="password" label="Nouveau mot de passe"
          :type="show ? 'text' : 'password'" name="new-password" autocomplete="new-password"
          :error="fieldError" :disabled="busy" @update:model-value="fieldError = null" @blur="touched = true"
        >
          <template #append-inner>
            <button type="button" class="zk-eye" :aria-pressed="show" :aria-label="show ? 'Masquer le mot de passe' : 'Afficher le mot de passe'" @click="show = !show">
              <v-icon :icon="show ? mdiEyeOffOutline : mdiEyeOutline" size="20" />
            </button>
          </template>
          <template #below>
            <AuthPasswordMeter :password="password" name="" email="" :touched="touched" @report="report = $event" />
          </template>
        </AuthField>

        <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-6" :loading="busy">Enregistrer et se connecter</v-btn>
      </form>
    </section>

    <NuxtLink to="/connexion" class="zk-back mt-8"><v-icon :icon="mdiArrowLeft" size="16" /> Retour à la connexion</NuxtLink>
  </div>
</template>
