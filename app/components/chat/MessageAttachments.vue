<script setup lang="ts">
import { mdiDownloadOutline, mdiEyeOutline } from '@mdi/js'

const props = defineProps<{ items: Att[], base: string, mine?: boolean }>()
const emit = defineEmits<{ open: [att: Att] }>()

const images = computed(() => props.items.filter(a => a.kind === 'image'))
const audios = computed(() => props.items.filter(a => a.kind === 'audio'))
const files = computed(() => props.items.filter(a => a.kind === 'file'))
const shownImages = computed(() => images.value.slice(0, 4))
const hidden = computed(() => images.value.length - shownImages.value.length)

function ratio(a: Att) {
  return a.width && a.height ? `${a.width} / ${a.height}` : '4 / 3'
}
const failed = reactive<Record<string, boolean>>({})

// Source de chaque image / vocal : directe pour un fichier en clair, déchiffrée localement pour un fichier chiffré de bout en bout.
const srcs = reactive<Record<string, string>>({})
watch(() => props.items, (items) => {
  for (const a of items) {
    if (a.kind === 'file' || srcs[a.id] || failed[a.id]) continue
    if (!a.e2ee) { srcs[a.id] = attachmentUrl(props.base, a.id); continue }
    attachmentSrc(props.base, a).then(u => (srcs[a.id] = u), () => (failed[a.id] = true))
  }
}, { immediate: true, deep: true })
</script>

<template>
  <div class="zk-att">
    <div v-if="images.length" class="zk-att__images" :class="`n${Math.min(images.length, 4)}`">
      <button
        v-for="(a, i) in shownImages" :key="a.id" type="button" class="zk-att__img" :aria-label="`Ouvrir l'image ${a.name}`"
        :style="images.length === 1 ? { aspectRatio: ratio(a) } : undefined" @click="emit('open', a)"
      >
        <img v-if="srcs[a.id] && !failed[a.id]" :src="srcs[a.id]" :alt="a.name" loading="lazy" decoding="async" @error="failed[a.id] = true">
        <span v-else-if="failed[a.id]" class="zk-att__broken">Image indisponible</span>
        <span v-else class="zk-att__broken">Déchiffrement…</span>
        <span v-if="hidden > 0 && i === shownImages.length - 1" class="zk-att__more">+{{ hidden }}</span>
      </button>
    </div>

    <ChatVoicePlayer v-for="a in audios" :key="a.id" :src="srcs[a.id] ?? null" :broken="failed[a.id]" :duration-ms="a.durationMs" :waveform="a.waveform" :mine="mine" />

    <div v-for="a in files" :key="a.id" class="zk-att__file">
      <button type="button" class="zk-att__file-main" :disabled="!a.preview" :aria-label="a.preview ? `Aperçu de ${a.name}` : a.name" @click="a.preview && emit('open', a)">
        <span class="zk-att__file-icon"><v-icon :icon="fileIcon(a.name, a.mime)" size="26" /></span>
        <span class="zk-att__file-text">
          <span class="zk-att__file-name">{{ a.name }}</span>
          <span class="zk-att__file-sub">{{ formatSize(a.size) }}{{ a.preview ? ' · Aperçu disponible' : '' }}</span>
        </span>
      </button>
      <v-btn v-if="a.preview" :icon="mdiEyeOutline" variant="text" size="small" density="comfortable" :aria-label="`Aperçu de ${a.name}`" @click="emit('open', a)" />
      <v-btn :href="a.e2ee ? undefined : attachmentUrl(base, a.id, true)" :icon="mdiDownloadOutline" variant="text" size="small" density="comfortable" :aria-label="`Télécharger ${a.name}`" :download="a.e2ee ? undefined : ''" @click="a.e2ee && saveAttachment(base, a)" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-att {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;

  &__images {
    display: grid;
    gap: 3px;
    width: min(340px, 100%);
    border-radius: var(--zk-radius);
    overflow: hidden;
    &.n2, &.n3, &.n4 { grid-template-columns: 1fr 1fr; }
    &.n3 .zk-att__img:first-child { grid-row: span 2; }
  }
  &__img {
    position: relative;
    display: block;
    min-height: 90px;
    background: rgba(var(--v-theme-on-surface), 0.08);
    overflow: hidden;
    cursor: zoom-in;
    img { width: 100%; height: 100%; object-fit: cover; display: block; max-height: 360px; }
    .n2 &, .n3 &, .n4 & { aspect-ratio: 1; img { max-height: none; } }
  }
  &__broken { display: grid; place-items: center; height: 100%; padding: 24px 8px; font-size: 0.75rem; opacity: 0.7; }
  &__more {
    position: absolute; inset: 0; display: grid; place-items: center;
    background: rgba(0, 0, 0, 0.5); color: #fff; font-size: 1.6rem; font-weight: 700;
  }

  &__file {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 230px;
    max-width: 340px;
    padding: 6px 4px 6px 6px;
    border-radius: var(--zk-radius);
    background: rgba(var(--v-theme-on-surface), 0.07);
    .is-mine & { background: rgba(255, 255, 255, 0.16); }
  }
  &__file-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    text-align: left;
    &:disabled { cursor: default; }
  }
  &__file-icon {
    flex: none;
    width: 42px;
    height: 42px;
    display: grid;
    place-items: center;
    border-radius: var(--zk-radius);
    background: rgba(var(--v-theme-primary), 0.12);
    color: rgb(var(--v-theme-primary));
    .is-mine & { background: rgba(255, 255, 255, 0.22); color: inherit; }
  }
  &__file-text { display: flex; flex-direction: column; min-width: 0; }
  &__file-name { font-size: 0.88rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__file-sub { font-size: 0.72rem; opacity: 0.7; }
}
</style>
