<script setup lang="ts">
import { mdiClose, mdiDownloadOutline, mdiChevronLeft, mdiChevronRight, mdiMagnifyPlus, mdiMagnifyMinus } from '@mdi/js'

// Aperçu plein écran : images (navigation entre celles du message, zoom), PDF (visionneuse du navigateur), texte brut.
const props = defineProps<{ modelValue: boolean, items: Att[], index: number, base: string }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean], 'update:index': [i: number] }>()

const att = computed(() => props.items[props.index] ?? null)
const zoom = ref(false)
const text = ref<string | null>(null)
const textState = ref<'idle' | 'loading' | 'error' | 'truncated'>('idle')
const src = ref<string | null>(null)
const srcFailed = ref(false)

watch([() => props.modelValue, att], async () => {
  zoom.value = false
  text.value = null
  textState.value = 'idle'
  src.value = null
  srcFailed.value = false
  const a = att.value
  if (!props.modelValue || !a) return
  // Fichier chiffré : déchiffré localement, l'URL est un blob: qui ne quitte pas le navigateur.
  try { src.value = await attachmentSrc(props.base, a) } catch { srcFailed.value = true; if (a.preview === 'text') textState.value = 'error'; return }
  if (att.value !== a || a.preview !== 'text') return
  textState.value = 'loading'
  try {
    const r = await fetch(src.value, { credentials: 'same-origin' })
    if (!r.ok) throw new Error()
    const full = await r.text()
    text.value = full.slice(0, 200_000)
    textState.value = full.length > 200_000 ? 'truncated' : 'idle'
  } catch {
    textState.value = 'error'
  }
})

const close = () => emit('update:modelValue', false)
const go = (d: number) => emit('update:index', (props.index + d + props.items.length) % props.items.length)
function onKey(e: KeyboardEvent) {
  if (!props.modelValue) return
  if (e.key === 'ArrowRight' && props.items.length > 1) go(1)
  else if (e.key === 'ArrowLeft' && props.items.length > 1) go(-1)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <v-dialog :model-value="modelValue" fullscreen transition="fade-transition" scrim="black" @update:model-value="emit('update:modelValue', $event)">
    <div v-if="att" class="zk-viewer" role="dialog" aria-modal="true" :aria-label="`Aperçu de ${att.name}`">
      <header class="zk-viewer__bar">
        <div class="zk-viewer__title">
          <strong>{{ att.name }}</strong>
          <span>{{ formatSize(att.size) }}<template v-if="items.length > 1"> · {{ index + 1 }} / {{ items.length }}</template></span>
        </div>
        <v-spacer />
        <v-btn v-if="att.preview === 'image'" :icon="zoom ? mdiMagnifyMinus : mdiMagnifyPlus" variant="text" color="white" :aria-label="zoom ? 'Réduire' : 'Agrandir'" @click="zoom = !zoom" />
        <v-btn :href="att.e2ee ? undefined : attachmentUrl(base, att.id, true)" :icon="mdiDownloadOutline" variant="text" color="white" aria-label="Télécharger" :download="att.e2ee ? undefined : ''" @click="att.e2ee && saveAttachment(base, att)" />
        <v-btn :icon="mdiClose" variant="text" color="white" aria-label="Fermer l'aperçu" @click="close" />
      </header>

      <div class="zk-viewer__stage" @click.self="close">
        <v-btn v-if="items.length > 1" class="zk-viewer__nav is-prev" :icon="mdiChevronLeft" variant="tonal" color="white" aria-label="Précédente" @click="go(-1)" />
        <p v-if="srcFailed && att.preview !== 'text'" class="zk-viewer__note">Aperçu impossible. Téléchargez le fichier pour l'ouvrir.</p>
        <v-progress-circular v-else-if="!src && att.preview !== 'text'" indeterminate />
        <img v-else-if="att.preview === 'image'" :src="src!" :alt="att.name" :class="{ 'is-zoom': zoom }" @click="zoom = !zoom">
        <iframe v-else-if="att.preview === 'pdf'" :src="src!" :title="att.name" />
        <div v-else-if="att.preview === 'text'" class="zk-viewer__text">
          <v-progress-circular v-if="textState === 'loading'" indeterminate />
          <p v-else-if="textState === 'error'">Aperçu impossible. Téléchargez le fichier pour l'ouvrir.</p>
          <template v-else>
            <pre>{{ text }}</pre>
            <p v-if="textState === 'truncated'" class="zk-viewer__note">Aperçu tronqué : téléchargez le fichier pour le lire en entier.</p>
          </template>
        </div>
        <v-btn v-if="items.length > 1" class="zk-viewer__nav is-next" :icon="mdiChevronRight" variant="tonal" color="white" aria-label="Suivante" @click="go(1)" />
      </div>
    </div>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-viewer {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: rgba(8, 12, 10, 0.96);
  color: #fff;

  &__bar { display: flex; align-items: center; gap: 4px; padding: 8px 12px; padding-top: max(8px, env(safe-area-inset-top)); }
  &__title { display: flex; flex-direction: column; min-width: 0; strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } span { font-size: 0.75rem; opacity: 0.7; } }
  &__stage {
    flex: 1;
    min-height: 0;
    position: relative;
    display: grid;
    place-items: center;
    overflow: auto;
    padding: 0 12px 16px;
    img { max-width: 100%; max-height: 100%; object-fit: contain; cursor: zoom-in; &.is-zoom { max-width: none; max-height: none; cursor: zoom-out; } }
    iframe { width: min(1000px, 100%); height: 100%; border: 0; border-radius: 8px; background: #fff; }
  }
  &__nav {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    z-index: 2;
    &.is-prev { left: 12px; }
    &.is-next { right: 12px; }
  }
  &__text {
    width: min(900px, 100%);
    max-height: 100%;
    overflow: auto;
    padding: 20px;
    border-radius: var(--zk-radius);
    background: rgb(var(--v-theme-surface));
    color: rgb(var(--v-theme-on-surface));
    pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 0.85rem/1.5 ui-monospace, Menlo, Consolas, monospace; }
  }
  &__note { margin: 12px 0 0; font-size: 0.8rem; opacity: 0.7; }
}
</style>
