<script setup lang="ts">
import { mdiMicrophoneOff, mdiHandBackRight, mdiSignalCellularOutline, mdiPin, mdiPinOff } from '@mdi/js'
import type { Track } from 'livekit-client'
import type { CallPerson } from '~/composables/useCallRoom'

const props = defineProps<{ person: CallPerson, source?: 'cam' | 'screen', pinned?: boolean, compact?: boolean }>()
const emit = defineEmits<{ pin: [] }>()
const video = ref<HTMLVideoElement | null>(null)
const track = computed<Track | null>(() => (props.source === 'screen' ? props.person.screenTrack : props.person.camTrack))
const showVideo = computed(() => !!track.value)

let attached: Track | null = null
function bind() {
  if (attached && video.value) attached.detach(video.value)
  attached = null
  if (track.value && video.value) { track.value.attach(video.value); attached = track.value }
}
watch([track, video], bind, { flush: 'post' })
onMounted(bind)
onBeforeUnmount(() => { if (attached && video.value) attached.detach(video.value) })

const label = computed(() => (props.source === 'screen' ? `Écran de ${props.person.isLocal ? 'vous' : props.person.name}` : props.person.isLocal ? `${props.person.name} (vous)` : props.person.name))
</script>

<template>
  <div class="zk-tile" :class="{ 'is-speaking': person.speaking && source !== 'screen', 'is-compact': compact }">
    <video
      v-show="showVideo" ref="video" autoplay playsinline muted
      :class="{ 'is-mirror': person.isLocal && source !== 'screen', 'is-contain': source === 'screen' }"
    />
    <div v-if="!showVideo" class="zk-tile__avatar"><UserAvatar :id="person.id" :name="person.name" :size="compact ? 44 : 84" /></div>

    <div class="zk-tile__bar">
      <span v-if="source !== 'screen' && !person.mic" class="zk-tile__muted" title="Micro coupé"><v-icon :icon="mdiMicrophoneOff" size="14" /></span>
      <span class="zk-tile__name">{{ label }}</span>
    </div>
    <span v-if="person.hand && source !== 'screen'" class="zk-tile__hand" title="Main levée"><v-icon :icon="mdiHandBackRight" size="18" /></span>
    <span v-if="person.quality === 'poor' || person.quality === 'lost'" class="zk-tile__net" :class="`is-${person.quality}`" title="Connexion faible">
      <v-icon :icon="mdiSignalCellularOutline" size="16" />
    </span>
    <button v-if="!compact" type="button" class="zk-tile__pin" :aria-label="pinned ? 'Désépingler' : 'Épingler au centre'" @click="emit('pin')">
      <v-icon :icon="pinned ? mdiPinOff : mdiPin" size="16" />
    </button>
  </div>
</template>

<style scoped lang="scss">
.zk-tile {
  position: relative;
  overflow: hidden;
  border-radius: var(--zk-radius);
  background: #1a2420;
  min-height: 0;
  min-width: 0;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06);
  transition: box-shadow 160ms ease;
  &.is-speaking { box-shadow: inset 0 0 0 3px #3ccf91, 0 0 0 1px rgba(60, 207, 145, 0.35); }
  video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; &.is-mirror { transform: scaleX(-1); } &.is-contain { object-fit: contain; background: #000; } }
  &__avatar { position: absolute; inset: 0; display: grid; place-items: center; }
  &__bar { position: absolute; left: 8px; bottom: 8px; max-width: calc(100% - 16px); display: flex; align-items: center; gap: 6px; padding: 3px 9px 3px 7px; border-radius: 8px; background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 0.8rem; backdrop-filter: blur(6px); }
  &__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__muted { display: inline-grid; place-items: center; color: #ff8a80; }
  &__hand { position: absolute; top: 8px; left: 8px; display: grid; place-items: center; width: 30px; height: 30px; border-radius: var(--zk-radius); background: #f2b13c; color: #2a1d00; }
  &__net { position: absolute; top: 10px; right: 44px; &.is-poor { color: #f2b13c; } &.is-lost { color: #ff8a80; } }
  &__pin { position: absolute; top: 8px; right: 8px; display: grid; place-items: center; width: 28px; height: 28px; border-radius: var(--zk-radius); border: 0; color: #fff; background: rgba(0, 0, 0, 0.5); cursor: pointer; opacity: 0; transition: opacity 120ms; }
  &:hover &__pin, &__pin:focus-visible { opacity: 1; }
  &.is-compact { border-radius: var(--zk-radius); .zk-tile__bar { font-size: 0.72rem; left: 5px; bottom: 5px; } }
}
@media (hover: none) { .zk-tile__pin { opacity: 1; } }
</style>
