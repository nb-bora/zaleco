<script setup lang="ts">
import { mdiDownload, mdiDeleteOutline, mdiClose } from '@mdi/js'
import { formatBytes, formatRecDuration } from '~/utils/breakouts'

// Enregistrements d'une réunion : lecture dans la page, téléchargement, suppression (organisateur).
interface Rec { id: string, startedAt: string, stoppedAt: string | null, mime: string, size: number, durationMs: number | null, startedBy: string, canDelete: boolean }
const props = defineProps<{ callId: string | null, title?: string | null }>()
const open = defineModel<boolean>({ default: false })
const emit = defineEmits<{ changed: [] }>()
const session = useSession()

const list = ref<Rec[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const current = ref<Rec | null>(null)
const confirmId = ref<string | null>(null)
const orgId = computed(() => session.currentOrg.value?.id)
const src = (r: Rec, dl = false) => `/api/orgs/${orgId.value}/recordings/${r.id}/media${dl ? '?download=1' : ''}`

async function load() {
  if (!orgId.value || !props.callId) return
  loading.value = true
  error.value = null
  try {
    list.value = await api<Rec[]>(`/api/orgs/${orgId.value}/calls/${props.callId}/recordings`)
    current.value = list.value[0] ?? null
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}
watch(open, (v) => { if (v) void load(); else { current.value = null; confirmId.value = null } })

async function remove(r: Rec) {
  try {
    await api(`/api/orgs/${orgId.value}/calls/${props.callId}/recordings/${r.id}`, { method: 'DELETE' })
    confirmId.value = null
    await load()
    emit('changed')
  } catch (e) {
    error.value = errorMessage(e)
  }
}
const when = (d: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(d))
</script>

<template>
  <v-dialog v-model="open" max-width="860" scrollable>
    <v-card>
      <v-card-title class="d-flex align-center">
        <span class="flex-1-1 text-truncate">Enregistrements{{ title ? ` · ${title}` : '' }}</span>
        <v-btn :icon="mdiClose" variant="text" aria-label="Fermer" @click="open = false" />
      </v-card-title>
      <v-card-text>
        <v-alert v-if="error" type="error" density="compact" class="mb-3">{{ error }}</v-alert>
        <v-progress-linear v-if="loading" indeterminate />
        <template v-else-if="current">
          <video :key="current.id" class="zk-rec__video" controls preload="metadata" :src="src(current)" />
          <p class="zk-rec__note">Les enregistrements WebM ne contiennent pas d'index de position : la barre de lecture peut se comporter de façon approximative sur de longues vidéos. Téléchargez le fichier pour le lire dans un lecteur dédié.</p>
          <ul class="zk-rec__list">
            <li v-for="r in list" :key="r.id" :class="{ on: current.id === r.id }">
              <button type="button" class="zk-rec__pick" @click="current = r">
                <strong>{{ when(r.startedAt) }}</strong>
                <span>{{ formatRecDuration(r.durationMs) }} · {{ formatBytes(r.size) }} · par {{ r.startedBy }}</span>
              </button>
              <v-btn :icon="mdiDownload" size="small" variant="text" :href="src(r, true)" aria-label="Télécharger" />
              <template v-if="r.canDelete">
                <v-btn v-if="confirmId !== r.id" :icon="mdiDeleteOutline" size="small" variant="text" color="error" aria-label="Supprimer" @click="confirmId = r.id" />
                <v-btn v-else size="small" color="error" variant="flat" @click="remove(r)">Confirmer</v-btn>
              </template>
            </li>
          </ul>
        </template>
        <p v-else-if="!error" class="text-medium-emphasis">Aucun enregistrement pour cette réunion.</p>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-rec {
  &__video { width: 100%; max-height: 60vh; background: #000; border-radius: var(--zk-radius); }
  &__note { font-size: 0.75rem; opacity: 0.6; margin: 8px 0 12px; }
  &__list { list-style: none; margin: 0; padding: 0; li { display: flex; align-items: center; gap: 4px; border-radius: var(--zk-radius); padding: 2px 6px; &.on { background: rgba(var(--v-theme-primary), 0.1); } } }
  &__pick { flex: 1; min-width: 0; text-align: left; display: flex; flex-direction: column; padding: 8px; background: none; border: 0; cursor: pointer; color: inherit; span { font-size: 0.8rem; opacity: 0.65; } }
}
</style>
