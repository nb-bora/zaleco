<script setup lang="ts">
import {
  mdiArrowLeft, mdiAccountGroup, mdiClockOutline, mdiCheck, mdiAlertCircle, mdiRefresh,
  mdiArrowDown, mdiVideoOutline, mdiLockOpenVariantOutline, mdiLockOutline, mdiChatOutline, mdiMessageAlertOutline,
} from '@mdi/js'
import { useDisplay } from 'vuetify'
import type { Envelope } from '~/utils/e2ee/engine'

interface Msg { id: string, seq: number, senderId: string, senderName: string, clientMsgId: string, body: string, createdAt: string, attachments: Att[], ciphertext?: Envelope | null, undecryptable?: boolean }
interface Outgoing { envelope?: Envelope, clientMsgId: string, body: string, attachments: Att[], createdAt: string, status: 'sending' | 'failed', error?: string }
interface Page { messages: Msg[], hasMore: boolean, lastSeq: number, lastReadSeq: number }

const route = useRoute()
const session = useSession()
const convs = useConversations()
const e2ee = useE2ee()
const { mobile } = useDisplay()
const online = useOnline()

const convId = route.params.id as string
const orgId = session.currentOrg.value?.id
const base = `/api/orgs/${orgId}/conversations/${convId}`

const conv = computed(() => convs.list.value.find(c => c.id === convId) ?? null)
const title = computed(() => (conv.value ? convs.titleOf(conv.value) : ''))
const me = computed(() => session.user.value?.id)
const meetings = useMeetings()

useHead({ title: computed(() => `${title.value || 'Discussion'} · ZALEKO`) })

// ---------------------------------------------------------------- état
const messages = ref<Msg[]>([])
const outbox = ref<Outgoing[]>([])
const state = ref<'loading' | 'ready' | 'notfound' | 'error'>('loading')
const loadError = ref<string | null>(null)
const hasMore = ref(false)
const loadingOlder = ref(false)
const unreadMarker = ref<number | null>(null) // seq du premier message non lu à l'ouverture
const syncError = ref(false)

const scroller = ref<HTMLElement | null>(null)
const atBottom = ref(true)
const newBelow = ref(0)

const lastSeq = computed(() => messages.value.at(-1)?.seq ?? 0)

function merge(incoming: Msg[]) {
  if (!incoming.length) return 0
  const known = new Set(messages.value.map(m => m.seq))
  const fresh = incoming.filter(m => !known.has(m.seq))
  if (!fresh.length) return 0
  messages.value = [...messages.value, ...fresh].sort((a, b) => a.seq - b.seq)
  // Un message confirmé par le serveur remplace sa version « en attente ».
  const confirmed = new Set(fresh.filter(m => m.senderId === me.value).map(m => m.clientMsgId))
  if (confirmed.size) outbox.value = outbox.value.filter(o => !confirmed.has(o.clientMsgId))
  return fresh.filter(m => m.senderId !== me.value).length
}

// ---------------------------------------------------------------- chargement
async function loadInitial() {
  state.value = 'loading'
  try {
    const page = await api<Page>(`${base}/messages?limit=50`)
    messages.value = await openMsgs(page.messages)
    hasMore.value = page.hasMore
    const firstUnread = page.messages.find(m => m.seq > page.lastReadSeq && m.senderId !== me.value)
    unreadMarker.value = firstUnread?.seq ?? null
    state.value = 'ready'
    await nextTick()
    if (unreadMarker.value) document.getElementById(`m-${unreadMarker.value}`)?.scrollIntoView({ block: 'center' })
    else scrollToBottom(false)
    markRead()
  } catch (e) {
    if (statusOf(e) === 404) state.value = 'notfound'
    else {
      loadError.value = errorMessage(e)
      state.value = 'error'
    }
  }
}

async function loadOlder() {
  if (loadingOlder.value || !hasMore.value || !messages.value.length) return
  loadingOlder.value = true
  const el = scroller.value
  const before = el ? el.scrollHeight - el.scrollTop : 0
  try {
    const page = await api<Page>(`${base}/messages?before=${messages.value[0]!.seq}&limit=50`)
    messages.value = [...(await openMsgs(page.messages)), ...messages.value]
    hasMore.value = page.hasMore
    await nextTick()
    if (el) el.scrollTop = el.scrollHeight - before // conserve la position de lecture
  } catch {
    /* bouton toujours disponible pour réessayer */
  } finally {
    loadingOlder.value = false
  }
}

