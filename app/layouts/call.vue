<script setup lang="ts">
// Plein écran sombre, sans navigation : l'attention reste sur la réunion.
</script>

<template>
  <v-app theme="zalekoDark">
    <v-main class="zk-call-main">
      <slot />
    </v-main>
  </v-app>
</template>

<style>
.zk-call-main { background: #0c1210; min-height: 100dvh; }
</style>
