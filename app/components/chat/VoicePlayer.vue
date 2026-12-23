<script setup lang="ts">
import { mdiPlay, mdiPause } from '@mdi/js'

// Lecteur de message vocal : forme d'onde cliquable, durée, vitesse 1× / 1,5× / 2×. Un seul vocal joue à la fois.
// src est null tant qu'un vocal chiffré n'est pas déchiffré ; broken = le déchiffrement a échoué.
const props = defineProps<{ src: string | null, durationMs: number | null, waveform: number[] | null, mine?: boolean, broken?: boolean }>()

const audio = ref<HTMLAudioElement | null>(null)
const playing = ref(false)
const current = ref(0)
const total = ref((props.durationMs ?? 0) / 1000)
const rate = ref(1)
const playFailed = ref(false)
const failed = computed(() => playFailed.value || !!props.broken)

const bars = computed(() => (props.waveform?.length ? props.waveform : Array.from({ length: 40 }, (_, i) => 30 + ((i * 37) % 50))))
const progress = computed(() => (total.value ? Math.min(1, current.value / total.value) : 0))
const label = computed(() => formatDuration((playing.value || current.value ? current.value : total.value) * 1000))

const bus = useState<symbol | null>('zk-voice-playing', () => null)
const me = Symbol('voice')
watch(bus, (v) => { if (v !== me && playing.value) audio.value?.pause() })

async function toggle() {
  const a = audio.value
  if (!a) return
  if (playing.value) { a.pause(); return }
  bus.value = me
  try { await a.play() } catch { playFailed.value = true }
}
function seek(e: MouseEvent) {
  const a = audio.value
  const el = e.currentTarget as HTMLElement
  if (!a || !total.value) return
  const r = el.getBoundingClientRect()
  a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total.value
  current.value = a.currentTime
}
function cycleRate() {
  rate.value = rate.value === 1 ? 1.5 : rate.value === 1.5 ? 2 : 1
  if (audio.value) audio.value.playbackRate = rate.value
}
function onMeta() {
  const d = audio.value?.duration
  if (d && Number.isFinite(d)) total.value = d // les .webm de MediaRecorder n'annoncent pas toujours leur durée : on garde celle du serveur
}
</script>

<template>
  <div class="zk-voice" :class="{ 'is-mine': mine, 'is-failed': failed }">
    <audio
      ref="audio" :src="src ?? undefined" preload="metadata" @loadedmetadata="onMeta" @play="playing = true" @pause="playing = false"
      @ended="playing = false; current = 0" @timeupdate="current = audio?.currentTime ?? 0" @error="src && (playFailed = true)"
    />
    <button type="button" class="zk-voice__btn" :aria-label="playing ? 'Pause' : 'Écouter le message vocal'" :disabled="failed || !src" @click="toggle">
      <v-icon :icon="playing ? mdiPause : mdiPlay" size="22" />
    </button>
    <div class="zk-voice__body">
      <div class="zk-voice__wave" role="slider" aria-label="Position de lecture" :aria-valuenow="Math.round(progress * 100)" aria-valuemin="0" aria-valuemax="100" tabindex="0" @click="seek"
        @keydown.right.prevent="audio && (audio.currentTime += 5)" @keydown.left.prevent="audio && (audio.currentTime -= 5)">
        <i v-for="(b, i) in bars" :key="i" :class="{ on: (i + 0.5) / bars.length <= progress }" :style="{ height: `${Math.max(12, b)}%` }" />
      </div>
      <div class="zk-voice__meta">
        <span class="zk-tabular">{{ failed ? 'Lecture impossible' : label }}</span>
        <button type="button" class="zk-voice__rate" :aria-label="`Vitesse ${rate} fois`" @click="cycleRate">{{ rate === 1 ? '1×' : rate === 1.5 ? '1,5×' : '2×' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-voice {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 220px;
  padding: 2px 0;
  --c: rgb(var(--v-theme-primary));
  &.is-mine { --c: currentColor; }

  &__btn {
    flex: none;
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    border-radius: var(--zk-radius);
    color: #fff;
    background: var(--c);
    .is-mine & { background: rgba(255, 255, 255, 0.22); color: inherit; }
    &:disabled { opacity: 0.5; }
  }
  &__body { flex: 1; min-width: 0; }
  &__wave {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 30px;
    cursor: pointer;
    i {
      flex: 1;
      min-width: 2px;
      border-radius: 2px;
      background: currentColor;
      opacity: 0.3;
      &.on { opacity: 1; background: var(--c); }
      .is-mine &.on { background: currentColor; }
    }
    &:focus-visible { outline: 2px solid var(--c); outline-offset: 2px; border-radius: 4px; }
  }
  &__meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 0.7rem;
    opacity: 0.75;
  }
  &__rate {
    padding: 0 6px;
    border-radius: var(--zk-radius);
    font-weight: 700;
    background: rgba(var(--v-theme-on-surface), 0.1);
    .is-mine & { background: rgba(255, 255, 255, 0.2); }
  }
}
</style>
