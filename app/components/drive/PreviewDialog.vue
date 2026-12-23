<script setup lang="ts">
import { mdiClose, mdiDownloadOutline, mdiChevronLeft, mdiChevronRight } from '@mdi/js'
import { drivePreview, driveSize } from '../../../shared/utils/drive'

// Aperçu plein écran : image, PDF, texte, audio, vidéo ; les autres types proposent le téléchargement.
const props = defineProps<{ modelValue: boolean, base: string, items: DriveItem[], itemId: string | null }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean], 'update:itemId': [id: string] }>()
const index = computed(() => props.items.findIndex(i => i.id === props.itemId))
const item = computed(() => props.items[index.value] ?? null)
const kind = computed(() => drivePreview(item.value?.mime))
const src = computed(() => (item.value ? driveContentUrl(props.base, item.value.id) : ''))
const failed = ref(false)
const text = ref<string | null>(null)
const TEXT_LIMIT = 200_000
const cut = ref(false)

watch([() => props.modelValue, () => props.itemId], async () => {
  failed.value = false; text.value = null; cut.value = false
  const it = item.value
  if (!props.modelValue || !it || kind.value !== 'text') return
  try {
    const r = await fetch(src.value, { headers: { range: `bytes=0-${TEXT_LIMIT - 1}` } })
    if (!r.ok) throw new Error()
    const t = await r.text()
    if (item.value?.id === it.id) { text.value = t; cut.value = it.size > TEXT_LIMIT }
  } catch { failed.value = true }
})
const go = (d: number) => { const n = props.items.length; if (n > 1) emit('update:itemId', props.items[(index.value + d + n) % n]!.id) }
function onKey(e: KeyboardEvent) {
  if (!props.modelValue || (e.target as HTMLElement)?.closest?.('audio,video')) return
  if (e.key === 'ArrowRight') go(1)
  else if (e.key === 'ArrowLeft') go(-1)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <v-dialog :model-value="modelValue && !!item" fullscreen transition="fade-transition" scrim="black" @update:model-value="emit('update:modelValue', $event)">
    <div v-if="item" class="zk-pv" role="dialog" aria-modal="true" :aria-label="`Aperçu de ${item.name}`" data-test="drive-preview">
      <header class="zk-pv__bar">
        <DriveItemIcon :item="item" />
        <div class="zk-pv__title"><strong>{{ item.name }}</strong><span>{{ driveSize(item.size) }}</span></div>
        <v-btn :href="driveContentUrl(base, item.id, { download: true })" download :icon="mdiDownloadOutline" variant="text" color="white" aria-label="Télécharger" />
        <v-btn :icon="mdiClose" variant="text" color="white" aria-label="Fermer l'aperçu" @click="emit('update:modelValue', false)" />
      </header>
      <div class="zk-pv__stage" @click.self="emit('update:modelValue', false)">
        <v-btn v-if="items.length > 1" class="zk-pv__nav is-prev" :icon="mdiChevronLeft" variant="flat" aria-label="Fichier précédent" @click="go(-1)" />
        <div v-if="failed || !kind" class="zk-pv__none">
          <DriveItemIcon :item="item" :size="64" />
          <p>{{ failed ? 'Aperçu impossible.' : 'Pas d\'aperçu pour ce type de fichier.' }}</p>
          <v-btn color="primary" variant="flat" :href="driveContentUrl(base, item.id, { download: true })" download :prepend-icon="mdiDownloadOutline">Télécharger</v-btn>
        </div>
        <img v-else-if="kind === 'image'" :key="item.id" :src="src" :alt="item.name" @error="failed = true">
        <iframe v-else-if="kind === 'pdf'" :key="`p${item.id}`" :src="src" :title="item.name" />
        <video v-else-if="kind === 'video'" :key="`v${item.id}`" :src="src" controls @error="failed = true" />
        <audio v-else-if="kind === 'audio'" :key="`a${item.id}`" :src="src" controls @error="failed = true" />
        <div v-else class="zk-pv__text">
          <v-progress-circular v-if="text === null" indeterminate />
          <template v-else><pre>{{ text }}</pre><p v-if="cut">Début du fichier seulement : téléchargez-le pour tout lire.</p></template>
        </div>
        <v-btn v-if="items.length > 1" class="zk-pv__nav is-next" :icon="mdiChevronRight" variant="flat" aria-label="Fichier suivant" @click="go(1)" />
      </div>
    </div>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-pv {
  height: 100%; display: flex; flex-direction: column; color: #fff; background: rgba(12, 18, 16, .96);
  &__bar { display: flex; align-items: center; gap: 12px; padding: 10px 14px; }
  &__title { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; } span { font-size: .78rem; opacity: .7; } }
  &__stage { flex: 1; min-height: 0; position: relative; display: grid; place-items: center; padding: 8px 16px 20px; img, video { max-width: 100%; max-height: calc(100dvh - 92px); object-fit: contain; border-radius: var(--zk-radius); } iframe { width: min(1100px, 100%); height: 100%; border: 0; border-radius: var(--zk-radius); background: #fff; } audio { width: min(520px, 100%); } }
  &__nav { position: absolute !important; top: 50%; z-index: 1; translate: 0 -50%; color: #fff !important; background: rgba(255, 255, 255, .16) !important; &.is-prev { left: 14px; } &.is-next { right: 14px; } }
  &__none { display: flex; flex-direction: column; align-items: center; gap: 14px; p { margin: 0; opacity: .8; } }
  &__text { width: min(900px, 100%); height: 100%; overflow: auto; padding: 20px; color: #1c2522; background: #fff; border-radius: var(--zk-radius); pre { margin: 0; font: .86rem/1.55 ui-monospace, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; } p { margin: 16px 0 0; font-size: .82rem; opacity: .7; } }
}
</style>
