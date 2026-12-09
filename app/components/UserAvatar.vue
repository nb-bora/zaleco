<script setup lang="ts">
// Avatar à initiales ; couleur stable déduite de l'identifiant (même personne = même couleur partout).
const props = withDefaults(defineProps<{ id?: string, name: string, size?: number, src?: string | null }>(), { size: 40, id: '', src: null })
const failed = ref(false)
watch(() => props.src, () => { failed.value = false })

const PALETTE = ['#0B6E4F', '#C4532B', '#2A6FB0', '#8A5CC2', '#B7791F', '#1E8A8A', '#B23A6B', '#4F6D2F']
const color = computed(() => {
  let h = 0
  for (const ch of props.id || props.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
})
</script>

<template>
  <v-avatar :size="size" :color="color" class="zk-avatar" :aria-label="name">
    <v-img v-if="src && !failed" :src="src" :alt="name" cover @error="failed = true" />
    <span v-else :style="{ fontSize: `${Math.round(size * 0.38)}px` }">{{ initials(name) }}</span>
  </v-avatar>
</template>

<style scoped>
.zk-avatar {
  color: #fff;
  font-weight: 600;
  letter-spacing: 0.02em;
  flex: none;
}
</style>