// Synchronisation : tout ce qui suit le dernier seq connu (rattrape aussi après une coupure).
let syncing = false
async function sync() {
  if (state.value !== 'ready' || syncing) return
  syncing = true
  try {
    let more = true
    while (more) {
      const page = await api<Page>(`${base}/messages?after=${lastSeq.value}&limit=200`)
      const wasAtBottom = atBottom.value
      const added = merge(await openMsgs(page.messages))
      more = page.hasMore
      if (added || page.messages.length) {
        await nextTick()
        if (wasAtBottom) scrollToBottom(true)
        else newBelow.value += added
      }
    }
    syncError.value = false
    markRead()
  } catch {
    syncError.value = true
  } finally {
    syncing = false
  }
}

const peerFps = ref<{ deviceId: string, fingerprint: string }[]>([])
async function loadFingerprints() {
  if (!conv.value?.e2ee) return
  try { peerFps.value = await e2ee.peerFingerprints(convId) } catch { peerFps.value = [] }
}

// ---------------------------------------------------------------- déchiffrement
/** Remplace le chiffré par le texte lisible ; un message qu'on ne peut pas lire sur cet appareil est signalé comme tel. */
async function openMsgs(list: Msg[]): Promise<Msg[]> {
  const out: Msg[] = []
  for (const m of [...list].sort((a, b) => a.seq - b.seq)) { // dans l'ordre : c'est celui du ratchet
    if (!m.ciphertext) { out.push(m); continue }
    const text = await e2ee.decrypt(convId, { clientMsgId: m.clientMsgId, ciphertext: m.ciphertext })
    out.push({ ...m, body: text ?? '', undecryptable: text === null })
  }
  return out
}

// ---------------------------------------------------------------- envoi (idempotent)
async function deliver(o: Outgoing) {
  o.status = 'sending'
  o.error = undefined
  try {
    // Conversation chiffrée : le texte est chiffré ici, dans le navigateur ; le serveur ne reçoit que l'enveloppe.
    if (conv.value?.e2ee && !o.envelope) o.envelope = await e2ee.encrypt(convId, o.clientMsgId, o.body)
    const payload = o.envelope ? { clientMsgId: o.clientMsgId, ciphertext: o.envelope } : { clientMsgId: o.clientMsgId, body: o.body, attachmentIds: o.attachments.map(a => a.id) }
    const res = await api<{ message: Msg }>(`${base}/messages`, { method: 'POST', body: payload })
    const [shown] = await openMsgs([res.message])
    merge([shown!])
    convs.markReadLocally(convId, res.message.seq)
    if (conv.value) conv.value.last = { body: shown!.body, senderId: res.message.senderId, at: res.message.createdAt, seq: res.message.seq, encrypted: false, attachment: res.message.attachments[0]?.kind ?? null }
    await nextTick()
    scrollToBottom(true)
  } catch (e) {
    const status = statusOf(e)
    o.status = 'failed'
    // Erreur de chiffrement (pas de réseau en cause) : message explicite, pas de renvoi automatique.
    const local = !status && (e as { code?: string }).code ? (e as Error).message : undefined
    o.error = local ?? (status && status < 500 ? errorMessage(e) : undefined)
  }
}

function send(p: { body: string, attachments: Att[] }) {
  const o = reactive<Outgoing>({ clientMsgId: uuidv4(), body: p.body, attachments: p.attachments, createdAt: new Date().toISOString(), status: 'sending' })
  outbox.value.push(o)
  nextTick(() => scrollToBottom(true))
  deliver(o)
}

// Retour du réseau : on renvoie les échecs avec le MÊME clientMsgId (aucun doublon possible).
watch(online, (up) => {
  if (up) outbox.value.filter(o => o.status === 'failed' && !o.error).forEach(deliver)
})

function discard(o: Outgoing) {
  outbox.value = outbox.value.filter(x => x !== o)
}

// ---------------------------------------------------------------- aperçu des pièces jointes
const viewer = reactive<{ open: boolean, items: Att[], index: number }>({ open: false, items: [], index: 0 })
function openAttachment(group: Att[], a: Att) {
  const items = a.kind === 'image' ? group.filter(x => x.kind === 'image') : [a]
  viewer.items = items
  viewer.index = Math.max(0, items.findIndex(x => x.id === a.id))
  viewer.open = true
}

