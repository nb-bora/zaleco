<script setup lang="ts">
import { mdiStar, mdiStarOff, mdiAlertCircleOutline, mdiLockOutline, mdiClose } from '@mdi/js'

/** Mes messages favoris (étoilés), toutes discussions confondues. Privé : personne d'autre ne les voit. */
interface Starred {
  conversationId: string, seq: number, senderId: string, senderName: string, body: string, encrypted: boolean,
  attachment: 'image' | 'audio' | 'file' | null, createdAt: string, starredAt: string
}
const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean] }>()

const session = useSession()
const convs = useConversations()
const router = useRouter()
const open = computed({ get: () => props.modelValue, set: v => emit('update:modelValue', v) })

const items = ref<Starred[]>([])
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref<string | null>(null)
const orgId = computed(() => session.currentOrg.value?.id)

async function load() {
  if (!orgId.value) return
  state.value = 'loading'
  try {
    items.value = await api<Starred[]>(`/api/orgs/${orgId.value}/starred`)
    state.value = 'ready'
  } catch (e) {
    error.value = errorMessage(e)
    state.value = 'error'
  }
}
watch(open, (v) => { if (v) void load() })

const convOf = (id: string) => convs.list.value.find(c => c.id === id)
const where = (s: Starred) => { const c = convOf(s.conversationId); return c ? convs.titleOf(c) : 'Discussion' }
const who = (s: Starred) => (s.senderId === session.user.value?.id ? 'Vous' : s.senderName)
const text = (s: Starred) => s.body.replace(/\s+/g, ' ').trim() || (s.attachment ? attachmentLabel(s.attachment) : s.encrypted ? 'Message chiffré' : 'Message')

async function go(s: Starred) {
  open.value = false
  await router.push({ path: `/discussions/${s.conversationId}`, query: { m: String(s.seq) } })
}
async function unstar(s: Starred) {
  const before = items.value
  items.value = items.value.filter(x => !(x.conversationId === s.conversationId && x.seq === s.seq))
  try {
    await api(`/api/orgs/${orgId.value}/conversations/${s.conversationId}/messages/${s.seq}/star`, { method: 'DELETE' })
  } catch (e) {
    items.value = before
    error.value = errorMessage(e)
  }
}
</script>

<template>
  <v-dialog v-model="open" max-width="520" scrollable>
    <v-card rounded="lg">
      <v-card-title class="d-flex align-center pr-2">
        <v-icon :icon="mdiStar" color="warning" class="mr-2" />
        Messages favoris
        <v-spacer />
        <v-btn :icon="mdiClose" variant="text" size="small" aria-label="Fermer" @click="open = false" />
      </v-card-title>
      <v-card-text class="pa-0 zk-star__body">
        <div v-if="state === 'loading'" class="pa-4"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-two-line" class="bg-transparent" /></div>
        <EmptyState v-else-if="state === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible" :text="error ?? undefined">
          <v-btn variant="tonal" @click="load">Réessayer</v-btn>
        </EmptyState>
        <EmptyState v-else-if="!items.length" :icon="mdiStar" title="Aucun favori" text="Dans le menu d'un message, choisissez « Mettre en favori » pour le retrouver ici. Vos favoris restent privés." />
        <v-list v-else lines="two" density="comfortable" aria-label="Favoris">
          <v-list-item v-for="s in items" :key="`${s.conversationId}-${s.seq}`" @click="go(s)">
            <v-list-item-title class="d-flex align-center">
              <span class="text-truncate">{{ where(s) }}</span>
              <span class="text-caption text-medium-emphasis ml-auto pl-2 flex-none">{{ formatListDate(s.createdAt) }}</span>
            </v-list-item-title>
            <v-list-item-subtitle class="zk-star__text">
              <strong>{{ who(s) }} :</strong> <v-icon v-if="s.encrypted" :icon="mdiLockOutline" size="12" /> {{ text(s) }}
            </v-list-item-subtitle>
            <template #append>
              <v-btn :icon="mdiStarOff" variant="text" size="small" :aria-label="`Retirer des favoris : ${text(s)}`" @click.stop="unstar(s)" />
            </template>
          </v-list-item>
        </v-list>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-star__body { min-height: 160px; max-height: 480px; overflow-y: auto; }
.zk-star__text { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
