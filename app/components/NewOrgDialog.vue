<script setup lang="ts">
import { mdiDomain } from '@mdi/js'

const open = defineModel<boolean>({ default: false })
const session = useSession()
const name = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

watch(open, (v) => {
  if (v) { name.value = ''; error.value = null }
})

async function submit() {
  if (!name.value.trim() || busy.value) return
  busy.value = true
  error.value = null
  try {
    const { id } = await api<{ id: string }>('/api/orgs', { method: 'POST', body: { name: name.value } })
    await session.refresh()
    session.selectOrg(id)
    useConversations().refresh()
    open.value = false
    await navigateTo('/parametres?onglet=organisation')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <v-dialog v-model="open" max-width="460">
    <v-card class="pa-2">
      <v-card-item>
        <template #prepend>
          <div class="zk-dialog-icon"><v-icon :icon="mdiDomain" /></div>
        </template>
        <v-card-title>Nouvelle organisation</v-card-title>
        <v-card-subtitle>Une équipe, une entreprise, une association…</v-card-subtitle>
      </v-card-item>
      <v-form @submit.prevent="submit">
        <v-card-text>
          <v-text-field v-model="name" label="Nom de l'organisation" autofocus maxlength="80" counter />
          <v-alert v-if="error" type="error" density="compact" class="mt-3">{{ error }}</v-alert>
        </v-card-text>
        <v-card-actions class="px-4 pb-3">
          <v-spacer />
          <v-btn variant="text" @click="open = false">Annuler</v-btn>
          <v-btn color="primary" type="submit" :loading="busy" :disabled="!name.trim()">Créer</v-btn>
        </v-card-actions>
      </v-form>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.zk-dialog-icon {
  width: 40px;
  height: 40px;
  border-radius: var(--zk-radius);
  display: grid;
  place-items: center;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.12);
}
</style>
