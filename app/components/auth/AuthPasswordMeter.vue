<script setup lang="ts">
import { mdiCheckCircle, mdiCircleOutline, mdiCloseCircle } from '@mdi/js'

// Jauge + règles du mot de passe (même moteur que le serveur). Réutilisée : inscription, réinitialisation, paramètres.
const props = defineProps<{ password: string, name: string, email: string, touched?: boolean }>()
const emit = defineEmits<{ report: [r: PasswordReport | null] }>()
const report = ref<PasswordReport | null>(null)
let seq = 0
watch(() => [props.password, props.name, props.email], async () => {
  const id = ++seq
  if (!props.password) { report.value = null; emit('report', null); return }
  const r = await evaluatePassword(props.password, props.name, props.email)
  if (id === seq) { report.value = r; emit('report', r) }
}, { immediate: true })
onMounted(preloadPasswordEngine)

const meter = computed(() => {
  const r = report.value
  if (!r) return { level: 0, label: '', color: '' }
  const lvl = !r.ok ? Math.min(Math.max(1, r.length ? r.score : 1), 2) : r.score >= 4 ? 4 : 3
  return { level: lvl, label: ['', 'Trop faible', 'Faible', 'Correct', 'Excellent'][lvl]!, color: ['', 'error', 'warning', 'success', 'success'][lvl]! }
})
const rules = computed(() => [
  { ok: report.value?.length ?? false, text: `Au moins ${PASSWORD_MIN} caractères` },
  { ok: report.value?.personal ?? false, text: 'Sans votre nom ni votre adresse e-mail' },
  { ok: report.value?.strong ?? false, text: 'Difficile à deviner' },
])
const bad = (ok: boolean) => !ok && props.touched && !!props.password
</script>

<template>
  <div>
    <div class="zk-meter" :class="`is-${meter.color}`" aria-hidden="true">
      <span v-for="i in 4" :key="i" :class="{ on: password && i <= meter.level }" />
    </div>
    <div class="zk-meter__row">
      <ul class="zk-rules" aria-live="polite">
        <li v-for="r in rules" :key="r.text" :class="{ ok: r.ok, ko: bad(r.ok) }">
          <v-icon :icon="r.ok ? mdiCheckCircle : bad(r.ok) ? mdiCloseCircle : mdiCircleOutline" size="15" />
          {{ r.text }}
        </li>
      </ul>
      <span v-if="password && meter.label" class="zk-meter__label" :class="`text-${meter.color}`">{{ meter.label }}</span>
    </div>
  </div>
</template>

<style scoped lang="scss">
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
  &__row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-top: 10px; }
  &__label { flex: none; font-size: 0.78rem; font-weight: 600; }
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
    .v-icon { opacity: 0.55; }
    &.ok { color: rgb(var(--v-theme-success)); .v-icon { opacity: 1; } }
    &.ko { color: rgb(var(--v-theme-error)); .v-icon { opacity: 1; } }
  }
}
</style>
