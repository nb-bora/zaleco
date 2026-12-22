<script setup lang="ts">
// Champ de formulaire d'authentification : libellé fixe au-dessus (lisible, comme Stripe / Linear),
// erreur reliée au champ pour les lecteurs d'écran (aria-describedby / aria-invalid).
defineOptions({ inheritAttrs: false })
const props = defineProps<{ id: string, label: string, error?: string | null, hint?: string | null }>()
const model = defineModel<string>({ default: '' })
const field = ref<{ focus: () => void } | null>(null)
const describedBy = computed(() => (props.error ? `${props.id}-error` : props.hint ? `${props.id}-hint` : undefined))
defineExpose({ focus: () => field.value?.focus() })
</script>

<template>
  <div class="zk-field" :class="{ 'zk-field--error': !!error }">
    <div class="zk-field__top">
      <label :for="id" class="zk-field__label">{{ label }}</label>
      <slot name="aside" />
    </div>
    <v-text-field
      :id="id" ref="field" v-model="model" v-bind="$attrs"
      variant="outlined" density="comfortable" hide-details color="primary"
      :error="!!error" :aria-invalid="error ? 'true' : undefined" :aria-describedby="describedBy"
    >
      <template v-if="$slots['append-inner']" #append-inner><slot name="append-inner" /></template>
    </v-text-field>
    <Transition name="zk-msg">
      <p v-if="error" :id="`${id}-error`" class="zk-field__error">{{ error }}</p>
      <p v-else-if="hint" :id="`${id}-hint`" class="zk-field__hint">{{ hint }}</p>
    </Transition>
    <slot name="below" />
  </div>
</template>

<style scoped lang="scss">
.zk-field {
  /* Icône de début de champ : discrète au repos, couleur principale au focus, rouge en erreur. */
  :deep(.v-field__prepend-inner > .v-icon) {
    margin-inline-end: 2px;
    color: rgba(var(--v-theme-on-surface), 0.5);
    opacity: 1;
    transition: color 140ms var(--zk-ease);
  }
  :deep(.v-field--focused .v-field__prepend-inner > .v-icon) { color: rgb(var(--v-theme-primary)); }
  &--error :deep(.v-field__prepend-inner > .v-icon) { color: rgb(var(--v-theme-error)); }

  &__top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 6px;
  }
  &__label {
    font-size: 0.875rem;
    font-weight: 550;
    color: rgba(var(--v-theme-on-surface), 0.86);
  }
  &__error, &__hint {
    margin: 6px 0 0;
    font-size: 0.8125rem;
    line-height: 1.4;
  }
  &__error { color: rgb(var(--v-theme-error)); }
  &__hint { color: rgba(var(--v-theme-on-surface), 0.6); }

  :deep(.v-field) {
    border-radius: var(--zk-radius);
    background: rgb(var(--v-theme-surface));
    transition: box-shadow 140ms var(--zk-ease);
  }
  :deep(.v-field__input) {
    min-height: 48px;
    font-size: 0.97rem;
  }
  :deep(.v-field__outline) { --v-field-border-opacity: 0.18; }
  :deep(.v-field--focused) { box-shadow: 0 0 0 4px rgba(var(--v-theme-primary), 0.14); }
  &--error :deep(.v-field--focused) { box-shadow: 0 0 0 4px rgba(var(--v-theme-error), 0.14); }

  // Remplissage automatique du navigateur : garder les couleurs du thème.
  :deep(input:-webkit-autofill) {
    -webkit-box-shadow: 0 0 0 1000px rgb(var(--v-theme-surface)) inset;
    -webkit-text-fill-color: rgb(var(--v-theme-on-surface));
    caret-color: rgb(var(--v-theme-on-surface));
  }
}

.zk-msg-enter-active, .zk-msg-leave-active { transition: opacity 140ms var(--zk-ease), transform 140ms var(--zk-ease); }
.zk-msg-enter-from, .zk-msg-leave-to { opacity: 0; transform: translateY(-3px); }
</style>
