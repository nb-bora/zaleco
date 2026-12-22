<script setup lang="ts">
// Saisie d'un code à usage unique, comme les grands services :
// cases séparées, passage automatique, collage du code entier, remplissage automatique
// depuis le SMS/e-mail sur mobile (autocomplete="one-time-code"), envoi dès la 6e case.
const props = withDefaults(defineProps<{ length?: number, disabled?: boolean, error?: boolean }>(), { length: 6 })
const emit = defineEmits<{ complete: [code: string] }>()
const model = defineModel<string>({ default: '' })
const boxes = ref<HTMLInputElement[]>([])

const digits = computed(() => Array.from({ length: props.length }, (_, i) => model.value[i] ?? ''))

function setFrom(index: number, raw: string) {
  const clean = raw.replace(/\D/g, '')
  if (!clean) return
  const chars = model.value.padEnd(props.length, ' ').split('')
  for (let k = 0; k < clean.length && index + k < props.length; k++) chars[index + k] = clean[k]!
  // Valeur calculée localement : avec defineModel, model.value ne reflète la nouvelle valeur
  // qu'après la mise à jour du parent (relire model.value ici donnerait l'ancienne).
  const value = chars.join('').replace(/\s+$/, '').replace(/ /g, '')
  model.value = value
  const next = Math.min(index + clean.length, props.length - 1)
  nextTick(() => boxes.value[next]?.focus())
  if (value.length === props.length) nextTick(() => emit('complete', value))
}

function onInput(i: number, e: Event) {
  const el = e.target as HTMLInputElement
  const v = el.value
  el.value = digits.value[i] ?? ''
  setFrom(i, v.slice(-props.length))
}

function onKey(i: number, e: KeyboardEvent) {
  if (e.key === 'Backspace') {
    e.preventDefault()
    const chars = model.value.split('')
    if (chars[i]) chars.splice(i, 1)
    else if (i > 0) { chars.splice(i - 1, 1); boxes.value[i - 1]?.focus() }
    model.value = chars.join('')
  } else if (e.key === 'ArrowLeft' && i > 0) boxes.value[i - 1]?.focus()
  else if (e.key === 'ArrowRight' && i < props.length - 1) boxes.value[i + 1]?.focus()
}

function onPaste(i: number, e: ClipboardEvent) {
  e.preventDefault()
  setFrom(i, e.clipboardData?.getData('text') ?? '')
}

defineExpose({ focus: () => boxes.value[Math.min(model.value.length, props.length - 1)]?.focus() })
</script>

<template>
  <div class="zk-code" :class="{ 'zk-code--error': error }" role="group" aria-label="Code de vérification à 6 chiffres">
    <input
      v-for="(d, i) in digits" :key="i" :ref="(el) => { if (el) boxes[i] = el as HTMLInputElement }"
      :value="d" :disabled="disabled" class="zk-code__box" :class="{ filled: !!d }"
      type="text" inputmode="numeric" pattern="[0-9]*" maxlength="6"
      :autocomplete="i === 0 ? 'one-time-code' : 'off'" :aria-label="`Chiffre ${i + 1} sur ${length}`"
      @input="onInput(i, $event)" @keydown="onKey(i, $event)" @paste="onPaste(i, $event)" @focus="($event.target as HTMLInputElement).select()"
    >
  </div>
</template>

<style scoped lang="scss">
.zk-code {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;

  &__box {
    width: 100%;
    aspect-ratio: 1 / 1.15;
    max-height: 64px;
    text-align: center;
    font-size: 1.6rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: rgb(var(--v-theme-on-surface));
    background: rgb(var(--v-theme-surface));
    border: 1px solid rgba(var(--v-border-color), 0.2);
    border-radius: var(--zk-radius);
    outline: none;
    caret-color: rgb(var(--v-theme-primary));
    transition: border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease), transform 140ms var(--zk-ease);
    &:focus {
      border-color: rgb(var(--v-theme-primary));
      box-shadow: 0 0 0 4px rgba(var(--v-theme-primary), 0.14);
    }
    &.filled { border-color: rgba(var(--v-theme-primary), 0.55); }
    &:disabled { opacity: 0.6; }
  }
  &--error &__box {
    border-color: rgb(var(--v-theme-error));
    animation: zk-shake 320ms var(--zk-ease);
  }
}
@keyframes zk-shake {
  20%, 60% { transform: translateX(-3px); }
  40%, 80% { transform: translateX(3px); }
}
</style>
