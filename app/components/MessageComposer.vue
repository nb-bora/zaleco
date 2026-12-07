<script setup lang="ts">
import { mdiSend } from '@mdi/js'

const emit = defineEmits<{ send: [body: string] }>()
defineProps<{ disabled?: boolean, placeholder?: string }>()

const MAX = 8000
const text = ref('')
const area = ref<HTMLTextAreaElement | null>(null)
const remaining = computed(() => MAX - text.value.length)
const canSend = computed(() => text.value.trim().length > 0 && remaining.value >= 0)

function autosize() {
  const el = area.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`
}

function send() {
  if (!canSend.value) return
  emit('send', text.value.trim())
  text.value = ''
  nextTick(autosize)
  area.value?.focus()
}

// Entrée : envoyer. Maj+Entrée : nouvelle ligne. Pas d'envoi pendant une composition IME.
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    send()
  }
}

defineExpose({ focus: () => area.value?.focus() })
</script>

<template>
  <form class="zk-composer" @submit.prevent="send">
    <div class="zk-composer__field">
      <textarea
        ref="area" v-model="text" rows="1" :maxlength="MAX + 500" :placeholder="placeholder ?? 'Écrire un message'"
        aria-label="Message" enterkeyhint="send" @input="autosize" @keydown="onKey"
      />
      <span v-if="remaining < 500" class="zk-composer__count zk-tabular" :class="{ 'is-over': remaining < 0 }">{{ remaining }}</span>
    </div>
    <v-btn
      type="submit" :icon="mdiSend" color="primary" :disabled="!canSend || disabled" class="zk-composer__send"
      aria-label="Envoyer" size="44" rounded="circle"
    />
  </form>
</template>

<style scoped lang="scss">
.zk-composer {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background: rgb(var(--v-theme-surface));

  &__field {
    position: relative;
    flex: 1;
    display: flex;
    background: rgba(var(--v-theme-on-surface), 0.06);
    border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: 22px;
    transition: border-color 140ms var(--zk-ease), background-color 140ms var(--zk-ease);
    &:focus-within {
      border-color: rgba(var(--v-theme-primary), 0.55);
      background: rgb(var(--v-theme-surface));
    }
  }

  textarea {
    flex: 1;
    resize: none;
    border: 0;
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.95rem;
    line-height: 1.45;
    padding: 11px 18px;
    max-height: 180px;
    &::placeholder { color: rgba(var(--v-theme-on-surface), 0.45); }
  }
  textarea:focus-visible { outline: none; }

  &__count {
    position: absolute;
    right: 14px;
    top: -20px;
    font-size: 0.7rem;
    color: rgba(var(--v-theme-on-surface), 0.5);
    &.is-over { color: rgb(var(--v-theme-error)); font-weight: 600; }
  }
  &__send { flex: none; }
}
</style>
