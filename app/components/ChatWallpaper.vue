<script setup lang="ts">
// Fond d'une discussion : motifs dessinés au trait (public/chat-doodle.svg) utilisés comme masque, donc teintés
// par le thème. Trois mouvements, tous sur des calques composités (transform/opacity, pas de repeinte) :
//   - une dérive très lente des motifs ;
//   - une légère parallaxe quand on fait défiler les messages (setScroll) ;
//   - des scintillements discrets sur un second calque, plus lent et à contre-sens.
// Tout s'arrête avec « réduire les animations » du système ou le réglage « Animer le fond ».
import type { WallConfig } from '~/composables/useChatWallpaper'
import { WALL_TINTS, wallAutoRgb } from '~/composables/useChatWallpaper'

const props = defineProps<{ convId?: string, override?: Partial<WallConfig>, quiet?: boolean }>()
const { config } = useChatWallpaper()
const cfg = computed<WallConfig>(() => ({ ...config.value, ...props.override }))

const reduced = ref(false)
onMounted(() => {
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
  reduced.value = mq.matches
  mq.addEventListener('change', e => { reduced.value = e.matches })
})
const moving = computed(() => cfg.value.motion && !reduced.value && !props.quiet)

const rgb = computed(() => {
  const t = cfg.value.tint
  if (t === 'neutral') return 'var(--v-theme-on-surface)'
  if (t === 'theme') return 'var(--v-theme-primary)'
  if (t === 'auto') return wallAutoRgb(props.convId ?? 'zaleko')
  return WALL_TINTS.find(x => x.id === t)?.rgb ?? 'var(--v-theme-on-surface)'
})
const tinted = computed(() => cfg.value.tint !== 'neutral')
const vars = computed(() => ({ '--wall-rgb': rgb.value, '--wall-mix': tinted.value ? '1' : '0' }))

// Parallaxe : modulo la taille de la tuile pour que le raccord reste invisible.
const near = ref<HTMLElement | null>(null)
const far = ref<HTMLElement | null>(null)
let raf = 0
function setScroll(top: number) {
  if (!moving.value || raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    near.value?.style.setProperty('--wy', String((top * 0.22) % 672))
    far.value?.style.setProperty('--wy', String((top * 0.5) % 480))
  })
}
onBeforeUnmount(() => { if (raf) cancelAnimationFrame(raf) })
defineExpose({ setScroll })
</script>

<template>
  <div class="zk-wall" :class="{ 'zk-wall--tinted': tinted, 'is-moving': moving }" :style="vars" aria-hidden="true">
    <template v-if="cfg.style === 'doodle'">
      <div ref="far" class="zk-wall__par"><div class="zk-wall__glints" /></div>
      <div ref="near" class="zk-wall__par"><div class="zk-wall__doodle" /></div>
    </template>
    <div class="zk-wall__veil" />
  </div>
</template>

<style lang="scss">
.zk-wall {
  position: absolute;
  inset: 0;
  z-index: -1; // le parent doit créer son contexte d'empilement (isolation: isolate)
  overflow: hidden;
  pointer-events: none;
  contain: strict;
  --wall-doodle: 0.085;
  --wall-glint: 0.2;
  background:
    radial-gradient(80% 40% at 50% 0%, rgba(var(--v-theme-primary), 0.05), transparent 70%),
    color-mix(in srgb, rgb(var(--wall-rgb)) 5%, rgb(var(--v-theme-background)));
}
.v-theme--zalekoDark .zk-wall { --wall-doodle: 0.065; --wall-glint: 0.18; }
// Fond neutre : on garde exactement la couleur de fond du thème.
.zk-wall:not(.zk-wall--tinted) {
  background:
    radial-gradient(80% 40% at 50% 0%, rgba(var(--v-theme-primary), 0.05), transparent 70%),
    rgb(var(--v-theme-background));
}

.zk-wall__par {
  position: absolute;
  inset: 0;
  transform: translate3d(0, calc(var(--wy, 0) * -1px), 0);
}
.zk-wall__doodle,
.zk-wall__glints {
  position: absolute;
  inset: -672px; // marge d'une tuile : la dérive et la parallaxe ne découvrent jamais de bord
  background: rgb(var(--wall-rgb));
  -webkit-mask-repeat: repeat;
  mask-repeat: repeat;
}
.zk-wall__doodle {
  opacity: var(--wall-doodle);
  -webkit-mask-image: url('/chat-doodle.svg');
  mask-image: url('/chat-doodle.svg');
  -webkit-mask-size: 672px 672px;
  mask-size: 672px 672px;
}
.zk-wall__glints {
  inset: -480px;
  background: rgb(var(--v-theme-primary));
  opacity: var(--wall-glint);
  -webkit-mask-image: url('/chat-glints.svg');
  mask-image: url('/chat-glints.svg');
  -webkit-mask-size: 480px 480px;
  mask-size: 480px 480px;
}
.zk-wall--tinted .zk-wall__glints { background: rgb(var(--wall-rgb)); }

// Lisibilité : le fond s'estompe légèrement derrière le haut (en-tête) et le bas (zone de saisie).
.zk-wall__veil {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(to bottom, rgba(var(--v-theme-background), 0.55), transparent 90px),
    linear-gradient(to top, rgba(var(--v-theme-background), 0.55), transparent 90px);
}

.zk-wall.is-moving {
  .zk-wall__doodle { will-change: transform; animation: zk-wall-drift 420s linear infinite; }
  .zk-wall__glints { will-change: transform, opacity; animation: zk-wall-drift-back 240s linear infinite, zk-wall-twinkle 7s ease-in-out infinite; }
}
@keyframes zk-wall-drift { to { transform: translate3d(672px, 672px, 0); } }
@keyframes zk-wall-drift-back { from { transform: translate3d(480px, 0, 0); } to { transform: translate3d(0, 480px, 0); } }
@keyframes zk-wall-twinkle { 0%, 100% { opacity: calc(var(--wall-glint) * 0.35); } 50% { opacity: var(--wall-glint); } }
</style>
