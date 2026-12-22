<script setup lang="ts">
// En-tête commun des pages : pastille d'icône teintée, titre, description, indicateur (slot « meta ») et actions à droite.
defineProps<{ icon: string, title: string, subtitle?: string }>()
</script>

<template>
  <header class="zk-ph">
    <span class="zk-ph__icon" aria-hidden="true"><v-icon :icon="icon" size="26" /></span>
    <div class="zk-ph__text">
      <h1 class="zk-ph__title">{{ title }}</h1>
      <p v-if="subtitle" class="zk-ph__sub">{{ subtitle }}</p>
      <slot name="meta" />
    </div>
    <div v-if="$slots.actions" class="zk-ph__actions"><slot name="actions" /></div>
  </header>
</template>

<style scoped lang="scss">
.zk-ph {
  display: flex; align-items: center; gap: 16px; margin-bottom: 20px;
  &__icon {
    flex: none; width: 52px; height: 52px; display: grid; place-items: center; border-radius: var(--zk-radius);
    color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1);
  }
  &__text { flex: 1 1 auto; min-width: 0; }
  &__title { font-size: clamp(1.5rem, 2.4vw, 1.85rem); }
  &__sub { margin: 4px 0 0; font-size: 0.92rem; color: rgba(var(--v-theme-on-surface), 0.62); }
  &__actions { flex: none; display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  @media (max-width: 720px) {
    flex-wrap: wrap; gap: 12px;
    &__icon { width: 44px; height: 44px; border-radius: var(--zk-radius); }
    &__text { flex-basis: calc(100% - 60px); }
    &__actions { flex-basis: 100%; justify-content: stretch; > * { flex: 1 1 0; } }
  }
}
</style>
