<script setup lang="ts">
import { mdiLockReset, mdiArrowLeft, mdiEmailCheckOutline, mdiAlertCircleOutline } from '@mdi/js'

definePageMeta({ layout: 'auth', open: true })
useHead({ title: 'Mot de passe oublié · ZALEKO' })

const route = useRoute()
const email = ref(typeof route.query.email === 'string' ? normalizeEmail(route.query.email) : '')
const emailError = ref<string | null>(null)
const formError = ref<string | null>(null)
const busy = ref(false)
const sentTo = ref<string | null>(null)
const field = ref<{ focus: () => void } | null>(null)

async function submit() {
  const v = normalizeEmail(email.value)
  if (!v) { emailError.value = 'Saisissez votre adresse e-mail.'; field.value?.focus(); return }
  if (!EMAIL_RE.test(v)) { emailError.value = 'Cette adresse e-mail ne semble pas valide.'; field.value?.focus(); return }
  busy.value = true
  formError.value = null
  try {
    // Réponse identique que le compte existe ou non : on ne révèle pas qui est inscrit.
    await api('/api/auth/password/forgot', { method: 'POST', body: { email: v } })
    sentTo.value = v
  } catch (e) {
    formError.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

onMounted(() => field.value?.focus())
</script>

<template>
  <div>
    <Transition name="zk-step" mode="out-in">
      <section v-if="!sentTo" key="form">
        <div class="zk-badge-icon"><v-icon :icon="mdiLockReset" size="26" /></div>
        <h1 class="zk-title">Mot de passe oublié</h1>
        <p class="zk-lead">Indiquez l'adresse de votre compte : nous vous enverrons un lien pour choisir un nouveau mot de passe.</p>

        <form novalidate @submit.prevent="submit">
          <AuthField
            id="forgot-email" ref="field" v-model="email" label="Adresse e-mail" type="email"
            name="username" autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false"
            placeholder="nom@exemple.com" :error="emailError" :disabled="busy" @update:model-value="emailError = null"
          />
          <Transition name="zk-fade">
            <div v-if="formError" class="zk-alert" role="alert"><v-icon :icon="mdiAlertCircleOutline" size="18" /><span>{{ formError }}</span></div>
          </Transition>
          <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-6" :loading="busy">Envoyer le lien</v-btn>
        </form>
      </section>

      <section v-else key="sent" role="status">
        <div class="zk-badge-icon"><v-icon :icon="mdiEmailCheckOutline" size="26" /></div>
        <h1 class="zk-title">Vérifiez votre boîte de réception</h1>
        <p class="zk-lead">
          Si un compte ZALEKO existe pour <strong class="zk-strong">{{ sentTo }}</strong>, un lien de réinitialisation vient d'y être envoyé.
          Il reste valable 30 minutes et ne fonctionne qu'une fois.
        </p>
        <p class="zk-note">Rien reçu après quelques minutes ? Vérifiez les courriers indésirables ou
          <button type="button" class="zk-link-btn" @click="sentTo = null">réessayez</button>.
        </p>
      </section>
    </Transition>

    <NuxtLink :to="{ path: '/connexion', query: EMAIL_RE.test(normalizeEmail(email)) ? { email: normalizeEmail(email) } : {} }" class="zk-back mt-8">
      <v-icon :icon="mdiArrowLeft" size="16" /> Retour à la connexion
    </NuxtLink>
  </div>
</template>
