<script setup lang="ts">
defineProps<{ icon: string, title: string, text?: string, tone?: 'neutral' | 'error' }>()
</script>

<template>
  <div class="zk-empty" :class="{ 'zk-empty--error': tone === 'error' }" role="status">
    <div class="zk-empty__icon">
      <v-icon :icon="icon" size="28" />
    </div>
    <h3 class="text-h6 mb-1">{{ title }}</h3>
    <p v-if="text" class="zk-muted text-body-2 mb-0">{{ text }}</p>
    <div v-if="$slots.default" class="mt-5 d-flex ga-2 justify-center flex-wrap">
      <slot />
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-empty {
  text-align: center;
  padding: 40px 24px;
  max-width: 380px;
  margin: 0 auto;
  &__icon {
    width: 64px;
    height: 64px;
    margin: 0 auto 16px;
    display: grid;
    place-items: center;
    border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.1);
  }
  &--error &__icon {
    color: rgb(var(--v-theme-error));
    background: rgba(var(--v-theme-error), 0.1);
  }
}
</style>
