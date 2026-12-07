<script setup lang="ts">
import { mdiForumOutline } from '@mdi/js'
</script>

<template>
  <div class="zk-thread-empty">
    <EmptyState :icon="mdiForumOutline" title="Sélectionnez une discussion" text="Choisissez une conversation à gauche, ou commencez-en une nouvelle." />
  </div>
</template>

<style scoped>
.zk-thread-empty {
  flex: 1;
  display: grid;
  place-items: center;
  background: rgb(var(--v-theme-background));
}
</style>
