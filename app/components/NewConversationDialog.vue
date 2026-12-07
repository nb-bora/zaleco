<script setup lang="ts">
import { mdiAccountOutline, mdiAccountGroupOutline, mdiMagnify, mdiAccountPlusOutline } from '@mdi/js'

interface OrgMember { id: string, displayName: string, email: string, role: string }

const open = defineModel<boolean>({ default: false })
const session = useSession()
const convs = useConversations()

const mode = ref<'direct' | 'group'>('direct')
const members = ref<OrgMember[]>([])
const loading = ref(false)
const loadError = ref<string | null>(null)
const search = ref('')
const selected = ref<string[]>([])
const title = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

const others = computed(() => members.value.filter(m => m.id !== session.user.value?.id))
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? others.value.filter(m => m.displayName.toLowerCase().includes(q) || m.email.includes(q)) : others.value
})

async function load() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  loading.value = true
  loadError.value = null
  try {
    members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`)
  } catch (e) {
    loadError.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

watch(open, (v) => {
  if (!v) return
  mode.value = 'direct'
  search.value = ''
  selected.value = []
  title.value = ''
  error.value = null
  load()
})

function toggle(id: string) {
  const i = selected.value.indexOf(id)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(id)
}

async function create(body: Record<string, unknown>) {
  const orgId = session.currentOrg.value?.id
  if (!orgId || busy.value) return
  busy.value = true
  error.value = null
  try {
    const { id } = await api<{ id: string }>(`/api/orgs/${orgId}/conversations`, { method: 'POST', body })
    await convs.refresh()
    open.value = false
    await navigateTo(`/discussions/${id}`)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

const canCreateGroup = computed(() => title.value.trim().length > 0 && selected.value.length > 0)
</script>

<template>
  <v-dialog v-model="open" max-width="520" scrollable>
    <v-card class="zk-newconv">
      <v-card-item class="pt-5 px-6">
        <v-card-title class="text-h6">Nouvelle discussion</v-card-title>
        <v-card-subtitle>Avec des membres de « {{ session.currentOrg.value?.name }} »</v-card-subtitle>
      </v-card-item>

      <div class="px-6 pt-2">
        <v-btn-toggle v-model="mode" mandatory color="primary" variant="outlined" density="comfortable" divided class="w-100">
          <v-btn value="direct" class="flex-1-1" :prepend-icon="mdiAccountOutline">Message privé</v-btn>
          <v-btn value="group" class="flex-1-1" :prepend-icon="mdiAccountGroupOutline">Groupe</v-btn>
        </v-btn-toggle>
        <v-text-field v-if="mode === 'group'" v-model="title" label="Nom du groupe" maxlength="80" class="mt-4" />
        <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher un membre" density="compact" class="mt-4" clearable />
      </div>

      <v-card-text class="px-4 zk-newconv__list">
        <div v-if="loading" class="pa-2"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar" /></div>
        <v-alert v-else-if="loadError" type="error" density="compact" class="mx-2">{{ loadError }}</v-alert>
        <EmptyState v-else-if="!others.length" :icon="mdiAccountPlusOutline" title="Vous êtes seul ici" text="Ajoutez des membres à l'organisation pour pouvoir discuter avec eux.">
          <v-btn v-if="session.canManage.value" color="primary" variant="tonal" to="/parametres?onglet=organisation" @click="open = false">Ajouter un membre</v-btn>
        </EmptyState>
        <p v-else-if="!filtered.length" class="text-center zk-muted py-6 mb-0">Aucun membre ne correspond.</p>
        <v-list v-else class="py-0">
          <v-list-item
            v-for="m in filtered" :key="m.id" :title="m.displayName" :subtitle="m.email" rounded="lg"
            :disabled="busy" @click="mode === 'direct' ? create({ kind: 'direct', userId: m.id }) : toggle(m.id)"
          >
            <template #prepend>
              <UserAvatar :id="m.id" :name="m.displayName" :size="36" class="mr-3" />
            </template>
            <template v-if="mode === 'group'" #append>
              <v-checkbox-btn :model-value="selected.includes(m.id)" color="primary" tabindex="-1" @click.stop="toggle(m.id)" />
            </template>
          </v-list-item>
        </v-list>
      </v-card-text>

      <v-alert v-if="error" type="error" density="compact" class="mx-6 mb-2">{{ error }}</v-alert>

      <v-card-actions class="px-6 pb-4">
        <span v-if="mode === 'group'" class="text-caption zk-muted">{{ selected.length }} sélectionné{{ selected.length > 1 ? 's' : '' }}</span>
        <v-spacer />
        <v-btn variant="text" @click="open = false">Annuler</v-btn>
        <v-btn v-if="mode === 'group'" color="primary" :loading="busy" :disabled="!canCreateGroup" @click="create({ kind: 'group', title, memberIds: selected })">Créer le groupe</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.zk-newconv__list {
  min-height: 160px;
  max-height: 46vh;
}
</style>
