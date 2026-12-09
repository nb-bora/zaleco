<script setup lang="ts">
import { mdiForumOutline, mdiLockOutline, mdiSquareEditOutline } from '@mdi/js'

const open = () => navigateTo({ query: { nouveau: '1' } })
</script>

<template>
  <div class="zk-thread-empty">
    <EmptyState :icon="mdiForumOutline" title="Sélectionnez une discussion" text="Choisissez une conversation à gauche, ou commencez-en une nouvelle.">
      <v-btn color="primary" :prepend-icon="mdiSquareEditOutline" @click="open">Nouvelle discussion</v-btn>
    </EmptyState>
    <p class="zk-thread-empty__note"><v-icon :icon="mdiLockOutline" size="14" /> Les nouvelles discussions directes sont chiffrées de bout en bout.</p>
  </div>
</template>

<style scoped>
.zk-thread-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background:
    radial-gradient(60% 50% at 50% 38%, rgba(var(--v-theme-primary), 0.07), transparent 70%),
    rgb(var(--v-theme-background));
}
.zk-thread-empty__note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.78rem;
  color: rgba(var(--v-theme-on-surface), 0.5);
}
</style>
