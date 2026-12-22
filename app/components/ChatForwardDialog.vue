<script setup lang="ts">
import { mdiAccountGroup, mdiCheck, mdiAlertCircle, mdiMagnify, mdiLockOutline } from '@mdi/js'
import { foldText } from '../../shared/utils/search'

/** Transférer un message texte vers une ou plusieurs de mes conversations (le message part comme un message normal, marqué « Transféré »). */
const props = defineProps<{ modelValue: boolean, text: string, fromE2ee?: boolean, fromConvId: string }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean], 'sent': [convId: string] }>()

const MAX_TARGETS = 5
const session = useSession()
const convs = useConversations()
const e2ee = useE2ee()

const open = computed({ get: () => props.modelValue, set: v => emit('update:modelValue', v) })
const search = ref('')
const picked = ref<string[]>([])
type Status = 'sending' | 'done' | 'failed'
const status = reactive<Record<string, { state: Status, error?: string }>>({})
const ids = new Map<string, string>() // un identifiant d'envoi par destination : un nouvel essai ne crée jamais de doublon
const busy = computed(() => Object.values(status).some(s => s.state === 'sending'))

const targets = computed(() => {
  const q = foldText(search.value.trim())
  return convs.list.value.filter(c => !q || foldText(`${convs.titleOf(c)} ${c.members.map(m => m.displayName).join(' ')}`).includes(q))
})
const preview = computed(() => props.text.replace(/\s+/g, ' ').trim().slice(0, 220))
// Sortir un texte lu dans une conversation chiffrée vers une conversation qui ne l'est pas l'expose au serveur : on le dit.
const exposes = computed(() => !!props.fromE2ee && picked.value.some(id => !convs.list.value.find(c => c.id === id)?.e2ee))

watch(open, (v) => {
  if (!v) return
  search.value = ''
  picked.value = []
  for (const k of Object.keys(status)) delete status[k]
  ids.clear()
})

function toggle(id: string) {
  if (busy.value || status[id]?.state === 'done') return
  if (picked.value.includes(id)) picked.value = picked.value.filter(x => x !== id)
  else if (picked.value.length < MAX_TARGETS) picked.value = [...picked.value, id]
}

async function sendTo(id: string) {
  const c = convs.list.value.find(x => x.id === id)
  const orgId = session.currentOrg.value?.id
  if (!c || !orgId) return
  status[id] = { state: 'sending' }
  try {
    const clientMsgId = ids.get(id) ?? uuidv4()
    ids.set(id, clientMsgId)
    const payload = c.e2ee
      ? { clientMsgId, ciphertext: await e2ee.encrypt(id, clientMsgId, props.text), forwarded: true }
      : { clientMsgId, body: props.text, forwarded: true }
    await api(`/api/orgs/${orgId}/conversations/${id}/messages`, { method: 'POST', body: payload })
    status[id] = { state: 'done' }
    emit('sent', id)
  } catch (e) {
    status[id] = { state: 'failed', error: errorMessage(e) }
  }
}

async function submit() {
  const todo = picked.value.filter(id => status[id]?.state !== 'done')
  await Promise.all(todo.map(sendTo))
  if (picked.value.every(id => status[id]?.state === 'done')) setTimeout(() => (open.value = false), 700)
}
const failed = computed(() => picked.value.some(id => status[id]?.state === 'failed'))
</script>

<template>
  <v-dialog v-model="open" max-width="460" scrollable>
    <v-card rounded="lg" title="Transférer le message">
      <v-card-text class="pt-0">
        <div class="zk-fwd__quote" aria-label="Message à transférer">{{ preview }}</div>
        <v-text-field
          v-model="search" label="Rechercher une discussion" :prepend-inner-icon="mdiMagnify" density="comfortable" variant="outlined"
          hide-details class="mt-3" autocomplete="off" clearable
        />
      </v-card-text>
      <v-divider />
      <v-card-text class="pa-0 zk-fwd__list">
        <v-list v-if="targets.length" lines="one" density="comfortable" role="listbox" aria-label="Destinations" aria-multiselectable="true">
          <v-list-item
            v-for="c in targets" :key="c.id" role="option" :aria-selected="picked.includes(c.id)" :disabled="busy && !picked.includes(c.id)"
            @click="toggle(c.id)"
          >
            <template #prepend>
              <UserAvatar v-if="c.kind === 'direct'" :id="convs.peerOf(c)?.id" :name="convs.titleOf(c)" :size="36" class="mr-3" />
              <v-avatar v-else size="36" color="secondary" variant="tonal" class="mr-3"><v-icon :icon="mdiAccountGroup" /></v-avatar>
            </template>
            <v-list-item-title>{{ convs.titleOf(c) }}</v-list-item-title>
            <v-list-item-subtitle v-if="status[c.id]?.state === 'failed'" class="text-error">{{ status[c.id]?.error ?? 'Échec' }}</v-list-item-subtitle>
            <v-list-item-subtitle v-else-if="c.id === fromConvId">Cette discussion</v-list-item-subtitle>
            <template #append>
              <v-progress-circular v-if="status[c.id]?.state === 'sending'" indeterminate size="20" width="2" />
              <v-icon v-else-if="status[c.id]?.state === 'done'" :icon="mdiCheck" color="success" aria-label="Transféré" />
              <v-icon v-else-if="status[c.id]?.state === 'failed'" :icon="mdiAlertCircle" color="error" aria-label="Échec" />
              <v-icon v-else-if="c.e2ee" :icon="mdiLockOutline" size="16" class="mr-2" aria-label="Chiffrée de bout en bout" />
              <v-checkbox-btn v-if="!status[c.id] || status[c.id]?.state === 'failed'" :model-value="picked.includes(c.id)" :aria-label="`Choisir ${convs.titleOf(c)}`" tabindex="-1" @click.stop="toggle(c.id)" />
            </template>
          </v-list-item>
        </v-list>
        <div v-else class="pa-6 text-center text-medium-emphasis">Aucune discussion ne correspond.</div>
      </v-card-text>
      <v-divider />
      <v-alert v-if="exposes" type="warning" variant="tonal" density="compact" class="ma-3 mb-0" :icon="mdiLockOutline">
        Ce message vient d'une conversation chiffrée de bout en bout : vers une conversation non chiffrée, le serveur pourra le lire.
      </v-alert>
      <v-card-actions class="pa-4">
        <span class="text-caption text-medium-emphasis">{{ picked.length }}/{{ MAX_TARGETS }} choisie{{ picked.length > 1 ? 's' : '' }}</span>
        <v-spacer />
        <v-btn variant="text" :disabled="busy" @click="open = false">Fermer</v-btn>
        <v-btn color="primary" variant="flat" :disabled="!picked.length" :loading="busy" @click="submit">{{ failed ? 'Réessayer' : 'Transférer' }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-fwd__quote {
  padding: 8px 12px; border-left: 3px solid rgb(var(--v-theme-primary)); border-radius: 8px; background: rgba(var(--v-theme-on-surface), 0.06);
  font-size: 0.9rem; max-height: 76px; overflow: hidden; word-break: break-word;
}
.zk-fwd__list { max-height: 320px; overflow-y: auto; }
</style>
