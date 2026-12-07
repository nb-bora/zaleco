<script setup lang="ts">
// Monogramme ZALEKO : un « Z » tracé d'un seul geste (le fil d'une conversation)
// et un point ocre (la présence, la personne qui répond).
withDefaults(defineProps<{ size?: number, wordmark?: boolean, inverse?: boolean }>(), { size: 36, wordmark: false, inverse: false })
</script>

<template>
  <span class="zk-logo" :class="{ 'zk-logo--inverse': inverse }">
    <svg :width="size" :height="size" viewBox="0 0 64 64" role="img" aria-label="ZALEKO" class="zk-logo__mark">
      <rect width="64" height="64" rx="16" class="zk-logo__bg" />
      <path d="M19 20h26L23 44h22" fill="none" class="zk-logo__z" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="47" cy="17" r="5" fill="#E8A33D" />
    </svg>
    <span v-if="wordmark" class="zk-logo__word" :style="{ fontSize: `${size * 0.5}px` }">ZALEKO</span>
  </span>
</template>

<style scoped lang="scss">
.zk-logo {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  &__bg { fill: rgb(var(--v-theme-primary)); }
  &__z { stroke: rgb(var(--v-theme-on-primary)); }
  &__word {
    font-family: var(--zk-font-display);
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 1;
  }
  &--inverse &__bg { fill: #fff; }
  &--inverse &__z { stroke: #0B6E4F; }
  &--inverse &__word { color: #fff; }
}
</style>
