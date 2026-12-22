<script setup lang="ts">
import { mdiEmailFastOutline, mdiAlertCircleOutline, mdiCheckCircleOutline } from '@mdi/js'

definePageMeta({ layout: 'auth', verification: true })
useHead({ title: 'Vérifiez votre e-mail · ZALEKO' })

const route = useRoute()
const session = useSession()
const resend = useCountdown()
const code = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
const info = ref<string | null>(null)
const shake = ref(false)
const input = ref<{ focus: () => void } | null>(null)

async function verify() {
  if (busy.value || code.value.length !== 6) return
  busy.value = true
  error.value = null
  try {
    await api('/api/auth/verify', { method: 'POST', body: { code: code.value } })
    await session.refresh()
    await navigateTo(safeNext(route.query.suite), { replace: true })
  } catch (e) {
    error.value = errorMessage(e)
    code.value = ''
    shake.value = false
    nextTick(() => { shake.value = true; input.value?.focus() })
  } finally {
    busy.value = false
  }
}

async function sendAgain() {
  if (resend.remaining.value) return
  error.value = null
  info.value = null
  try {
    const r = await api<{ retryAfter?: number }>('/api/auth/verify/send', { method: 'POST' })
    info.value = 'Nouveau code envoyé. Le précédent ne fonctionne plus.'
    resend.start(r.retryAfter ?? 60)
    code.value = ''
    input.value?.focus()
  } catch (e) {
    const wait = retryAfterOf(e)
    if (wait) resend.start(wait)
    error.value = errorMessage(e)
  }
}

onMounted(() => {
  resend.start(60) // un code vient d'être envoyé à l'inscription
  input.value?.focus()
})
</script>

<template>
  <div>
    <div class="zk-verify-icon"><v-icon :icon="mdiEmailFastOutline" size="26" /></div>
    <h1 class="zk-title">Vérifiez votre e-mail</h1>
    <p class="zk-lead">
      Nous avons envoyé un code à 6 chiffres à<br>
      <strong class="zk-verify-mail">{{ session.user.value?.email }}</strong>
    </p>

    <form novalidate @submit.prevent="verify">
      <AuthCodeInput ref="input" v-model="code" :disabled="busy" :error="shake && !!error" @complete="verify" />

      <Transition name="zk-fade" mode="out-in">
        <div v-if="error" key="e" class="zk-alert" role="alert">
          <v-icon :icon="mdiAlertCircleOutline" size="18" /><span>{{ error }}</span>
        </div>
        <div v-else-if="info" key="i" class="zk-alert zk-alert--ok" role="status">
          <v-icon :icon="mdiCheckCircleOutline" size="18" /><span>{{ info }}</span>
        </div>
      </Transition>

      <v-btn type="submit" color="primary" size="large" block class="zk-cta mt-6" :loading="busy" :disabled="code.length !== 6">Vérifier</v-btn>
    </form>

    <p class="zk-switch">
      Rien reçu ? Regardez dans les courriers indésirables, ou
      <button v-if="!resend.remaining.value" type="button" class="zk-link-btn" @click="sendAgain">renvoyez le code</button>
      <span v-else class="zk-muted">renvoyez-le dans {{ resend.label.value }}</span>.
    </p>
    <p class="zk-note text-center">
      Ce n'est pas la bonne adresse ?
      <button type="button" class="zk-link-btn" @click="session.logout()">Se déconnecter</button>
    </p>
  </div>
</template>

<style scoped lang="scss">
.zk-verify-icon {
  width: 52px;
  height: 52px;
  margin-bottom: 20px;
  display: grid;
  place-items: center;
  border-radius: var(--zk-radius);
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.1);
}
.zk-verify-mail {
  color: rgb(var(--v-theme-on-surface));
  word-break: break-all;
}
</style>