// Glisser-déposer de fichiers sur la conversation.
const composer = ref<{ addFiles: (f: Iterable<File>) => void } | null>(null)
const dragging = ref(false)
let dragDepth = 0
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
function onDragEnter(e: DragEvent) { if (hasFiles(e)) { dragDepth++; dragging.value = true } }
function onDragLeave() { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dragging.value = false }
function onDrop(e: DragEvent) {
  dragDepth = 0
  dragging.value = false
  if (e.dataTransfer?.files.length) composer.value?.addFiles(Array.from(e.dataTransfer.files))
}

// ---------------------------------------------------------------- lecture et défilement
let readTimer: ReturnType<typeof setTimeout> | undefined
let lastReported = 0
function markRead() {
  clearTimeout(readTimer)
  readTimer = setTimeout(async () => {
    const seq = lastSeq.value
    if (!seq || seq <= lastReported || document.visibilityState !== 'visible' || !atBottom.value) return
    lastReported = seq
    convs.markReadLocally(convId, seq)
    await api(`${base}/read`, { method: 'POST', body: { seq } }).catch(() => (lastReported = 0))
  }, 400)
}

function onScroll() {
  const el = scroller.value
  if (!el) return
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  if (atBottom.value) {
    newBelow.value = 0
    markRead()
  }
  if (el.scrollTop < 120) loadOlder()
}

function scrollToBottom(smooth: boolean) {
  const el = scroller.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  newBelow.value = 0
}

// ---------------------------------------------------------------- présentation
interface Row { type: 'day', key: string, label: string }
interface MsgRow { type: 'msg', key: string, m: Msg, mine: boolean, first: boolean, last: boolean, unreadStart: boolean }

const GROUP_GAP = 5 * 60_000
const rows = computed<(Row | MsgRow)[]>(() => {
  const out: (Row | MsgRow)[] = []
  const list = messages.value
  list.forEach((m, i) => {
    const prev = list[i - 1]
    const next = list[i + 1]
    if (!prev || !sameDay(prev.createdAt, m.createdAt))
      out.push({ type: 'day', key: `d-${m.seq}`, label: formatDayLabel(m.createdAt) })
    const unreadStart = unreadMarker.value === m.seq
    const joinsPrev = prev && prev.senderId === m.senderId && sameDay(prev.createdAt, m.createdAt)
      && +new Date(m.createdAt) - +new Date(prev.createdAt) < GROUP_GAP && !unreadStart
    const joinsNext = next && next.senderId === m.senderId && sameDay(next.createdAt, m.createdAt)
      && +new Date(next.createdAt) - +new Date(m.createdAt) < GROUP_GAP && unreadMarker.value !== next.seq
    out.push({ type: 'msg', key: `m-${m.seq}`, m, mine: m.senderId === me.value, first: !joinsPrev, last: !joinsNext, unreadStart })
  })
  return out
})

const isGroup = computed(() => conv.value?.kind === 'group')
const subtitle = computed(() => {
  if (!conv.value) return ''
  if (conv.value.kind === 'group') return conv.value.members.map(m => (m.id === me.value ? 'vous' : m.displayName.split(/\s+/)[0])).join(', ')
  return 'Message privé'
})

onMounted(loadInitial)
usePolling(sync, 2500)
onBeforeUnmount(() => clearTimeout(readTimer))
</script>

