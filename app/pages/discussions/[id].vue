<script setup lang="ts">
import {
  mdiArrowLeft, mdiAccountGroup, mdiClockOutline, mdiAlertCircle, mdiRefresh,
  mdiArrowDown, mdiVideoOutline, mdiLockOpenVariantOutline, mdiLockOutline, mdiChatOutline, mdiMessageAlertOutline,
  mdiReply, mdiChevronDown, mdiClose, mdiPlus, mdiPencilOutline, mdiDeleteOutline, mdiCancel, mdiShare, mdiPin, mdiPinOff, mdiStar, mdiStarOutline, mdiStarOff,
  mdiInformationOutline, mdiContentCopy, mdiTranslate, mdiTranslateOff, mdiWeb, mdiAlertCircleOutline, mdiEmoticonHappyOutline, mdiPhoneOutline, mdiPhoneInTalkOutline,
} from '@mdi/js'
import { useDisplay } from 'vuetify'
import type { Envelope } from '~/utils/e2ee/engine'
import { packMessage, unpackMessage } from '../../../shared/utils/e2ee-files'
import { lastSeenLabel, receiptState, type PeerReceipt } from '../../../shared/utils/receipts'
import type { MeetingSummary } from '~/composables/useMeetings'

interface ReplyPreview { seq: number, id: string, senderId: string, senderName: string, body: string, encrypted: boolean, deleted?: boolean, attachment: 'image' | 'audio' | 'file' | null }
interface ReactionGroup { emoji: string, count: number, mine: boolean, names: string[] }
interface Msg { id: string, seq: number, senderId: string, senderName: string, clientMsgId: string, body: string, createdAt: string, attachments: Att[], ciphertext?: Envelope | null, undecryptable?: boolean, replyTo?: ReplyPreview | null, reactions?: ReactionGroup[], editedAt?: string | null, deletedAt?: string | null, hidden?: boolean, forwarded?: boolean, starred?: boolean }
interface Outgoing { envelope?: Envelope, clientMsgId: string, body: string, attachments: Att[], createdAt: string, status: 'sending' | 'failed', error?: string, replyTo?: ReplyPreview | null }
interface Page { receipts?: PeerReceipt[], presence?: { id: string, online: boolean, lastSeenAt: string | null }[], messages: Msg[], changed?: Msg[], hasMore: boolean, lastSeq: number, lastReadSeq: number, rev: number, pins?: ReplyPreview[] }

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
const wall = ref<{ setScroll: (top: number) => void } | null>(null)
const atBottom = ref(true)
const newBelow = ref(0)

const lastSeq = computed(() => messages.value.at(-1)?.seq ?? 0)
// Révision des modifications déjà reçues (réactions, etc.) : le serveur ne renvoie que ce qui a changé depuis.
let rev = 0
/** Champs qui changent après l'envoi : on les reprend sans toucher au texte déjà déchiffré sur cet appareil. */
function applyChanged(changed: Msg[] = []) {
  for (const c of changed) {
    if (c.hidden) { // supprimé « pour moi » depuis un autre appareil
      messages.value = messages.value.filter(m => m.seq !== c.seq)
      continue
    }
    const i = messages.value.findIndex(m => m.seq === c.seq)
    if (i < 0) continue
    const cur = messages.value[i]!
    if (c.deletedAt) {
      messages.value[i] = { ...cur, body: '', attachments: [], reactions: [], ciphertext: null, undecryptable: false, editedAt: null, deletedAt: c.deletedAt, starred: false }
      continue
    }
    // Le texte d'un message chiffré reste celui déjà déchiffré ici ; un message en clair repend le texte du serveur (modification).
    const body = cur.ciphertext || cur.undecryptable ? cur.body : c.body
    messages.value[i] = { ...cur, body, reactions: c.reactions, editedAt: c.editedAt ?? null, starred: c.starred }
  }
}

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

// ---------------------------------------------------------------- remis / lu / en ligne
const receipts = ref<PeerReceipt[]>([])
const presence = ref<{ id: string, online: boolean, lastSeenAt: string | null }[]>([])
function applyReceipts(page: Page) {
  if (page.receipts) receipts.value = page.receipts
  if (page.presence) presence.value = page.presence
}
const tickOf = (m: Msg) => receiptState(m.seq, receipts.value)

// ---------------------------------------------------------------- chargement
async function loadInitial() {
  state.value = 'loading'
  try {
    const page = await api<Page>(`${base}/messages?limit=50`)
    messages.value = await openMsgs(page.messages)
    pins.value = page.pins ?? []
    applyReceipts(page)
    rev = page.rev
    hasMore.value = page.hasMore
    const firstUnread = page.messages.find(m => m.seq > page.lastReadSeq && m.senderId !== me.value)
    unreadMarker.value = firstUnread?.seq ?? null
    state.value = 'ready'
    await nextTick()
    if (unreadMarker.value) document.getElementById(`m-${unreadMarker.value}`)?.scrollIntoView({ block: 'center' })
    else scrollToBottom(false)
    markRead()
    void openTargetFromQuery()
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
      const page = await api<Page>(`${base}/messages?after=${lastSeq.value}&limit=200&sinceRev=${rev}`)
      const wasAtBottom = atBottom.value
      const added = merge(await openMsgs(page.messages))
      applyChanged(page.changed)
      if (page.pins) pins.value = page.pins
      applyReceipts(page)
      rev = Math.max(rev, page.rev)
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
    const plain = await e2ee.decrypt(convId, { clientMsgId: m.clientMsgId, ciphertext: m.ciphertext })
    if (plain === null) { out.push({ ...m, body: '', undecryptable: true }); continue }
    // Les fichiers joints (clés et métadonnées) voyagent dans le texte chiffré ; on ne garde que ceux que le serveur lie bien à ce message.
    const { text, atts } = unpackMessage(plain)
    const linked = new Set((m.attachments ?? []).map(a => a.id))
    out.push({ ...m, body: text, attachments: atts.filter(a => linked.has(a.id)).map(sealedToAtt), undecryptable: false })
  }
  return out
}

