<script setup lang="ts">
import { mdiCalendarRemove, mdiArrowLeft } from '@mdi/js'

// Lien de l'invitation d'une série : envoie vers la prochaine réunion de la série qui peut être rejointe.
useHead({ title: 'Réunion récurrente · ZALEKO' })
const route = useRoute()
const orgId = String(route.params.orgId)
const seriesId = String(route.params.seriesId)
const error = ref<string | null>(null)
const loading = ref(true)

onMounted(async () => {
  try {
    const next = await api<{ code: string }>(`/api/orgs/${orgId}/series/${seriesId}/next`)
    await navigateTo(`/appel/${orgId}/${next.code}`, { replace: true })
  } catch (e) {
    error.value = errorMessage(e)
    loading.value = false
  }
})
</script>

<template>
  <div class="zk-serie">
    <p v-if="loading && !error" class="zk-muted" aria-busy="true">Recherche de la prochaine réunion…</p>
    <EmptyState
      v-else
      :icon="mdiCalendarRemove"
      title="Plus de réunion à venir"
      :text="error ?? 'Cette série ne contient plus de réunion que vous pouvez rejoindre.'"
    >
      <v-btn variant="tonal" :prepend-icon="mdiArrowLeft" to="/reunions">Voir mes réunions</v-btn>
    </EmptyState>
  </div>
</template>

<style scoped>
.zk-serie { padding: 48px 20px; }
</style>