<template>
  <div class="zk-thread" @dragenter.prevent="onDragEnter" @dragover.prevent @dragleave="onDragLeave" @drop.prevent="onDrop">
    <!-- En-tête -->
    <header class="zk-thread__head">
      <v-btn v-if="mobile" :icon="mdiArrowLeft" variant="text" :active="false" to="/discussions" aria-label="Retour aux discussions" class="ml-n2" />
      <template v-if="conv">
        <UserAvatar v-if="conv.kind === 'direct'" :id="convs.peerOf(conv)?.id" :name="title" :size="40" />
        <v-avatar v-else size="40" color="secondary" variant="tonal"><v-icon :icon="mdiAccountGroup" /></v-avatar>
        <div class="zk-thread__title">
          <div class="zk-thread__name">{{ title }}</div>
          <div class="zk-thread__sub">{{ subtitle }}</div>
        </div>
      </template>
      <v-skeleton-loader v-else type="list-item-avatar" class="flex-1-1 bg-transparent" />
      <v-spacer />
      <v-tooltip text="Démarrer un appel vidéo" location="bottom">
        <template #activator="{ props }">
          <v-btn v-bind="props" :icon="mdiVideoOutline" variant="tonal" color="primary" size="small" :loading="meetings.starting.value" :disabled="!conv" aria-label="Démarrer un appel vidéo" @click="meetings.start({ conversationId: convId })" />
        </template>
      </v-tooltip>
      <!-- Transparence : l'étiquette dit exactement ce qui protège cette conversation. -->
      <v-tooltip max-width="340" location="bottom end" @update:model-value="v => v && loadFingerprints()">
        <template #activator="{ props }">
          <v-chip v-if="conv?.e2ee" v-bind="props" size="small" variant="tonal" color="success" :prepend-icon="mdiLockOutline" class="zk-thread__e2ee">
            {{ mobile ? 'E2EE' : 'Chiffré de bout en bout' }}
          </v-chip>
          <v-chip v-else v-bind="props" size="small" variant="tonal" :prepend-icon="mdiLockOpenVariantOutline" class="zk-thread__e2ee">
            {{ mobile ? 'Non E2EE' : 'Non chiffré de bout en bout' }}
          </v-chip>
        </template>
        <template v-if="conv?.e2ee">
          Seuls vous et votre interlocuteur pouvez lire ces messages : le serveur ne voit que du chiffré.
          Pour exclure qu'un serveur malveillant ait substitué des clés, comparez ces empreintes de vive voix.
          <div class="mt-2 text-caption" style="word-break: break-all">
            Vous : {{ e2ee.fingerprint.value ?? '…' }}<br>
            <template v-for="p in peerFps" :key="p.deviceId">{{ title }} : {{ p.fingerprint }}<br></template>
          </div>
        </template>
        <template v-else>
          Les messages sont protégés pendant le transport (HTTPS) et isolés par organisation, mais le serveur peut les lire.
          Cette conversation a été créée avant l'activation du chiffrement de bout en bout.
        </template>
      </v-tooltip>
    </header>

    <!-- Fil -->
    <div ref="scroller" class="zk-thread__scroll" role="log" aria-live="polite" aria-label="Messages" @scroll.passive="onScroll">
      <div v-if="state === 'loading'" class="zk-thread__inner">
        <div v-for="i in 6" :key="i" class="zk-skel" :class="{ 'zk-skel--mine': i % 3 === 0 }">
          <v-skeleton-loader type="text" :width="120 + (i * 37) % 160" class="bg-transparent" />
        </div>
      </div>

      <div v-else-if="state === 'notfound'" class="zk-thread__center">
        <EmptyState :icon="mdiMessageAlertOutline" title="Conversation introuvable" text="Elle n'existe pas, ou vous n'en faites pas partie dans cette organisation.">
          <v-btn variant="tonal" to="/discussions">Retour aux discussions</v-btn>
        </EmptyState>
      </div>

      <div v-else-if="state === 'error'" class="zk-thread__center">
        <EmptyState :icon="mdiAlertCircle" tone="error" title="Chargement impossible" :text="loadError ?? undefined">
          <v-btn variant="tonal" :prepend-icon="mdiRefresh" @click="loadInitial">Réessayer</v-btn>
        </EmptyState>
      </div>

      <div v-else class="zk-thread__inner">
        <div v-if="hasMore" class="text-center py-2">
          <v-btn variant="text" size="small" :loading="loadingOlder" @click="loadOlder">Messages précédents</v-btn>
        </div>
        <div v-else-if="messages.length" class="zk-thread__start">
          <span>Début de la conversation</span>
        </div>

        <div v-if="!messages.length && !outbox.length" class="zk-thread__center py-12">
          <EmptyState :icon="mdiChatOutline" :title="`Dites bonjour${conv && conv.kind === 'direct' ? ` à ${title.split(/\s+/)[0]}` : ''} 👋`" text="Votre premier message ouvrira la conversation." />
        </div>

        <template v-for="r in rows" :key="r.key">
          <div v-if="r.type === 'day'" class="zk-day"><span>{{ r.label }}</span></div>
          <template v-else>
            <div v-if="r.unreadStart" class="zk-unread"><span>Nouveaux messages</span></div>
            <div :id="`m-${r.m.seq}`" class="zk-msg" :class="{ 'is-mine': r.mine, 'is-first': r.first, 'is-last': r.last }">
              <div v-if="isGroup && !r.mine" class="zk-msg__avatar">
                <UserAvatar v-if="r.last" :id="r.m.senderId" :name="r.m.senderName" :size="30" />
              </div>
              <div class="zk-msg__bubble">
                <div v-if="isGroup && !r.mine && r.first" class="zk-msg__sender">{{ r.m.senderName }}</div>
                <ChatMessageAttachments v-if="r.m.attachments?.length" :items="r.m.attachments" :base="base" :mine="r.mine" @open="openAttachment(r.m.attachments, $event)" />
                <span v-if="r.m.undecryptable" class="zk-msg__text zk-msg__locked"><v-icon :icon="mdiLockOutline" size="14" /> Message chiffré illisible sur cet appareil</span>
                <span v-else-if="r.m.body" class="zk-msg__text">{{ r.m.body }}</span>
                <span class="zk-msg__meta">
                  <time :datetime="r.m.createdAt" :title="new Date(r.m.createdAt).toLocaleString('fr-FR')">{{ formatTime(r.m.createdAt) }}</time>
                  <v-icon v-if="r.mine" :icon="mdiCheck" size="13" aria-label="Envoyé" />
                </span>
              </div>
            </div>
          </template>
        </template>

        <!-- Messages en attente / en échec -->
        <div v-for="o in outbox" :key="o.clientMsgId" class="zk-msg is-mine is-first is-last" :class="{ 'is-failed': o.status === 'failed' }">
          <div class="zk-msg__bubble">
            <ChatMessageAttachments v-if="o.attachments.length" :items="o.attachments" :base="base" mine @open="openAttachment(o.attachments, $event)" />
            <span v-if="o.body" class="zk-msg__text">{{ o.body }}</span>
            <span class="zk-msg__meta">
              <template v-if="o.status === 'sending'">
                <v-icon :icon="mdiClockOutline" size="13" aria-label="Envoi en cours" /> Envoi…
              </template>
              <template v-else>
                <v-icon :icon="mdiAlertCircle" size="13" /> Non envoyé
              </template>
            </span>
          </div>
          <div v-if="o.status === 'failed'" class="zk-msg__failed">
            <span v-if="o.error">{{ o.error }}</span>
            <span v-else-if="!online">Partira au retour du réseau</span>
            <button type="button" @click="deliver(o)">Réessayer</button>
            <button type="button" class="is-muted" @click="discard(o)">Supprimer</button>
          </div>
        </div>
      </div>
    </div>

    <v-fade-transition>
      <v-btn
        v-if="!atBottom && state === 'ready'" class="zk-thread__jump" icon color="surface" elevation="3"
        size="small" aria-label="Aller aux derniers messages" @click="scrollToBottom(true)"
      >
        <v-badge v-if="newBelow" :content="newBelow" color="primary" floating><v-icon :icon="mdiArrowDown" /></v-badge>
        <v-icon v-else :icon="mdiArrowDown" />
      </v-btn>
    </v-fade-transition>

    <div v-if="syncError && online" class="zk-thread__sync" role="status">Synchronisation interrompue, nouvel essai automatique…</div>

    <MessageComposer v-if="state === 'ready'" ref="composer" :placeholder="conv ? `Message à ${title}` : undefined" :upload-base="conv?.e2ee ? undefined : base" @send="send" />

    <ChatAttachmentViewer v-model="viewer.open" v-model:index="viewer.index" :items="viewer.items" :base="base" />

    <Transition name="fade">
      <div v-if="dragging" class="zk-drop" aria-hidden="true"><span>Déposez vos fichiers pour les joindre</span></div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.zk-drop {
  position: absolute; inset: 0; z-index: 20; display: grid; place-items: center; pointer-events: none;
  background: rgba(var(--v-theme-primary), 0.12); border: 2px dashed rgb(var(--v-theme-primary)); border-radius: 12px; margin: 8px;
  span { padding: 12px 20px; border-radius: 999px; background: rgb(var(--v-theme-surface)); font-weight: 600; box-shadow: var(--zk-shadow-1); }
}
.fade-enter-active, .fade-leave-active { transition: opacity 120ms; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

.zk-thread {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(80% 40% at 50% 0%, rgba(var(--v-theme-primary), 0.05), transparent 70%),
    rgb(var(--v-theme-background));

  &__head {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 68px;
    padding: 10px 16px 10px 20px;
    border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    background: rgb(var(--v-theme-surface));
    box-shadow: 0 1px 0 rgba(var(--v-border-color), 0.04), var(--zk-shadow-1);
    z-index: 2;
    @media (max-width: 959px) { padding: 8px 12px calc(8px) 8px; padding-top: max(8px, env(safe-area-inset-top)); }
  }
  &__title { min-width: 0; }
  &__name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__sub { font-size: 0.78rem; color: rgba(var(--v-theme-on-surface), 0.55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__e2ee { flex: none; }

  &__scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  &__inner {
    max-width: 860px;
    margin: 0 auto;
    padding: 16px clamp(12px, 3vw, 32px) 24px;
  }
  &__center {
    height: 100%;
    display: grid;
    place-items: center;
  }
  &__start {
    text-align: center;
    padding: 8px 0 4px;
    font-size: 0.75rem;
    color: rgba(var(--v-theme-on-surface), 0.45);
  }
  &__jump {
    position: absolute;
    right: 24px;
    bottom: 88px;
  }
  &__sync {
    text-align: center;
    font-size: 0.75rem;
    padding: 4px;
    color: rgb(var(--v-theme-warning));
    background: rgba(var(--v-theme-warning), 0.1);
  }
}

.zk-day, .zk-unread {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 18px 0 10px;
  font-size: 0.74rem;
  font-weight: 600;
  &::before, &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: rgba(var(--v-border-color), var(--v-border-opacity));
  }
}
.zk-day {
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.5);
  span {
    padding: 3px 10px;
    border-radius: 999px;
    background: rgb(var(--v-theme-surface));
    border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  }
}
.zk-unread {
  color: rgb(var(--v-theme-accent));
  &::before, &::after { background: rgba(var(--v-theme-accent), 0.45); }
}

.zk-msg {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  margin-top: 2px;
  &.is-first { margin-top: 10px; }

  &__avatar { width: 30px; flex: none; }

  &__bubble {
    position: relative;
    max-width: min(76%, 620px);
    padding: 8px 13px 6px;
    border-radius: 20px;
    background: rgb(var(--v-theme-bubble-other));
    color: rgb(var(--v-theme-on-bubble-other));
    box-shadow: var(--zk-shadow-1);
    @media (max-width: 599px) { max-width: 86%; }
  }
  &:not(.is-mine) &__bubble {
    border: 1px solid rgba(var(--v-border-color), 0.06);
  }
  // Coins « collés » pour les messages consécutifs du même auteur.
  &:not(.is-mine):not(.is-first) &__bubble { border-top-left-radius: 6px; }
  &:not(.is-mine):not(.is-last) &__bubble { border-bottom-left-radius: 6px; }
  &:not(.is-mine).is-last &__bubble { border-bottom-left-radius: 6px; }

  &.is-mine {
    flex-direction: column;
    align-items: flex-end;
  }
  &.is-mine &__bubble {
    background: rgb(var(--v-theme-bubble-mine));
    color: rgb(var(--v-theme-on-bubble-mine));
    box-shadow: none;
  }
  &.is-mine:not(.is-first) &__bubble { border-top-right-radius: 6px; }
  &.is-mine:not(.is-last) &__bubble { border-bottom-right-radius: 6px; }
  &.is-mine.is-last &__bubble { border-bottom-right-radius: 6px; }

  &.is-failed &__bubble {
    background: rgba(var(--v-theme-error), 0.12);
    color: rgb(var(--v-theme-on-surface));
    outline: 1px solid rgba(var(--v-theme-error), 0.4);
  }

  &__sender {
    font-size: 0.75rem;
    font-weight: 600;
    color: rgb(var(--v-theme-primary));
    margin-bottom: 1px;
  }
  &__text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 0.94rem;
    line-height: 1.42;
  }
  // Horodatage flottant en fin de bulle, à la manière des messageries mobiles.
  &__meta {
    float: right;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin: 6px 0 -4px 10px;
    font-size: 0.68rem;
    opacity: 0.68;
    font-variant-numeric: tabular-nums;
    user-select: none;
  }
  &__failed {
    display: flex;
    gap: 12px;
    align-items: center;
    margin-top: 4px;
    font-size: 0.75rem;
    color: rgb(var(--v-theme-error));
    button {
      font-weight: 600;
      color: rgb(var(--v-theme-primary));
      &.is-muted { color: rgba(var(--v-theme-on-surface), 0.55); }
      &:hover { text-decoration: underline; }
    }
  }
}

.zk-skel {
  display: flex;
  margin: 12px 0;
  &--mine { justify-content: flex-end; }
}
</style>