// ---------------------------------------------------------------- envoi (idempotent)
async function deliver(o: Outgoing) {
  o.status = 'sending'
  o.error = undefined
  try {
    // Conversation chiffrée : le texte est chiffré ici, dans le navigateur ; le serveur ne reçoit que l'enveloppe.
    // Les fichiers sont déjà chiffrés ; leur clé part dans l'enveloppe, avec le texte.
    if (conv.value?.e2ee && !o.envelope) o.envelope = await e2ee.encrypt(convId, o.clientMsgId, packMessage(o.body, o.attachments.filter(a => a.e2ee).map(attToSealed)))
    const replyTo = o.replyTo?.seq
    const payload = o.envelope ? { clientMsgId: o.clientMsgId, ciphertext: o.envelope, replyTo, attachmentIds: o.attachments.map(a => a.id) } : { clientMsgId: o.clientMsgId, body: o.body, attachmentIds: o.attachments.map(a => a.id), replyTo }
    const res = await api<{ message: Msg }>(`${base}/messages`, { method: 'POST', body: payload })
    const [shown] = await openMsgs([res.message])
    merge([shown!])
    convs.markReadLocally(convId, res.message.seq)
    if (conv.value) conv.value.last = { body: shown!.body, senderId: res.message.senderId, at: res.message.createdAt, seq: res.message.seq, encrypted: false, attachment: shown!.attachments[0]?.kind ?? null }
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
  if (editing.value) { void submitEdit(p.body); return }
  const o = reactive<Outgoing>({ clientMsgId: uuidv4(), body: p.body, attachments: p.attachments, createdAt: new Date().toISOString(), status: 'sending', replyTo: replyingTo.value ? previewOf(replyingTo.value) : null })
  replyingTo.value = null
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

// ---------------------------------------------------------------- réponse à un message (citation)
const replyingTo = ref<Msg | null>(null)

/** Aperçu court d'un message déjà lu sur cet appareil (donc déchiffré si besoin). */
function previewOf(m: Msg): ReplyPreview {
  return {
    seq: m.seq, id: m.id, senderId: m.senderId, senderName: m.senderName,
    body: m.undecryptable ? '' : m.body.slice(0, 160), encrypted: !!m.ciphertext || m.undecryptable === true,
    attachment: m.attachments?.[0]?.kind ?? null,
  }
}
/** Texte à montrer pour une citation : le contenu lu localement prime (le serveur ne voit pas les chiffrés). */
function quoteView(rp: ReplyPreview) {
  const local = messages.value.find(x => x.seq === rp.seq)
  if (local?.deletedAt || (!local && rp.deleted)) return { who: rp.senderId === me.value ? 'Vous' : rp.senderName, text: 'Message supprimé' }
  const text = local ? (local.undecryptable ? '' : local.body) : rp.body
  const kind = local?.attachments?.[0]?.kind ?? rp.attachment
  const who = rp.senderId === me.value ? 'Vous' : rp.senderName
  const label = text.trim() || (kind ? attachmentLabel(kind) : '')
  return { who, text: label || (rp.encrypted ? 'Message chiffré' : 'Message') }
}
const replyBar = computed(() => (replyingTo.value ? quoteView(previewOf(replyingTo.value)) : null))
function startReply(m: Msg) {
  replyingTo.value = m
  nextTick(() => composer.value?.focus())
}
function cancelReply() { replyingTo.value = null }
/** Échap : abandonne la modification en cours, sinon la réponse en cours. */
function cancelCompose() {
  if (editing.value) cancelEdit()
  else cancelReply()
}

// ---------------------------------------------------------------- transférer
const fwd = reactive<{ open: boolean, text: string }>({ open: false, text: '' })
/** Seul le texte se transfère (pas les pièces jointes) ; un message illisible ou supprimé n'a rien à transférer. */
const canForward = (m: Msg) => !m.deletedAt && !m.undecryptable && !!m.body.trim()
function startForward(m: Msg) {
  fwd.text = m.body
  fwd.open = true
}
/** Transféré dans la conversation ouverte : on rattrape tout de suite au lieu d'attendre le prochain sondage. */
function onForwarded(id: string) {
  if (id === convId) void sync()
  void convs.refresh()
}

// ---------------------------------------------------------------- modifier / supprimer un message
const editing = ref<Msg | null>(null)
let draftBeforeEdit = ''
const actionError = ref<string | null>(null)
const editWindowMs = MESSAGE_EDIT_WINDOW_MIN * 60_000

/** Modifiable : mon message texte, non supprimé, en clair (le serveur ne peut pas réécrire un chiffré), dans le délai. */
function canEdit(m: Msg) {
  return m.senderId === me.value && !m.deletedAt && !conv.value?.e2ee && !m.ciphertext && !m.undecryptable
    && !!m.body && Date.now() - +new Date(m.createdAt) < editWindowMs
}
function startEdit(m: Msg) {
  actionError.value = null
  replyingTo.value = null
  if (!editing.value) draftBeforeEdit = composer.value?.getText() ?? ''
  editing.value = m
  composer.value?.setText(m.body)
}
function cancelEdit() {
  if (!editing.value) return
  editing.value = null
  composer.value?.setText(draftBeforeEdit)
  draftBeforeEdit = ''
}
async function submitEdit(body: string) {
  const m = editing.value
  if (!m) return
  if (body === m.body) { cancelEdit(); return } // rien n'a changé
  actionError.value = null
  try {
    const res = await api<{ message: Msg }>(`${base}/messages/${m.seq}`, { method: 'PATCH', body: { body } })
    const i = messages.value.findIndex(x => x.seq === m.seq)
    if (i >= 0) messages.value[i] = { ...messages.value[i]!, body: res.message.body, editedAt: res.message.editedAt ?? null }
    editing.value = null
    composer.value?.setText(draftBeforeEdit)
    draftBeforeEdit = ''
  } catch (e) {
    actionError.value = errorMessage(e)
    composer.value?.setText(body) // le texte saisi n'est pas perdu
  }
}

const del = reactive<{ open: boolean, msg: Msg | null, busy: boolean }>({ open: false, msg: null, busy: false })
function askDelete(m: Msg) {
  actionError.value = null
  del.msg = m
  del.open = true
}
async function confirmDelete(scope: 'me' | 'all') {
  const m = del.msg
  if (!m || del.busy) return
  del.busy = true
  try {
    const res = await api<{ message?: Msg }>(`${base}/messages/${m.seq}?scope=${scope}`, { method: 'DELETE' })
    if (scope === 'me') messages.value = messages.value.filter(x => x.seq !== m.seq)
    else applyChanged(res.message ? [res.message] : [])
    pins.value = pins.value.filter(p => p.seq !== m.seq)
    if (editing.value?.seq === m.seq) cancelEdit()
    if (replyingTo.value?.seq === m.seq) cancelReply()
    del.open = false
  } catch (e) {
    actionError.value = errorMessage(e)
    del.open = false
  } finally {
    del.busy = false
  }
}

const flashSeq = ref<number | null>(null)
/** Va au message, en remontant l'historique si besoin (un message cité ou épinglé peut être très ancien). */
async function jumpTo(seq: number) {
  for (let i = 0; i < 40 && !document.getElementById(`m-${seq}`) && hasMore.value; i++) await loadOlder()
  await nextTick()
  const el = document.getElementById(`m-${seq}`)
  if (!el) return
  el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  flashSeq.value = seq
  setTimeout(() => { if (flashSeq.value === seq) flashSeq.value = null }, 1600)
}

/** Ouverture depuis les favoris : /discussions/<id>?m=<numéro du message>. */
async function openTargetFromQuery() {
  const seq = Number(route.query.m)
  if (Number.isInteger(seq) && seq > 0) await jumpTo(seq)
}
watch(() => route.query.m, () => { if (state.value === 'ready') void openTargetFromQuery() })

// ---------------------------------------------------------------- favoris (privés)
async function toggleStar(m: Msg) {
  const i = messages.value.findIndex(x => x.seq === m.seq)
  if (i < 0) return
  const was = !!messages.value[i]!.starred
  actionError.value = null
  messages.value[i] = { ...messages.value[i]!, starred: !was } // affichage immédiat
  try {
    await api(`${base}/messages/${m.seq}/star`, { method: was ? 'DELETE' : 'PUT' })
  } catch (e) {
    const j = messages.value.findIndex(x => x.seq === m.seq)
    if (j >= 0) messages.value[j] = { ...messages.value[j]!, starred: was }
    actionError.value = errorMessage(e)
  }
}

// ---------------------------------------------------------------- messages épinglés
const pins = ref<ReplyPreview[]>([])
const pinIdx = ref(0)
const currentPin = computed(() => pins.value[Math.min(pinIdx.value, Math.max(0, pins.value.length - 1))] ?? null)
const pinView = computed(() => (currentPin.value ? quoteView(currentPin.value) : null))
const isPinned = (m: Msg | null) => !!m && pins.value.some(p => p.seq === m.seq)
function openPin() {
  const p = currentPin.value
  if (!p) return
  void jumpTo(p.seq)
  pinIdx.value = (pinIdx.value + 1) % pins.value.length // un nouveau clic passe à l'épingle suivante
}
async function togglePin(m: Msg) {
  actionError.value = null
  try {
    const res = await api<{ pins: ReplyPreview[] }>(`${base}/messages/${m.seq}/pin`, { method: isPinned(m) ? 'DELETE' : 'PUT' })
    pins.value = res.pins
    pinIdx.value = 0
  } catch (e) {
    actionError.value = errorMessage(e)
  }
}

// ---------------------------------------------------------------- réactions
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
const myReaction = (m: Msg | null) => m?.reactions?.find(g => g.mine)?.emoji ?? null
const reactionError = ref<string | null>(null)

/** Copie locale avec ma réaction posée (emoji) ou retirée (null) : affichage immédiat avant la réponse du serveur. */
function withMyReaction(list: ReactionGroup[] = [], emoji: string | null, myName: string): ReactionGroup[] {
  const out = list.map(g => ({ ...g }))
  const cur = out.find(g => g.mine)
  if (cur) {
    cur.count--; cur.mine = false; cur.names = cur.names.filter(n => n !== myName)
  }
  if (emoji) {
    let g = out.find(x => x.emoji === emoji)
    if (!g) { g = { emoji, count: 0, mine: false, names: [] }; out.push(g) }
    g.count++; g.mine = true; g.names = [...g.names, myName]
  }
  return out.filter(g => g.count > 0)
}

async function react(m: Msg, emoji: string) {
  const i = messages.value.findIndex(x => x.seq === m.seq)
  if (i < 0) return
  const before = messages.value[i]!.reactions ?? []
  const remove = myReaction(messages.value[i]!) === emoji // taper deux fois la même réaction la retire
  reactionError.value = null
  messages.value[i] = { ...messages.value[i]!, reactions: withMyReaction(before, remove ? null : emoji, session.user.value?.displayName ?? '') }
  try {
    const res = await api<{ reactions: ReactionGroup[] }>(`${base}/messages/${m.seq}/reaction`, remove ? { method: 'DELETE' } : { method: 'PUT', body: { emoji } })
    const j = messages.value.findIndex(x => x.seq === m.seq)
    if (j >= 0) messages.value[j] = { ...messages.value[j]!, reactions: res.reactions }
  } catch (e) {
    const j = messages.value.findIndex(x => x.seq === m.seq)
    if (j >= 0) messages.value[j] = { ...messages.value[j]!, reactions: before }
    reactionError.value = errorMessage(e)
  }
}
const reactionTitle = (g: ReactionGroup) => `${g.names.join(', ')}${g.count > g.names.length ? ` et ${g.count - g.names.length} autre(s)` : ''} : ${g.emoji}`

// ---------------------------------------------------------------- menu d'un message (une seule instance partagée)
const menu = reactive<{ open: boolean, msg: Msg | null, target: HTMLElement | [number, number] | undefined, more: boolean }>({ open: false, msg: null, target: undefined, more: false })
function pickReaction(emoji: string) {
  const m = menu.msg
  menu.open = false
  if (m) react(m, emoji)
}
function openMenu(e: MouseEvent | KeyboardEvent, m: Msg, fromButton = false) {
  menu.msg = m
  menu.more = false
  menu.target = fromButton ? (e.currentTarget as HTMLElement) : (e instanceof MouseEvent ? [e.clientX, e.clientY] : undefined)
  menu.open = true
}
const menuItems = computed(() => {
  const m = menu.msg
  if (!m) return []
  // Même ordre que les messageries usuelles : consulter, répondre, copier, réagir, transférer, modifier — puis, à part, supprimer.
  const items: { key: string, label: string, icon: string, run: () => void, keepOpen?: boolean, danger?: boolean, separated?: boolean }[] = []
  if (!m.deletedAt) items.push({ key: 'info', label: 'Infos du message', icon: mdiInformationOutline, run: () => { info.msg = m; info.open = true } })
  if (!m.deletedAt) items.push({ key: 'reply', label: 'Répondre', icon: mdiReply, run: () => startReply(m) })
  if (canCopy(m)) items.push({ key: 'copy', label: 'Copier', icon: mdiContentCopy, run: () => copyMessage(m) })
  if (tr.supported && canCopy(m)) {
    if (shownTranslation(m)) items.push({ key: 'untranslate', label: 'Voir l\'original', icon: mdiTranslateOff, run: () => { delete translations[m.seq] } })
    else items.push({ key: 'translate', label: `Traduire en ${langName(tr.target.value)}`, icon: mdiTranslate, run: () => void translateMsg(m) })
    items.push({ key: 'translate-other', label: 'Traduire dans une autre langue…', icon: mdiWeb, run: () => { trDialog.msg = m; trDialog.mode = 'target'; trDialog.open = true } })
  }
  if (!m.deletedAt) items.push({ key: 'react', label: 'Réagir', icon: mdiEmoticonHappyOutline, keepOpen: true, run: () => { menu.more = !menu.more } })
  if (!m.deletedAt) items.push({ key: 'pin', label: isPinned(m) ? 'Détacher' : 'Épingler', icon: isPinned(m) ? mdiPinOff : mdiPin, run: () => void togglePin(m) })
  if (!m.deletedAt) items.push({ key: 'star', label: m.starred ? 'Retirer des favoris' : 'Mettre en favori', icon: m.starred ? mdiStarOff : mdiStarOutline, run: () => void toggleStar(m) })
  if (canForward(m)) items.push({ key: 'forward', label: 'Transférer', icon: mdiShare, run: () => startForward(m) })
  if (canEdit(m)) items.push({ key: 'edit', label: 'Modifier', icon: mdiPencilOutline, run: () => startEdit(m) })
  items.push({ key: 'delete', label: 'Supprimer', icon: mdiDeleteOutline, danger: true, separated: true, run: () => askDelete(m) })
  return items
})

// ---------------------------------------------------------------- traduction (sur l'appareil, rien n'est envoyé au serveur)
const tr = useTranslation()
interface Translation { state: 'loading' | 'done' | 'error', source: string, text?: string, from?: string, error?: string, retry?: 'Réessayer' | 'Continuer' | 'Choisir la langue' }
const translations = reactive<Record<number, Translation>>({})
/** mode « source » : l'utilisateur indique la langue du message quand le navigateur ne la reconnaît pas. */
const trDialog = reactive<{ open: boolean, msg: Msg | null, mode: 'target' | 'source' }>({ open: false, msg: null, mode: 'target' })
/** La traduction n'est montrée que si le message n'a pas été modifié depuis. */
const shownTranslation = (m: Msg) => { const t = translations[m.seq]; return t && t.source === m.body ? t : null }
async function translateMsg(m: Msg, to = tr.target.value, from?: string) {
  translations[m.seq] = { state: 'loading', source: m.body }
  try {
    const r = await tr.translate(m.body, to, from)
    translations[m.seq] = { state: 'done', source: m.body, text: r.text, from: r.from }
  } catch (e) {
    translations[m.seq] = { state: 'error', source: m.body, error: (e as Error).message, retry: (e as { code?: string }).code === 'failed' ? 'Réessayer' : (e as { code?: string }).code === 'gesture' ? 'Continuer' : (e as { code?: string }).code === 'detect' ? 'Choisir la langue' : undefined }
  }
}
function pickTranslationLang(code: string) {
  const m = trDialog.msg
  trDialog.open = false
  if (trDialog.mode === 'source') { if (m) void translateMsg(m, tr.target.value, code); return }
  tr.setTarget(code)
  if (m) void translateMsg(m, code)
}

const canCopy = (m: Msg) => !m.deletedAt && !m.undecryptable && !!m.body.trim()
const copied = ref(false)
async function copyMessage(m: Msg) {
  try {
    await navigator.clipboard.writeText(m.body)
    copied.value = true
  } catch {
    actionError.value = 'Copie impossible : le navigateur a refusé l\'accès au presse-papiers.'
  }
}
const info = reactive<{ open: boolean, msg: Msg | null }>({ open: false, msg: null })
const infoPeers = computed(() => {
  const m = info.msg
  if (!m) return []
  return receipts.value.map(p => ({ id: p.id, name: p.name, state: receiptState(m.seq, [p]), readHidden: p.readSeq === null }))
})
const fullDate = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

// ---------------------------------------------------------------- aperçu des pièces jointes
const viewer = reactive<{ open: boolean, items: Att[], index: number }>({ open: false, items: [], index: 0 })
function openAttachment(group: Att[], a: Att) {
  const items = a.kind === 'image' ? group.filter(x => x.kind === 'image') : [a]
  viewer.items = items
  viewer.index = Math.max(0, items.findIndex(x => x.id === a.id))
  viewer.open = true
}

// Glisser-déposer de fichiers sur la conversation.
const composer = ref<{ addFiles: (f: Iterable<File>) => void, focus: () => void, getText: () => string, setText: (t: string) => void } | null>(null)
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
  wall.value?.setScroll(el.scrollTop)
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
const onlineCount = computed(() => presence.value.filter(p => p.online).length)
/** Présence de l'interlocuteur (discussion directe) : « en ligne », sinon « vu aujourd'hui à 14:32 » s'il l'autorise. */
const peerStatus = computed(() => {
  const peer = conv.value ? convs.peerOf(conv.value) : null
  if (!peer) return null
  const p = presence.value.find(x => x.id === peer.id)
  const online = p ? p.online : !!peer.online
  if (online) return { online: true, text: 'en ligne' }
  const seen = lastSeenLabel(p ? p.lastSeenAt : peer.lastSeenAt)
  return seen ? { online: false, text: seen } : null
})
const subtitle = computed(() => {
  if (!conv.value) return ''
  if (conv.value.kind === 'group') {
    const names = conv.value.members.map(m => (m.id === me.value ? 'vous' : m.displayName.split(/\s+/)[0])).join(', ')
    return onlineCount.value ? `${onlineCount.value} en ligne · ${names}` : names
  }
  return peerStatus.value?.text ?? 'Message privé'
})

// Appel instantané en cours dans cette discussion (la liste renvoie aussi les réunions des autres discussions).
const liveCall = ref<MeetingSummary | null>(null)
const myName = computed(() => session.user.value?.displayName)
async function loadLiveCall() {
  const all = await meetings.active()
  liveCall.value = all.find(c => c.conversationId === convId) ?? null
}

onMounted(loadInitial)
usePolling(sync, 2500)
usePolling(loadLiveCall, 6000)
onBeforeUnmount(() => { clearTimeout(readTimer); releaseBlobUrls() })
</script>

<template>
  <div class="zk-thread" @dragenter.prevent="onDragEnter" @dragover.prevent @dragleave="onDragLeave" @drop.prevent="onDrop" @keydown.esc="cancelCompose">
    <ChatWallpaper ref="wall" :conv-id="convId" />
    <!-- En-tête -->
    <header class="zk-thread__head">
      <v-btn v-if="mobile" :icon="mdiArrowLeft" variant="text" :active="false" to="/discussions" aria-label="Retour aux discussions" class="ml-n2" />
      <template v-if="conv">
        <span v-if="conv.kind === 'direct'" class="zk-pres">
          <UserAvatar :id="convs.peerOf(conv)?.id" :name="title" :size="40" />
          <i v-if="peerStatus?.online" class="zk-pres__dot" aria-hidden="true" />
        </span>
        <v-avatar v-else size="40" color="secondary" variant="tonal"><v-icon :icon="mdiAccountGroup" /></v-avatar>
        <div class="zk-thread__title">
          <div class="zk-thread__name">{{ title }}</div>
          <div class="zk-thread__sub" :class="{ 'is-online': peerStatus?.online }" aria-live="polite">{{ subtitle }}</div>
        </div>
      </template>
      <v-skeleton-loader v-else-if="state === 'loading'" type="list-item-avatar" class="flex-1-1 bg-transparent" />
      <!-- Conversation introuvable ou en erreur : un titre neutre, pas de squelette qui tourne dans le vide. -->
      <div v-else class="zk-thread__title"><div class="zk-thread__name">Discussion</div></div>
      <v-spacer />
      <!-- Sans conversation chargée on ne montre ni appel ni étiquette de sécurité : on ne sait encore rien de son état réel. -->
      <template v-if="conv">
      <v-tooltip text="Appel vocal" location="bottom">
        <template #activator="{ props }">
          <v-btn v-bind="props" :icon="mdiPhoneOutline" variant="tonal" color="primary" size="small" :loading="meetings.starting.value" aria-label="Démarrer un appel vocal" @click="meetings.start({ conversationId: convId, audioOnly: true })" />
        </template>
      </v-tooltip>
      <v-tooltip text="Appel vidéo" location="bottom">
        <template #activator="{ props }">
          <v-btn v-bind="props" :icon="mdiVideoOutline" variant="tonal" color="primary" size="small" :loading="meetings.starting.value" aria-label="Démarrer un appel vidéo" @click="meetings.start({ conversationId: convId })" />
        </template>
      </v-tooltip>
      <!-- Transparence : l'étiquette dit exactement ce qui protège cette conversation. Sur mobile, une icône seule laisse sa place au nom. -->
      <v-tooltip max-width="340" location="bottom end" @update:model-value="v => v && loadFingerprints()">
        <template #activator="{ props }">
          <template v-if="mobile">
            <v-btn v-if="conv.e2ee" v-bind="props" :icon="mdiLockOutline" size="small" variant="tonal" color="success" aria-label="Conversation chiffrée de bout en bout : détails" class="zk-thread__e2ee" />
            <v-btn v-else v-bind="props" :icon="mdiLockOpenVariantOutline" size="small" variant="tonal" aria-label="Conversation non chiffrée de bout en bout : détails" class="zk-thread__e2ee" />
          </template>
          <template v-else>
            <v-chip v-if="conv.e2ee" v-bind="props" size="small" variant="tonal" color="success" :prepend-icon="mdiLockOutline" class="zk-thread__e2ee">Chiffré de bout en bout</v-chip>
            <v-chip v-else v-bind="props" size="small" variant="tonal" :prepend-icon="mdiLockOpenVariantOutline" class="zk-thread__e2ee">Non chiffré de bout en bout</v-chip>
          </template>
        </template>
        <template v-if="conv?.e2ee">
          Seuls vous et votre interlocuteur pouvez lire ces messages : le serveur ne voit que du chiffré.
          (Les réactions par emoji et le lien d'une réponse vers le message cité ne sont pas chiffrés.)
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
      </template>
    </header>

    <!-- Appel en cours dans cette discussion : sans cela, l'autre personne ne saurait pas qu'on l'appelle. -->
    <div v-if="liveCall" class="zk-callbar" role="status">
      <v-icon :icon="mdiPhoneInTalkOutline" size="20" class="zk-callbar__icon" />
      <span class="zk-callbar__text"><b>{{ liveCall.creatorName === myName ? 'Vous avez lancé un appel' : `${liveCall.creatorName} a lancé un appel` }}</b> · en cours</span>
      <v-btn color="success" size="small" variant="flat" :prepend-icon="mdiPhoneOutline" :loading="meetings.starting.value" @click="meetings.start({ conversationId: convId, audioOnly: true })">Rejoindre</v-btn>
    </div>

    <!-- Messages épinglés -->
    <button v-if="pinView" type="button" class="zk-pinbar" :aria-label="`Message épinglé de ${pinView.who} : ${pinView.text}. Aller au message`" @click="openPin">
      <v-icon :icon="mdiPin" size="18" class="zk-pinbar__icon" />
      <span class="zk-pinbar__body">
        <span class="zk-pinbar__who">{{ pins.length > 1 ? `Message épinglé ${Math.min(pinIdx, pins.length - 1) + 1}/${pins.length}` : 'Message épinglé' }} · {{ pinView.who }}</span>
        <span class="zk-pinbar__text">{{ pinView.text }}</span>
      </span>
    </button>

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
            <div :id="`m-${r.m.seq}`" class="zk-msg" :class="{ 'is-mine': r.mine, 'is-first': r.first, 'is-last': r.last, 'is-flash': flashSeq === r.m.seq }" @contextmenu.prevent="openMenu($event, r.m)">
              <div v-if="isGroup && !r.mine" class="zk-msg__avatar">
                <UserAvatar v-if="r.last" :id="r.m.senderId" :name="r.m.senderName" :size="30" />
              </div>
              <div class="zk-msg__bubble">
                <button type="button" class="zk-msg__more" aria-label="Actions du message" aria-haspopup="menu" @click.stop="openMenu($event, r.m, true)">
                  <v-icon :icon="mdiChevronDown" size="18" />
                </button>
                <div v-if="isGroup && !r.mine && r.first" class="zk-msg__sender">{{ r.m.senderName }}</div>
                <div v-if="r.m.forwarded && !r.m.deletedAt" class="zk-msg__fwd"><v-icon :icon="mdiShare" size="13" /> Transféré</div>
                <button v-if="r.m.replyTo && !r.m.deletedAt" type="button" class="zk-quote" :aria-label="`Aller au message cité de ${quoteView(r.m.replyTo).who}`" @click="jumpTo(r.m.replyTo.seq)">
                  <span class="zk-quote__who">{{ quoteView(r.m.replyTo).who }}</span>
                  <span class="zk-quote__text">{{ quoteView(r.m.replyTo).text }}</span>
                </button>
                <ChatMessageAttachments v-if="r.m.attachments?.length && !r.m.deletedAt" :items="r.m.attachments" :base="base" :mine="r.mine" @open="openAttachment(r.m.attachments, $event)" />
                <span v-if="r.m.deletedAt" class="zk-msg__text zk-msg__gone"><v-icon :icon="mdiCancel" size="14" /> {{ r.mine ? 'Vous avez supprimé ce message' : 'Ce message a été supprimé' }}</span>
                <span v-else-if="r.m.undecryptable" class="zk-msg__text zk-msg__locked"><v-icon :icon="mdiLockOutline" size="14" /> Message chiffré illisible sur cet appareil</span>
                <span v-else-if="r.m.body" class="zk-msg__text">{{ r.m.body }}</span>
                <div v-if="!r.m.deletedAt && shownTranslation(r.m)" class="zk-msg__tr" aria-live="polite">
                  <span v-if="shownTranslation(r.m)!.state === 'loading'" class="zk-msg__tr-row">
                    <v-progress-circular indeterminate size="12" width="2" />
                    {{ tr.download.value !== null ? `Téléchargement de la langue… ${Math.round(tr.download.value * 100)} %` : 'Traduction…' }}
                  </span>
                  <span v-else-if="shownTranslation(r.m)!.state === 'error'" class="zk-msg__tr-row">
                    <v-icon :icon="mdiAlertCircleOutline" size="13" /> {{ shownTranslation(r.m)!.error }}
                    <button v-if="shownTranslation(r.m)!.retry === 'Choisir la langue'" type="button" @click="trDialog.msg = r.m; trDialog.mode = 'source'; trDialog.open = true">Choisir la langue</button>
                    <button v-else-if="shownTranslation(r.m)!.retry" type="button" @click="translateMsg(r.m)">{{ shownTranslation(r.m)!.retry }}</button>
                    <button v-else type="button" @click="delete translations[r.m.seq]">Fermer</button>
                  </span>
                  <template v-else>
                    <span class="zk-msg__tr-text">{{ shownTranslation(r.m)!.text }}</span>
                    <span class="zk-msg__tr-meta"><v-icon :icon="mdiTranslate" size="12" /> Langue d'origine : {{ langName(shownTranslation(r.m)!.from!) }} · <button type="button" @click="delete translations[r.m.seq]">Voir l'original</button></span>
                  </template>
                </div>
                <span class="zk-msg__meta">
                  <v-icon v-if="r.m.starred && !r.m.deletedAt" :icon="mdiStar" size="12" class="zk-msg__star" aria-label="Favori" />
                  <v-icon v-if="isPinned(r.m)" :icon="mdiPin" size="12" class="zk-msg__pin" aria-label="Épinglé" />
                  <span v-if="r.m.editedAt && !r.m.deletedAt" class="zk-msg__edited" title="Ce message a été modifié">modifié</span>
                  <time :datetime="r.m.createdAt" :title="new Date(r.m.createdAt).toLocaleString('fr-FR')">{{ formatTime(r.m.createdAt) }}</time>
                  <ReceiptTicks v-if="r.mine && !r.m.deletedAt" :state="tickOf(r.m)" />
                </span>
                <div v-if="r.m.reactions?.length && !r.m.deletedAt" class="zk-reacts" role="group" aria-label="Réactions">
                  <button
                    v-for="g in r.m.reactions" :key="g.emoji" type="button" class="zk-react" :class="{ 'is-mine': g.mine }"
                    :title="reactionTitle(g)" :aria-label="`${g.emoji} ${g.count}${g.mine ? ', votre réaction' : ''}`" :aria-pressed="g.mine" @click="react(r.m, g.emoji)"
                  >{{ g.emoji }}<span v-if="g.count > 1" class="zk-react__n">{{ g.count }}</span></button>
                </div>
              </div>
            </div>
          </template>
        </template>

        <!-- Messages en attente / en échec -->
        <div v-for="o in outbox" :key="o.clientMsgId" class="zk-msg is-mine is-first is-last" :class="{ 'is-failed': o.status === 'failed' }">
          <div class="zk-msg__bubble">
            <div v-if="o.replyTo" class="zk-quote is-static">
              <span class="zk-quote__who">{{ quoteView(o.replyTo).who }}</span>
              <span class="zk-quote__text">{{ quoteView(o.replyTo).text }}</span>
            </div>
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

    <div v-if="reactionError || actionError" class="zk-thread__sync" role="alert">{{ actionError ?? reactionError }}</div>
    <div v-if="syncError && online" class="zk-thread__sync" role="status">Synchronisation interrompue, nouvel essai automatique…</div>

    <v-menu v-model="menu.open" :target="menu.target" location="bottom end" :close-on-content-click="false" content-class="zk-menu-pop" @update:model-value="v => { if (!v) menu.more = false }">
      <div class="zk-menu">
        <div v-if="menu.msg && !menu.msg.deletedAt" class="zk-menu__emojis" role="group" aria-label="Réagir au message">
          <button
            v-for="e in QUICK_REACTIONS" :key="e" type="button" class="zk-menu__emoji" :class="{ 'is-on': myReaction(menu.msg) === e }"
            :aria-label="`Réagir avec ${e}`" :aria-pressed="myReaction(menu.msg) === e" @click="pickReaction(e)"
          >{{ e }}</button>
          <button type="button" class="zk-menu__emoji zk-menu__emoji--more" aria-label="Plus d'emojis" :aria-expanded="menu.more" @click="menu.more = !menu.more">
            <v-icon :icon="mdiPlus" size="20" />
          </button>
        </div>
        <ChatEmojiPicker v-if="menu.more && menu.msg && !menu.msg.deletedAt" class="zk-menu__picker" @pick="pickReaction" />
        <div class="zk-menu__list" role="menu">
          <template v-for="it in menuItems" :key="it.key">
            <div v-if="it.separated" class="zk-menu__sep" role="separator" />
            <button type="button" role="menuitem" class="zk-menu__item" :class="{ 'is-danger': it.danger }" @click="it.keepOpen ? it.run() : (menu.open = false, it.run())">
              <v-icon :icon="it.icon" size="20" />
              <span>{{ it.label }}</span>
            </button>
          </template>
        </div>
      </div>
    </v-menu>

    <v-snackbar v-model="copied" :timeout="1800" location="bottom" rounded="lg">Message copié</v-snackbar>

    <v-dialog v-model="trDialog.open" max-width="380">
      <v-card rounded="lg">
        <v-card-title class="d-flex align-center px-6 pt-5 pb-2">
          {{ trDialog.mode === 'source' ? 'Langue de ce message' : 'Traduire dans…' }}
          <v-spacer />
          <v-btn :icon="mdiClose" variant="text" size="small" aria-label="Fermer" @click="trDialog.open = false" />
        </v-card-title>
        <v-card-text class="px-3 pb-2">
          <v-list density="compact" class="zk-trlangs">
            <v-list-item v-for="c in TRANSLATION_LANGS" :key="c" :title="langName(c)" :active="trDialog.mode === 'target' && c === tr.target.value" @click="pickTranslationLang(c)" />
          </v-list>
        </v-card-text>
        <p class="zk-muted text-caption px-6 pb-5 mb-0">La traduction se fait sur votre appareil : le texte n'est envoyé à aucun serveur. La première fois, le navigateur télécharge la langue.</p>
      </v-card>
    </v-dialog>

    <v-dialog v-model="info.open" max-width="420">
      <v-card v-if="info.msg" rounded="lg" class="zk-info">
        <v-card-title class="d-flex align-center px-6 pt-5 pb-2">
          Infos du message
          <v-spacer />
          <v-btn :icon="mdiClose" variant="text" size="small" aria-label="Fermer" @click="info.open = false" />
        </v-card-title>
        <v-card-text class="px-6 pb-6">
          <dl class="zk-info__list">
            <div><dt>Envoyé par</dt><dd>{{ info.msg.senderId === me ? 'Vous' : info.msg.senderName }}</dd></div>
            <div><dt>Envoyé le</dt><dd>{{ fullDate(info.msg.createdAt) }}</dd></div>
            <div v-if="info.msg.editedAt"><dt>Modifié le</dt><dd>{{ fullDate(info.msg.editedAt) }}</dd></div>
            <div v-if="info.msg.forwarded"><dt>Origine</dt><dd>Message transféré</dd></div>
          </dl>
          <template v-if="info.msg.senderId === me">
            <div class="zk-info__title">Accusés de réception</div>
            <ul class="zk-info__reacts" data-test="receipt-list">
              <li v-for="p in infoPeers" :key="p.id">
                <ReceiptTicks :state="p.state" :size="18" />
                <span class="flex-1-1">{{ p.name }}</span>
                <span class="zk-muted text-body-2">{{ { sent: 'Pas encore reçu', delivered: 'Reçu', read: 'Lu' }[p.state] }}</span>
              </li>
            </ul>
            <p v-if="!infoPeers.length" class="zk-muted text-body-2 mb-0">Aucun autre participant.</p>
            <p v-else-if="infoPeers.some(p => p.readHidden)" class="zk-muted text-caption mt-2 mb-0">La lecture n'est affichée que si vous et la personne partagez vos confirmations de lecture.</p>
          </template>
          <template v-if="info.msg.reactions?.length">
            <div class="zk-info__title">Réactions</div>
            <ul class="zk-info__reacts">
              <li v-for="g in info.msg.reactions" :key="g.emoji"><span class="zk-info__emoji">{{ g.emoji }}</span><span>{{ g.names.join(', ') }}<template v-if="g.count > g.names.length"> et {{ g.count - g.names.length }} autre(s)</template></span></li>
            </ul>
          </template>
        </v-card-text>
      </v-card>
    </v-dialog>

    <div v-if="replyBar" class="zk-replybar">
      <v-icon :icon="mdiReply" size="18" class="zk-replybar__icon" />
      <div class="zk-replybar__body">
        <span class="zk-replybar__who">Réponse à {{ replyBar.who }}</span>
        <span class="zk-replybar__text">{{ replyBar.text }}</span>
      </div>
      <v-btn :icon="mdiClose" variant="text" size="small" aria-label="Annuler la réponse" @click="cancelReply" />
    </div>

    <div v-if="editing" class="zk-replybar">
      <v-icon :icon="mdiPencilOutline" size="18" class="zk-replybar__icon" />
      <div class="zk-replybar__body">
        <span class="zk-replybar__who">Modifier le message</span>
        <span class="zk-replybar__text">{{ editing.body }}</span>
      </div>
      <v-btn :icon="mdiClose" variant="text" size="small" aria-label="Annuler la modification" @click="cancelEdit" />
    </div>

    <MessageComposer v-if="state === 'ready'" ref="composer" :placeholder="conv ? `Message à ${title}` : undefined" :upload-base="editing ? undefined : base" :encrypt="!!conv?.e2ee" @send="send" />

    <ChatForwardDialog v-model="fwd.open" :text="fwd.text" :from-e2ee="conv?.e2ee" :from-conv-id="convId" @sent="onForwarded" />

    <v-dialog v-model="del.open" max-width="400">
      <v-card v-if="del.msg" title="Supprimer le message ?" rounded="lg">
        <v-card-text class="pt-0">
          <template v-if="del.msg.senderId === me">« Pour tous » efface définitivement le contenu, les pièces jointes et les réactions chez tout le monde. « Pour moi » ne le retire que de votre affichage.</template>
          <template v-else>Le message disparaîtra de votre affichage ; les autres participants le verront toujours.</template>
        </v-card-text>
        <v-card-actions class="flex-wrap justify-end ga-1 pa-4 pt-0">
          <v-btn variant="text" :disabled="del.busy" @click="del.open = false">Annuler</v-btn>
          <v-btn variant="tonal" :loading="del.busy" @click="confirmDelete('me')">Pour moi</v-btn>
          <v-btn v-if="del.msg.senderId === me && !del.msg.deletedAt" color="error" variant="flat" :loading="del.busy" @click="confirmDelete('all')">Pour tous</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ChatAttachmentViewer v-model="viewer.open" v-model:index="viewer.index" :items="viewer.items" :base="base" />

    <Transition name="fade">
      <div v-if="dragging" class="zk-drop" aria-hidden="true"><span>Déposez vos fichiers pour les joindre</span></div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.zk-drop {
  position: absolute; inset: 0; z-index: 20; display: grid; place-items: center; pointer-events: none;
  background: rgba(var(--v-theme-primary), 0.12); border: 2px dashed rgb(var(--v-theme-primary)); border-radius: var(--zk-radius); margin: 8px;
  span { padding: 12px 20px; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface)); font-weight: 600; box-shadow: var(--zk-shadow-1); }
}
.fade-enter-active, .fade-leave-active { transition: opacity 120ms; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

.zk-thread {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  isolation: isolate; // le fond (ChatWallpaper) se place derrière le contenu, devant cette couleur
  background: rgb(var(--v-theme-background));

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
    color: rgba(var(--v-theme-on-surface), 0.6);
    span {
      padding: 3px 10px;
      border-radius: var(--zk-radius);
      background: rgba(var(--v-theme-surface), 0.92);
      border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    }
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
    border-radius: var(--zk-radius);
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
    border-radius: var(--zk-radius);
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

  &__more {
    position: absolute; top: 2px; right: 4px; z-index: 1; width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--zk-radius);
    background: inherit; opacity: 0; transition: opacity 120ms; color: inherit;
    &:focus-visible { opacity: 1; outline: 2px solid rgb(var(--v-theme-primary)); }
  }
  &:hover &__more, &__bubble:focus-within &__more { opacity: 0.8; }
  // Sur écran tactile la flèche d'actions est toujours visible : on lui réserve sa place pour qu'elle ne recouvre ni le texte ni l'heure.
  @media (hover: none) { &__more { opacity: 0.6; } &__bubble { padding-right: 30px; } }
  &.is-flash &__bubble { animation: zk-flash 1.6s ease-out; }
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

@keyframes zk-flash { 0%, 40% { outline: 3px solid rgba(var(--v-theme-primary), 0.7); outline-offset: 2px; } 100% { outline: 3px solid transparent; outline-offset: 2px; } }
.zk-quote {
  display: flex; flex-direction: column; gap: 1px; width: 100%; text-align: left; margin: 0 0 6px; padding: 5px 10px;
  border-left: 3px solid rgb(var(--v-theme-primary)); border-radius: 8px; background: rgba(0, 0, 0, 0.07); color: inherit; cursor: pointer;
  &.is-static { cursor: default; }
  &__who { font-size: 0.74rem; font-weight: 700; color: rgb(var(--v-theme-primary)); }
  // Dans une bulle « mes messages » (fond de la couleur principale) : tout en clair pour rester lisible.
  .zk-msg.is-mine & { background: rgba(255, 255, 255, 0.16); border-left-color: rgba(255, 255, 255, 0.8); }
  .zk-msg.is-mine &__who { color: inherit; }
  &__text { font-size: 0.82rem; opacity: 0.85; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
}
.zk-menu {
  display: flex; flex-direction: column; gap: 8px; align-items: flex-end; min-width: 260px; max-width: calc(100vw - 24px);
  // Barre d'emojis : une pastille flottante à part, au-dessus de la liste d'actions.
  &__emojis {
    display: flex; gap: 2px; padding: 6px 8px; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface));
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18), 0 0 0 1px rgba(var(--v-border-color), 0.12);
  }
  &__emoji {
    width: 40px; height: 40px; display: grid; place-items: center; border-radius: var(--zk-radius); font-size: 1.45rem; line-height: 1;
    transition: transform 120ms var(--zk-ease), background-color 120ms;
    &:hover { transform: scale(1.18); background: rgba(var(--v-theme-on-surface), 0.08); }
    &.is-on { background: rgba(var(--v-theme-primary), 0.18); }
    &--more { font-size: 1rem; background: rgba(var(--v-theme-on-surface), 0.07); margin-left: 2px; color: rgba(var(--v-theme-on-surface), 0.7); }
  }
  &__picker { align-self: stretch; border-radius: var(--zk-radius); overflow: hidden; background: rgb(var(--v-theme-surface)); box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18); }
  &__list {
    align-self: stretch; padding: 6px; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface));
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2), 0 0 0 1px rgba(var(--v-border-color), 0.12);
  }
  &__item {
    display: flex; align-items: center; gap: 16px; width: 100%; padding: 10px 14px; border-radius: var(--zk-radius); text-align: left; font-size: 0.95rem;
    color: rgb(var(--v-theme-on-surface)); transition: background-color 100ms;
    .v-icon { color: rgba(var(--v-theme-on-surface), 0.62); }
    &:hover, &:focus-visible { background: rgba(var(--v-theme-on-surface), 0.07); }
    &.is-danger, &.is-danger .v-icon { color: rgb(var(--v-theme-error)); }
  }
  &__sep { height: 1px; margin: 6px 8px; background: rgba(var(--v-border-color), var(--v-border-opacity)); }
}
.zk-thread__sub.is-online { color: rgb(var(--v-theme-primary)); font-weight: 600; }
.zk-info {
  --zk-tick-read: #1d9bf0; // bleu plus soutenu sur fond clair (dans la bulle verte : bleu clair par défaut)
  &__list { display: grid; gap: 14px; margin: 0; > div { display: grid; gap: 2px; } dt { font-size: 0.78rem; color: rgba(var(--v-theme-on-surface), 0.6); } dd { margin: 0; font-weight: 500; } }
  &__title { margin: 20px 0 8px; font-size: 0.78rem; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: rgba(var(--v-theme-on-surface), 0.6); }
  &__reacts { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; li { display: flex; align-items: center; gap: 12px; } }
  &__emoji { font-size: 1.4rem; line-height: 1; }
}
.zk-reacts { display: flex; flex-wrap: wrap; gap: 4px; clear: both; padding-top: 6px; }
.zk-react {
  display: inline-flex; align-items: center; gap: 3px; padding: 1px 8px; border-radius: var(--zk-radius); font-size: 0.86rem; line-height: 1.5;
  background: rgba(0, 0, 0, 0.1); border: 1px solid transparent; color: inherit;
  &.is-mine { border-color: rgba(var(--v-theme-primary), 0.7); background: rgba(var(--v-theme-primary), 0.14); }
  .zk-msg.is-mine & { background: rgba(255, 255, 255, 0.18); &.is-mine { border-color: rgba(255, 255, 255, 0.85); } }
  &__n { font-size: 0.74rem; font-weight: 600; }
}
.zk-msg__star { opacity: 0.85; margin-right: 4px; }
.zk-msg__pin { opacity: 0.7; margin-right: 4px; transform: rotate(35deg); }
.zk-callbar {
  display: flex; align-items: center; gap: 10px; padding: 8px 16px; z-index: 1;
  background: rgba(var(--v-theme-success), 0.1); border-bottom: 1px solid rgba(var(--v-theme-success), 0.3);
  &__icon { color: rgb(var(--v-theme-success)); flex: none; }
  &__text { flex: 1; min-width: 0; font-size: 0.86rem; }
}
.zk-pinbar {
  display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 8px 16px; cursor: pointer; z-index: 1;
  background: rgb(var(--v-theme-surface)); border: 0; border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); color: inherit;
  &:hover { background: rgba(var(--v-theme-primary), 0.06); }
  &__icon { color: rgb(var(--v-theme-primary)); flex: none; }
  &__body { flex: 1; min-width: 0; display: flex; flex-direction: column; padding-left: 10px; border-left: 3px solid rgb(var(--v-theme-primary)); }
  &__who { font-size: 0.76rem; font-weight: 700; color: rgb(var(--v-theme-primary)); }
  &__text { font-size: 0.84rem; opacity: 0.8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
}
.zk-msg__fwd { display: flex; align-items: center; gap: 4px; font-size: 0.74rem; font-style: italic; opacity: 0.7; margin-bottom: 2px; }
.zk-msg__tr { margin-top: 6px; padding-top: 6px; border-top: 1px dashed color-mix(in srgb, currentColor 35%, transparent); display: flex; flex-direction: column; gap: 2px; font-size: 0.92em;
  button { text-decoration: underline; cursor: pointer; }
  &-row { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 0.85em; opacity: 0.85; }
  &-text { white-space: pre-wrap; overflow-wrap: anywhere; }
  &-meta { display: inline-flex; align-items: center; gap: 4px; font-size: 0.78em; opacity: 0.7; }
}
.zk-trlangs { max-height: 50vh; overflow: auto; }
.zk-msg__gone { font-style: italic; opacity: 0.75; display: inline-flex; align-items: center; gap: 6px; }
.zk-msg__edited { font-style: italic; margin-right: 4px; opacity: 0.8; }
.zk-replybar {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 16px; background: rgb(var(--v-theme-surface));
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  &__icon { color: rgb(var(--v-theme-primary)); flex: none; }
  &__body { flex: 1; min-width: 0; display: flex; flex-direction: column; padding-left: 10px; border-left: 3px solid rgb(var(--v-theme-primary)); }
  &__who { font-size: 0.76rem; font-weight: 700; color: rgb(var(--v-theme-primary)); }
  &__text { font-size: 0.84rem; opacity: 0.75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
}

.zk-skel {
  display: flex;
  margin: 12px 0;
  &--mine { justify-content: flex-end; }
}
</style>

<style lang="scss">
/* Le menu d'un message est téléporté hors du composant : son conteneur doit être transparent pour que la barre d'emojis flotte. */
.zk-menu-pop.v-overlay__content {
  background: transparent !important;
  box-shadow: none !important;
  border-radius: 0 !important;
  overflow: visible !important;
}
</style>
