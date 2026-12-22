<script setup lang="ts">
import {
  mdiMicrophone, mdiMicrophoneOff, mdiVideo, mdiVideoOff, mdiMonitorShare, mdiHandBackRight, mdiEmoticonOutline,
  mdiMessageTextOutline, mdiAccountGroupOutline, mdiPhoneHangup, mdiChevronUp, mdiContentCopy, mdiClose, mdiSend,
  mdiVolumeHigh, mdiAlertCircleOutline, mdiDotsVertical, mdiLockOutline, mdiCheck, mdiArrowLeft, mdiWifiAlert, mdiEmailFastOutline,
  mdiRecordCircleOutline, mdiStopCircleOutline, mdiDoorOpen, mdiCalendarClock, mdiBullhornOutline, mdiTimerSand,
  mdiPoll, mdiDownload, mdiPictureInPictureBottomRight,
} from '@mdi/js'

definePageMeta({ layout: 'call' })

const route = useRoute()
const orgId = String(route.params.orgId)
const ref_ = String(route.params.ref)
const room = useCallRoom()
useHead({ title: 'Réunion · ZALEKO', meta: [{ name: 'referrer', content: 'no-referrer' }] })

// ---------------------------------------------------------------- aperçu (salle d'attente)
interface Preview {
  call: { id: string, code: string, title: string | null, conversationId: string | null, scheduledAt: string | null, durationMin: number | null, description: string | null }
  inside: string[], recording: boolean, host: boolean, startsInMs: number, canJoin: boolean
}
const preview = ref<Preview | null>(null)
const previewAt = ref(Date.now())
const previewError = ref<{ status: number, message: string, code?: string } | null>(null)
const secure = import.meta.client ? window.isSecureContext && !!navigator.mediaDevices : true

async function loadPreview() {
  previewError.value = null
  try {
    preview.value = await api<Preview>(`/api/orgs/${orgId}/calls/${ref_}`)
    previewAt.value = Date.now()
  } catch (e) {
    previewError.value = { status: statusOf(e) ?? 0, message: errorMessage(e), code: codeOf(e) }
  }
}

// ?audio=1 : appel vocal. On ne demande ni n'allume la caméra tant que la personne ne le décide pas.
const audioOnly = ref(route.query.audio === '1')
const lobby = reactive({ mic: true, cam: !audioOnly.value, micId: '' as string, camId: '' as string, stream: null as MediaStream | null, denied: false, level: 0 })
const lobbyVideo = ref<HTMLVideoElement | null>(null)
let audioCtx: AudioContext | null = null
let raf = 0

function stopPreview() {
  cancelAnimationFrame(raf)
  audioCtx?.close().catch(() => {})
  audioCtx = null
  lobby.stream?.getTracks().forEach(t => t.stop())
  lobby.stream = null
  lobby.level = 0
}

/** Ouvre micro (et caméra, sauf appel vocal) ; si l'un des deux manque ou est refusé, garde l'autre. */
async function openPreviewStream(): Promise<MediaStream | null> {
  const media = navigator.mediaDevices
  const audio: MediaTrackConstraints | boolean = lobby.micId ? { deviceId: { exact: lobby.micId } } : true
  if (audioOnly.value) return media.getUserMedia({ audio }).catch(() => null)
  const video: MediaTrackConstraints = lobby.camId ? { deviceId: { exact: lobby.camId } } : { width: { ideal: 1280 }, height: { ideal: 720 } }
  try { return await media.getUserMedia({ audio, video }) } catch {
    const [a, v] = await Promise.all([media.getUserMedia({ audio }).catch(() => null), media.getUserMedia({ video }).catch(() => null)])
    return a || v ? new MediaStream([...(a?.getTracks() ?? []), ...(v?.getTracks() ?? [])]) : null
  }
}

async function startPreview() {
  if (!secure) return
  stopPreview()
  const s = await openPreviewStream()
  lobby.denied = !s
  lobby.stream = s
  await room.refreshDevices().catch(() => {})
  if (!s) return
  s.getAudioTracks().forEach(t => (t.enabled = lobby.mic))
  s.getVideoTracks().forEach(t => (t.enabled = lobby.cam))
  await nextTick()
  if (lobbyVideo.value) lobbyVideo.value.srcObject = s
  if (s.getAudioTracks().length) {
    try {
      audioCtx = new AudioContext()
      const an = audioCtx.createAnalyser()
      an.fftSize = 512
      audioCtx.createMediaStreamSource(s).connect(an)
      const buf = new Uint8Array(an.frequencyBinCount)
      const tick = () => {
        an.getByteTimeDomainData(buf)
        let peak = 0
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
        lobby.level = lobby.mic ? Math.min(1, peak / 60) : 0
        raf = requestAnimationFrame(tick)
      }
      tick()
    } catch { /* indicateur de niveau facultatif */ }
  }
}

function lobbyToggle(kind: 'mic' | 'cam') {
  lobby[kind] = !lobby[kind]
  if (kind === 'cam' && lobby.cam && audioOnly.value) { // appel vocal : on demande la caméra seulement maintenant
    audioOnly.value = false
    void startPreview()
    return
  }
  const tracks = kind === 'mic' ? lobby.stream?.getAudioTracks() : lobby.stream?.getVideoTracks()
  tracks?.forEach(t => (t.enabled = lobby[kind]))
}

const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => (now.value = Date.now()), 1000) })
onBeforeUnmount(() => clearInterval(timer))

// ---------------------------------------------------------------- entrée
const joining = ref(false)
const joinInfo = ref<JoinInfo | null>(null)
const startedAt = ref(0)

// Salle d'attente : tant que l'organisateur n'a pas répondu, on redemande le jeton toutes les 3 s.
const waiting = ref(false)
const accessNote = ref<{ code?: string, message: string } | null>(null)
let waitTimer: ReturnType<typeof setTimeout> | undefined
function cancelWaiting() {
  clearTimeout(waitTimer)
  waiting.value = false
}
function scheduleWaitRetry() {
  waiting.value = true
  clearTimeout(waitTimer)
  waitTimer = setTimeout(() => { if (waiting.value && !joining.value) void join() }, 3000)
}
async function cancelRequest() {
  cancelWaiting()
  await api(`/api/orgs/${orgId}/calls/${ref_}/admission`, { method: 'DELETE' }).catch(() => {})
}
async function requestAgain() {
  accessNote.value = null
  try {
    await api(`/api/orgs/${orgId}/calls/${ref_}/admission`, { method: 'POST' })
    scheduleWaitRetry()
  } catch (e) {
    accessNote.value = { code: codeOf(e), message: errorMessage(e) }
  }
}

async function join() {
  if (joining.value) return
  joining.value = true
  accessNote.value = null
  try {
    const res = await api<JoinInfo | { status: 'waiting' }>(`/api/orgs/${orgId}/calls/${ref_}/token`, { method: 'POST' })
    if (!('token' in res)) { // 202 : l'organisateur doit encore accepter
      joining.value = false
      scheduleWaitRetry()
      return
    }
    cancelWaiting()
    const info = res
    joinInfo.value = info
    const mic = lobby.mic && !!lobby.stream?.getAudioTracks().length
    const cam = lobby.cam && !!lobby.stream?.getVideoTracks().length
    stopPreview() // libère les périphériques avant que LiveKit les rouvre
    startedAt.value = Date.now()
    await room.join(info, { mic, cam, micId: lobby.micId || undefined, camId: lobby.camId || undefined })
    liveFeed.start()
  } catch (e) {
    cancelWaiting()
    if (statusOf(e) === 425) { // trop tôt pour une réunion planifiée : on reste dans la salle d'attente
      room.error.value = errorMessage(e)
      await loadPreview()
    } else if (statusOf(e) === 403 || statusOf(e) === 423) { // retiré, refusé ou réunion verrouillée
      accessNote.value = { code: codeOf(e), message: errorMessage(e) }
    } else {
      previewError.value = { status: statusOf(e) ?? 0, message: errorMessage(e), code: codeOf(e) }
    }
  } finally {
    joining.value = false
  }
}

onMounted(async () => {
  await loadPreview()
  if (!previewError.value) await startPreview()
})
onBeforeUnmount(() => { stopPreview(); cancelWaiting(); closePresence(true) })

// ---------------------------------------------------------------- réunion planifiée : ouverture 10 min avant
const EARLY_MS = 10 * 60_000
const waitMs = computed(() => {
  const p = preview.value
  if (!p || p.host || !p.call.scheduledAt) return 0
  return Math.max(0, p.startsInMs - EARLY_MS - (now.value - previewAt.value))
})
const startsText = computed(() => {
  const at = preview.value?.call.scheduledAt
  if (!at) return ''
  const t = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(at))
  return t.charAt(0).toUpperCase() + t.slice(1)
})
watch(waitMs, (v, o) => { if (o > 0 && v === 0) void loadPreview() })

// ---------------------------------------------------------------- en direct : enregistrement et salles de groupe
const liveFeed = useCallLive(orgId, () => preview.value?.call.id)
const live = liveFeed.live
const isHost = computed(() => !!joinInfo.value?.me.host)
const recorder = useCallRecorder({ orgId, callId: () => preview.value?.call.id, people: () => room.people.value })
const recBusy = computed(() => recorder.state.value === 'starting' || recorder.state.value === 'stopping')
const recording = computed(() => recorder.state.value === 'recording' || !!live.value?.recording)
const recElapsed = computed(() => {
  const from = recorder.state.value === 'recording' ? recorder.startedAt.value : live.value?.recording ? new Date(live.value.recording.startedAt).getTime() : 0
  return from ? clock(now.value - from) : ''
})
function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return `${h ? `${h}:` : ''}${String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
}
async function toggleRecording() {
  if (recorder.state.value === 'recording') await recorder.stop()
  else if (recorder.state.value === 'idle') { await recorder.start(); liveFeed.refresh() }
}
watch(() => recorder.state.value, () => liveFeed.refresh())

const bo = computed(() => live.value?.breakouts ?? null)
const currentBreakout = ref<string | null>(null)
const switchingRoom = ref(false)
const roomNotice = ref<string | null>(null)
const declined = ref(false) // l'utilisateur a refusé de rejoindre sa salle pour cette session de salles
const seenMessage = ref<string | null>(null)
const broadcastMsg = ref<string | null>(null)
const breakoutOpen = computed(() => bo.value?.status === 'open' || bo.value?.status === 'closing')
const myRoom = computed(() => (bo.value && bo.value.mine ? bo.value.rooms.find(r => r.id === bo.value!.mine) ?? null : null))
const bLeft = computed(() => (bo.value?.closingAt ? new Date(bo.value.closingAt).getTime() - now.value : null))

async function enterBreakout(id: string) {
  if (switchingRoom.value || !joinInfo.value) return
  switchingRoom.value = true
  roomNotice.value = null
  try {
    if (recorder.state.value === 'recording') { roomNotice.value = 'L\'enregistrement a été arrêté : vous avez quitté la salle principale.'; await recorder.stop() }
    const info = await api<JoinInfo>(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/breakouts/${id}/token`, { method: 'POST' })
    await room.switchTo(info)
    currentBreakout.value = id
  } catch (e) {
    roomNotice.value = errorMessage(e)
  } finally {
    switchingRoom.value = false
  }
}
async function backToMain(reason?: string) {
  if (switchingRoom.value || !joinInfo.value) return
  switchingRoom.value = true
  try {
    const info = await api<JoinInfo>(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/token`, { method: 'POST' })
    await room.switchTo(info)
    currentBreakout.value = null
    if (reason) roomNotice.value = reason
  } catch (e) {
    roomNotice.value = errorMessage(e)
  } finally {
    switchingRoom.value = false
  }
}

// Réaction à l'état serveur.
watch(bo, (b, old) => {
  if (!b || room.phase.value !== 'in') return
  // Les salles se sont refermées : retour automatique à la salle principale.
  if (currentBreakout.value && (b.status === 'draft' || b.status === 'none')) { void backToMain('Les salles de groupe sont fermées : vous êtes de retour dans la salle principale.'); return }
  if (b.status === 'draft' || b.status === 'none') { declined.value = false; broadcastMsg.value = null }
  // Message de l'organisateur (une seule fois par envoi).
  if (b.message && b.message.at !== seenMessage.value) { seenMessage.value = b.message.at; if (old) broadcastMsg.value = b.message.text }
})
watch(() => bo.value?.message?.at, (at) => { if (at && at !== seenMessage.value && breakoutOpen.value) { seenMessage.value = at; broadcastMsg.value = bo.value!.message!.text } })

// Invitation à rejoindre sa salle : bouton + entrée automatique après 10 s (sauf refus).
const joinAt = ref<number | null>(null)
const showPrompt = computed(() => breakoutOpen.value && !isHost.value && !currentBreakout.value && !declined.value && (!!myRoom.value || !!bo.value?.selfSelect) && !switchingRoom.value)
watch(showPrompt, (v) => { joinAt.value = v && myRoom.value ? Date.now() + 10_000 : null })
const autoLeft = computed(() => (joinAt.value ? Math.max(0, Math.ceil((joinAt.value - now.value) / 1000)) : null))
watch(autoLeft, (v) => { if (v === 0 && showPrompt.value && myRoom.value) { joinAt.value = null; void enterBreakout(myRoom.value.id) } })

// ---------------------------------------------------------------- scène
const pinnedId = ref<string | null>(null)
const people = room.people
const screenSharer = computed(() => people.value.find(p => p.screen) ?? null)
const spotlight = computed(() => {
  const pinned = pinnedId.value ? people.value.find(p => p.id === pinnedId.value) : null
  if (pinned) return { person: pinned, source: 'cam' as const }
  if (screenSharer.value) return { person: screenSharer.value, source: 'screen' as const }
  return null
})
const strip = computed(() => people.value.filter(p => !(spotlight.value?.source === 'cam' && p.id === spotlight.value.person.id)))
const cols = computed(() => { const n = people.value.length; return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4 })
const pin = (id: string) => { pinnedId.value = pinnedId.value === id ? null : id }
watch(people, (l) => { if (pinnedId.value && !l.some(p => p.id === pinnedId.value)) pinnedId.value = null })

const panel = ref<'chat' | 'people' | 'rooms' | 'activity' | null>(null)
function openPanel(p: 'chat' | 'people' | 'rooms' | 'activity') {
  panel.value = panel.value === p ? null : p
  room.openChat(panel.value === 'chat')
  if (panel.value === 'people') void loadMembers()
}

// Invitations par e-mail : membres de l'organisation qui ne sont pas déjà dans la réunion.
interface OrgMember { id: string, displayName: string, email: string }
const members = ref<OrgMember[]>([])
const invited = ref<Set<string>>(new Set())
const inviting = ref<string | null>(null)
const inviteError = ref<string | null>(null)
async function loadMembers() {
  try { members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`) } catch { members.value = [] }
}
const invitable = computed(() => members.value.filter(m => m.id !== joinInfo.value?.me.id && !people.value.some(p => p.id === m.id)))
async function invite(m: OrgMember) {
  if (!joinInfo.value || inviting.value) return
  inviting.value = m.id
  inviteError.value = null
  try {
    await api(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/invite`, { method: 'POST', body: { userIds: [m.id] } })
    invited.value = new Set([...invited.value, m.id])
  } catch (e) {
    inviteError.value = errorMessage(e)
  } finally {
    inviting.value = null
  }
}
const draft = ref('')
const chatList = ref<HTMLElement | null>(null)
async function sendChat() {
  const t = draft.value
  draft.value = ''
  await room.send(t)
}
watch(() => room.chat.value.length, async () => { await nextTick(); chatList.value?.scrollTo({ top: chatList.value.scrollHeight }) })

// ---------------------------------------------------------------- compteur, lien, raccourcis
const elapsed = computed(() => {
  const s = Math.max(0, Math.floor((now.value - startedAt.value) / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`
})
const link = computed(() => (import.meta.client && preview.value ? `${location.origin}/appel/${orgId}/${preview.value.call.code}` : ''))
const copied = ref(false)
async function copyLink() {
  try { await navigator.clipboard.writeText(link.value); copied.value = true; setTimeout(() => (copied.value = false), 2000) } catch { /* presse-papiers indisponible */ }
}
function onKey(e: KeyboardEvent) {
  if (room.phase.value !== 'in') return
  if (e.ctrlKey && e.key.toLowerCase() === 'd') { e.preventDefault(); room.toggleMic() }
  else if (e.ctrlKey && e.key.toLowerCase() === 'e') { e.preventDefault(); room.toggleCam() }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// ---------------------------------------------------------------- sortie
const back = computed(() => (preview.value?.call.conversationId ? `/discussions/${preview.value.call.conversationId}` : '/reunions'))
// Ferme la présence de cette connexion (rapport de présence). Un envoi « beacon » survit à la fermeture de l'onglet.
function closePresence(beacon = false) {
  if (!joinInfo.value) return
  const url = `/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/presence/leave`
  if (beacon && navigator.sendBeacon) navigator.sendBeacon(url)
  else api(url, { method: 'POST' }).catch(() => {})
}
if (import.meta.client) window.addEventListener('pagehide', () => closePresence(true))
async function leave() {
  if (recorder.state.value === 'recording') await recorder.stop() // ne perd pas l'enregistrement de l'organisateur
  liveFeed.stop()
  closePresence()
  room.leave()
  await navigateTo(back.value)
}
// Mini-fenêtre : la vidéo de la zone principale passe au-dessus des autres fenêtres (Picture-in-Picture du navigateur).
const pipSupported = ref(false)
onMounted(() => { pipSupported.value = !!document.pictureInPictureEnabled })
async function popOut() {
  const v = document.querySelector('.zk-stage video') as HTMLVideoElement | null
  if (!v || !document.pictureInPictureEnabled) return
  try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await v.requestPictureInPicture() } catch { /* le navigateur refuse (onglet non visible, etc.) */ }
}
async function setCoHost(id: string, on: boolean) {
  if (!joinInfo.value) return
  const current = live.value?.settings.coHosts ?? []
  const userIds = on ? [...current, id] : current.filter(x => x !== id)
  modNote.value = null
  try {
    await api(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/cohosts`, { method: 'PUT', body: { userIds } })
    modNote.value = 'Co-organisateurs mis à jour.'
    liveFeed.refresh()
  } catch (e) { modNote.value = errorMessage(e) }
}
async function saveSettings(body: { allowScreen?: boolean, allowChat?: boolean }) {
  if (!joinInfo.value) return
  modNote.value = null
  try {
    await api(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/settings`, { method: 'PATCH', body })
    modNote.value = 'Réglage enregistré.'
    liveFeed.refresh()
  } catch (e) { modNote.value = errorMessage(e) }
}
const modNote = ref<string | null>(null)
type ModAction =
  | { action: 'mute' | 'admit' | 'deny' | 'remove', userId: string }
  | { action: 'mute-all' | 'admit-all' }
  | { action: 'lock' | 'waiting-room', enabled: boolean }
const modDone: Record<string, string> = { mute: 'Micro coupé.', 'mute-all': 'Micro coupé pour tous les autres participants.', admit: 'Participant admis.', 'admit-all': 'Tous les participants en attente sont admis.', deny: 'Demande refusée.', remove: 'Participant retiré.', lock: 'Réglage enregistré.', 'waiting-room': 'Réglage enregistré.' }
async function moderate(body: ModAction) {
  if (!joinInfo.value) return
  modNote.value = null
  try {
    await api(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/moderate`, { method: 'POST', body })
    modNote.value = modDone[body.action] ?? 'Enregistré.'
    liveFeed.refresh()
  } catch (e) { modNote.value = errorMessage(e) }
}
async function endForAll() {
  if (!joinInfo.value) return
  if (recorder.state.value === 'recording') await recorder.stop()
  try { await api(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/end`, { method: 'POST' }) } catch { /* la sortie reste possible */ }
  await leave()
}
async function rejoin() {
  currentBreakout.value = null
  declined.value = false
  liveFeed.stop()
  room.phase.value = 'idle'
  room.error.value = null
  await loadPreview()
  if (!previewError.value) await startPreview()
}

const speaking = computed(() => people.value.filter(p => p.speaking && !p.isLocal).map(p => p.name))
const lobbyTitle = computed(() => preview.value?.call.title ?? 'Réunion ZALEKO')
const insideText = computed(() => {
  const n = preview.value?.inside ?? []
  if (!n.length) return 'Personne d\'autre n\'est encore là.'
  if (n.length <= 3) return `${n.join(', ')} ${n.length > 1 ? 'sont' : 'est'} déjà dans la réunion.`
  return `${n.slice(0, 2).join(', ')} et ${n.length - 2} autres sont déjà dans la réunion.`
})
</script>

<template>
  <div class="zk-call">
    <div :ref="(el) => (room.audioHost.value = el as HTMLElement | null)" class="zk-call__audio" aria-hidden="true" />

    <!-- ERREUR / ACCÈS REFUSÉ -->
    <section v-if="previewError" class="zk-center" role="alert">
      <v-icon :icon="mdiAlertCircleOutline" size="40" class="mb-4" color="warning" />
      <h1 class="zk-center__title">{{ previewError.code === 'CALL_CANCELLED' ? 'Réunion annulée' : previewError.status === 410 ? 'Réunion terminée' : previewError.status === 404 ? 'Réunion introuvable' : 'Impossible de rejoindre' }}</h1>
      <p class="zk-center__text">{{ previewError.message }}</p>
      <div class="d-flex ga-3 mt-6"><v-btn color="primary" to="/reunions">Mes réunions</v-btn><v-btn v-if="previewError.status >= 500 || !previewError.status" variant="tonal" @click="loadPreview">Réessayer</v-btn></div>
    </section>

    <!-- SALLE D'ATTENTE -->
    <section v-else-if="room.phase.value === 'idle' && preview" class="zk-lobby">
      <div class="zk-lobby__media">
        <div class="zk-lobby__video">
          <video v-show="lobby.stream?.getVideoTracks().length && lobby.cam" ref="lobbyVideo" autoplay playsinline muted />
          <div v-if="!lobby.stream?.getVideoTracks().length || !lobby.cam" class="zk-lobby__off">
            <template v-if="!secure"><v-icon :icon="mdiLockOutline" size="30" /><p>La caméra et le micro exigent une connexion sécurisée (HTTPS, ou localhost).</p></template>
            <template v-else-if="lobby.denied"><v-icon :icon="mdiVideoOff" size="30" /><p>Caméra et micro non autorisés. Autorisez-les dans la barre d'adresse, puis rechargez.</p></template>
            <template v-else-if="audioOnly"><v-icon :icon="mdiMicrophone" size="30" /><p>Appel vocal : votre caméra reste éteinte. Vous pourrez l'allumer à tout moment.</p></template>
            <template v-else><p>{{ lobby.stream ? 'Caméra désactivée' : 'Démarrage de la caméra…' }}</p></template>
          </div>
          <div class="zk-lobby__ctrl">
            <button type="button" class="zk-round" :class="{ off: !lobby.mic }" :aria-pressed="!lobby.mic" :aria-label="lobby.mic ? 'Couper le micro' : 'Activer le micro'" @click="lobbyToggle('mic')"><v-icon :icon="lobby.mic ? mdiMicrophone : mdiMicrophoneOff" /></button>
            <button type="button" class="zk-round" :class="{ off: !lobby.cam }" :aria-pressed="!lobby.cam" :aria-label="lobby.cam ? 'Couper la caméra' : 'Activer la caméra'" @click="lobbyToggle('cam')"><v-icon :icon="lobby.cam ? mdiVideo : mdiVideoOff" /></button>
          </div>
          <div v-if="lobby.stream?.getAudioTracks().length" class="zk-lobby__level" :title="lobby.mic ? 'Niveau du micro' : 'Micro coupé'"><span :style="{ transform: `scaleX(${lobby.level})` }" /></div>
        </div>
        <div v-if="room.devices.mics.length > 1 || room.devices.cams.length > 1" class="zk-lobby__devices">
          <v-select v-if="room.devices.mics.length > 1" v-model="lobby.micId" :items="room.devices.mics.map(d => ({ title: d.label || 'Micro', value: d.deviceId }))" label="Micro" density="compact" variant="outlined" hide-details @update:model-value="startPreview" />
          <v-select v-if="room.devices.cams.length > 1" v-model="lobby.camId" :items="room.devices.cams.map(d => ({ title: d.label || 'Caméra', value: d.deviceId }))" label="Caméra" density="compact" variant="outlined" hide-details @update:model-value="startPreview" />
        </div>
      </div>

      <div class="zk-lobby__side">
        <v-btn :to="back" variant="text" size="small" :prepend-icon="mdiArrowLeft" class="ml-n3 mb-4">Retour</v-btn>
        <h1 class="zk-lobby__title">{{ lobbyTitle }}</h1>
        <p class="zk-lobby__code">{{ preview.call.code }}</p>
        <p v-if="startsText" class="zk-lobby__when"><v-icon :icon="mdiCalendarClock" size="18" /> {{ startsText }}<template v-if="preview.call.durationMin"> · {{ preview.call.durationMin }} min</template></p>
        <p v-if="preview.call.description" class="zk-lobby__desc">{{ preview.call.description }}</p>
        <p class="zk-lobby__inside">{{ insideText }}</p>
        <p v-if="preview.recording" class="zk-lobby__rec" role="status"><v-icon :icon="mdiRecordCircleOutline" size="18" /> Cette réunion est en cours d'enregistrement. En participant, vous en êtes informé(e).</p>
        <p v-else-if="preview.host" class="zk-lobby__hint">En tant qu'organisateur, vous pourrez enregistrer la réunion : tous les participants en seront informés.</p>
        <v-alert v-if="waitMs > 0" type="info" variant="tonal" density="compact" class="mt-4">La salle ouvre 10 minutes avant le début : ouverture dans <b class="zk-tabular">{{ clock(waitMs) }}</b>.</v-alert>
        <v-alert v-if="waiting" type="info" variant="tonal" density="compact" class="mt-4" role="status">
          Vous êtes dans la salle d'attente. L'organisateur va vous admettre.
          <template #append><v-btn variant="text" size="small" @click="cancelRequest">Annuler</v-btn></template>
        </v-alert>
        <v-alert v-if="accessNote" type="warning" variant="tonal" density="compact" class="mt-4" role="alert">
          {{ accessNote.message }}
          <div v-if="accessNote.code === 'REMOVED' || accessNote.code === 'DENIED'" class="mt-2"><v-btn size="small" color="primary" variant="tonal" @click="requestAgain">Demander à rejoindre</v-btn></div>
        </v-alert>
        <v-btn color="primary" size="x-large" class="zk-cta mt-6" :loading="joining" :disabled="waitMs > 0 || waiting" @click="join">{{ waiting ? 'En attente…' : 'Participer' }}</v-btn>
        <v-alert v-if="room.error.value" type="error" density="compact" class="mt-4">{{ room.error.value }}</v-alert>
        <p class="zk-lobby__note">Les flux audio et vidéo sont chiffrés pendant le transport. Ils transitent par le serveur de la réunion : ce n'est pas du chiffrement de bout en bout.</p>
      </div>
    </section>

    <!-- CONNEXION EN COURS -->
    <section v-else-if="room.phase.value === 'connecting'" class="zk-center"><v-progress-circular indeterminate color="primary" class="mb-4" /><p class="zk-center__text">Connexion à la réunion…</p></section>

    <!-- FIN / ERREUR -->
    <section v-else-if="room.phase.value === 'ended' || room.phase.value === 'error'" class="zk-center" role="alert">
      <h1 class="zk-center__title">{{ room.phase.value === 'error' ? 'Connexion impossible' : 'Vous avez quitté la réunion' }}</h1>
      <p v-if="room.error.value" class="zk-center__text">{{ room.error.value }}</p>
      <div class="d-flex ga-3 mt-6"><v-btn color="primary" @click="rejoin">Rejoindre à nouveau</v-btn><v-btn variant="tonal" :to="back">Retour</v-btn></div>
    </section>

    <!-- DANS LA RÉUNION -->
    <template v-else-if="room.phase.value === 'in'">
      <div v-if="room.reconnecting.value" class="zk-banner" role="status"><v-icon :icon="mdiWifiAlert" size="18" /> Connexion instable, reconnexion…</div>
      <button v-else-if="room.needsAudioStart.value" type="button" class="zk-banner zk-banner--action" @click="room.startAudio()"><v-icon :icon="mdiVolumeHigh" size="18" /> Appuyez pour activer le son</button>
      <div v-else-if="room.error.value" class="zk-banner zk-banner--warn" role="alert" @click="room.error.value = null"><v-icon :icon="mdiAlertCircleOutline" size="18" /> {{ room.error.value }}</div>

      <div v-if="recorder.error.value" class="zk-banner zk-banner--warn zk-banner--2" role="alert" @click="recorder.error.value = null"><v-icon :icon="mdiAlertCircleOutline" size="18" /> {{ recorder.error.value }}</div>
      <div v-else-if="roomNotice" class="zk-banner zk-banner--warn zk-banner--2" role="status" @click="roomNotice = null"><v-icon :icon="mdiAlertCircleOutline" size="18" /> {{ roomNotice }}</div>
      <div v-if="broadcastMsg" class="zk-banner zk-banner--msg" role="status" @click="broadcastMsg = null"><v-icon :icon="mdiBullhornOutline" size="18" /> <b>L'organisateur :</b> {{ broadcastMsg }}</div>
      <div v-if="currentBreakout && room.roomLabel.value" class="zk-roombar" role="status">
        <span>{{ room.roomLabel.value }}</span>
        <span v-if="bo?.status === 'closing' && bLeft !== null" class="zk-roombar__t"><v-icon :icon="mdiTimerSand" size="15" /> Fermeture dans {{ clock(bLeft) }}</span>
        <span v-else-if="bLeft !== null" class="zk-roombar__t"><v-icon :icon="mdiTimerSand" size="15" /> {{ clock(bLeft) }}</span>
        <button v-if="!isHost" type="button" @click="declined = true; backToMain()">Salle principale</button>
      </div>

      <div v-if="showPrompt" class="zk-prompt" role="alertdialog" aria-label="Salles de groupe">
        <h3>Les salles de groupe sont ouvertes</h3>
        <template v-if="myRoom">
          <p>Vous êtes assigné(e) à <b>{{ myRoom.name }}</b>.<template v-if="autoLeft !== null"> Entrée automatique dans {{ autoLeft }} s.</template></p>
          <div class="d-flex ga-2"><v-btn color="primary" :loading="switchingRoom" @click="enterBreakout(myRoom.id)">Rejoindre maintenant</v-btn><v-btn variant="text" @click="declined = true">Plus tard</v-btn></div>
        </template>
        <template v-else>
          <p>Choisissez une salle :</p>
          <div class="zk-prompt__list"><v-btn v-for="r in bo?.rooms" :key="r.id" variant="tonal" size="small" @click="enterBreakout(r.id)">{{ r.name }}</v-btn></div>
          <v-btn variant="text" size="small" class="mt-2" @click="declined = true">Rester dans la salle principale</v-btn>
        </template>
      </div>

      <div class="zk-call__body" :class="{ 'has-panel': panel }">
        <div class="zk-stage" :class="{ 'has-spot': spotlight }" :style="{ '--cols': cols }">
          <template v-if="spotlight">
            <CallTile class="zk-stage__spot" :person="spotlight.person" :source="spotlight.source" :pinned="pinnedId === spotlight.person.id" @pin="pin(spotlight.person.id)" />
            <div class="zk-stage__strip">
              <CallTile v-for="p in strip" :key="p.id" :person="p" compact @click="pin(p.id)" />
            </div>
          </template>
          <template v-else>
            <CallTile v-for="p in people" :key="p.id" :person="p" @pin="pin(p.id)" />
          </template>
        </div>

        <CallBreakoutPanel v-if="panel === 'rooms' && isHost && bo && joinInfo" :org-id="orgId" :call-id="joinInfo.call.id" :state="bo" :people="people" :my-id="joinInfo.me.id" :in-room="currentBreakout"
          @refresh="liveFeed.refresh()" @visit="enterBreakout" @back="backToMain()" @close="panel = null" />
        <aside v-else-if="panel && panel !== 'rooms'" class="zk-panel-side" :aria-label="panel === 'chat' ? 'Discussion de la réunion' : panel === 'activity' ? 'Sondages et questions' : 'Participants'">
          <header><h2>{{ panel === 'chat' ? 'Discussion' : panel === 'activity' ? 'Sondages et questions' : `Participants (${people.length})` }}</h2><button type="button" class="zk-icon" aria-label="Fermer" @click="panel = null; room.openChat(false)"><v-icon :icon="mdiClose" size="20" /></button></header>
          <template v-if="panel === 'activity' && joinInfo">
            <CallInteractivePanel :org-id="orgId" :call-id="joinInfo.call.id" :host="isHost" :poll="live?.poll ?? null" :questions="live?.questions ?? []" @refresh="liveFeed.refresh()" />
          </template>
          <template v-else-if="panel === 'chat'">
            <p class="zk-panel-side__note">Ces messages ne sont visibles que pendant la réunion et disparaissent à sa fin.</p>
            <div ref="chatList" class="zk-chat">
              <p v-if="!room.chat.value.length" class="zk-chat__empty">Aucun message pour l'instant.</p>
              <div v-for="m in room.chat.value" :key="m.id" class="zk-chat__msg" :class="{ mine: m.mine }"><strong>{{ m.name }}</strong><span>{{ m.text }}</span></div>
            </div>
            <form class="zk-chat__form" @submit.prevent="sendChat">
              <input v-model="draft" type="text" maxlength="2000" placeholder="Envoyer un message" aria-label="Message" autocomplete="off">
              <button type="submit" class="zk-icon" aria-label="Envoyer" :disabled="!draft.trim()"><v-icon :icon="mdiSend" size="20" /></button>
            </form>
          </template>
          <template v-else>
            <div class="zk-invite">
              <p class="mb-2">Invitez un membre de votre organisation avec ce lien :</p>
              <button type="button" class="zk-invite__btn" @click="copyLink"><v-icon :icon="copied ? mdiCheck : mdiContentCopy" size="16" /> {{ copied ? 'Lien copié' : preview?.call.code }}</button>
            </div>
            <div v-if="isHost" class="zk-host">
              <div v-if="live?.waiting.length" class="zk-host__wait" aria-live="polite">
                <div class="d-flex align-center justify-space-between mb-2">
                  <strong>En attente ({{ live.waiting.length }})</strong>
                  <v-btn v-if="live.waiting.length > 1" size="x-small" variant="tonal" @click="moderate({ action: 'admit-all' })">Tout admettre</v-btn>
                </div>
                <div v-for="w in live.waiting" :key="w.id" class="zk-host__row">
                  <UserAvatar :id="w.id" :name="w.name" :size="30" />
                  <span class="flex-1-1 text-truncate">{{ w.name }}</span>
                  <v-btn size="x-small" variant="text" :aria-label="`Refuser ${w.name}`" @click="moderate({ action: 'deny', userId: w.id })">Refuser</v-btn>
                  <v-btn size="x-small" color="primary" :aria-label="`Admettre ${w.name}`" @click="moderate({ action: 'admit', userId: w.id })">Admettre</v-btn>
                </div>
              </div>
              <v-switch :model-value="!!live?.settings.waitingRoom" density="compact" hide-details color="primary" label="Salle d'attente" @update:model-value="(v: boolean | null) => moderate({ action: 'waiting-room', enabled: !!v })" />
              <v-switch :model-value="!!live?.settings.locked" density="compact" hide-details color="primary" label="Verrouiller la réunion" @update:model-value="(v: boolean | null) => moderate({ action: 'lock', enabled: !!v })" />
              <v-switch :model-value="!!live?.settings.allowScreen" density="compact" hide-details color="primary" label="Partage d'écran autorisé" @update:model-value="(v: boolean | null) => saveSettings({ allowScreen: !!v })" />
              <v-switch :model-value="!!live?.settings.allowChat" density="compact" hide-details color="primary" label="Chat autorisé (réactions et main levée aussi)" @update:model-value="(v: boolean | null) => saveSettings({ allowChat: !!v })" />
              <div v-if="members.length > 1" class="zk-host__cohosts">
                <p class="text-caption zk-muted mb-1">Co-organisateurs</p>
                <v-switch v-for="m in members.filter(x => x.id !== joinInfo?.me.id)" :key="m.id" :model-value="!!live?.settings.coHosts.includes(m.id)" density="compact" hide-details color="primary" :label="m.displayName" @update:model-value="(v: boolean | null) => setCoHost(m.id, !!v)" />
              </div>
              <v-btn v-if="people.length > 1" size="small" variant="tonal" block class="mt-2" :prepend-icon="mdiMicrophoneOff" @click="moderate({ action: 'mute-all' })">Couper le micro de tous</v-btn>
              <v-btn size="small" variant="text" block class="mt-1" :prepend-icon="mdiDownload" :href="`/api/orgs/${orgId}/calls/${joinInfo?.call.id}/presence/report`">Rapport de présence (CSV)</v-btn>
            </div>
            <p v-if="modNote" class="text-caption zk-muted mx-3 mt-2 mb-0" role="status">{{ modNote }}</p>
            <ul class="zk-people">
              <li v-for="p in people" :key="p.id">
                <UserAvatar :id="p.id" :name="p.name" :size="34" />
                <span class="zk-people__name">{{ p.name }}<small v-if="p.isLocal"> (vous)</small></span>
                <v-icon v-if="p.hand" :icon="mdiHandBackRight" size="16" color="warning" />
                <v-icon :icon="p.mic ? mdiMicrophone : mdiMicrophoneOff" size="16" :class="{ 'text-error': !p.mic }" />
                <v-menu v-if="isHost && !p.isLocal">
                  <template #activator="{ props: mp }"><button v-bind="mp" type="button" class="zk-icon" :aria-label="`Actions pour ${p.name}`"><v-icon :icon="mdiDotsVertical" size="18" /></button></template>
                  <v-list density="compact">
                    <v-list-item title="Couper le micro" :disabled="!p.mic" @click="moderate({ action: 'mute', userId: p.id })" />
                    <v-list-item title="Retirer de la réunion" base-color="error" @click="moderate({ action: 'remove', userId: p.id })" />
                  </v-list>
                </v-menu>
              </li>
            </ul>
            <div v-if="invitable.length" class="zk-inv">
              <h3>Inviter par e-mail</h3>
              <p v-if="inviteError" class="zk-inv__err" role="alert">{{ inviteError }}</p>
              <ul>
                <li v-for="m in invitable" :key="m.id">
                  <UserAvatar :id="m.id" :name="m.displayName" :size="30" />
                  <span class="zk-people__name">{{ m.displayName }}</span>
                  <v-icon v-if="invited.has(m.id)" :icon="mdiCheck" size="18" color="success" aria-label="Invitation envoyée" />
                  <button v-else type="button" class="zk-inv__btn" :disabled="inviting === m.id" @click="invite(m)"><v-icon :icon="mdiEmailFastOutline" size="15" /> Inviter</button>
                </li>
              </ul>
            </div>
          </template>
        </aside>
      </div>

      <div class="zk-reactions" aria-hidden="true"><span v-for="r in room.reactions.value" :key="r.id" :style="{ left: `${r.left}%` }"><b>{{ r.emoji }}</b><small>{{ r.name }}</small></span></div>
      <div class="zk-sr" aria-live="polite">{{ speaking.length ? `${speaking.join(', ')} parle` : '' }}</div>

      <footer class="zk-bar">
        <div class="zk-bar__info"><span v-if="recording" class="zk-rec" role="status" :title="isHost ? 'Enregistrement en cours' : 'Cette réunion est enregistrée'"><i /> REC <span class="zk-tabular">{{ recElapsed }}</span></span><span class="zk-tabular">{{ elapsed }}</span><span class="zk-bar__sep">|</span><span class="zk-bar__code">{{ joinInfo?.call.code }}</span></div>
        <div class="zk-bar__main">
          <div class="zk-split">
            <button type="button" class="zk-round" :class="{ off: !room.micOn.value }" :aria-pressed="!room.micOn.value" aria-label="Micro (Ctrl+D)" title="Micro (Ctrl+D)" @click="room.toggleMic()"><v-icon :icon="room.micOn.value ? mdiMicrophone : mdiMicrophoneOff" /></button>
            <v-menu v-if="room.devices.mics.length > 1 || room.devices.speakers.length > 1" location="top">
              <template #activator="{ props }"><button v-bind="props" type="button" class="zk-chev" aria-label="Choisir le micro"><v-icon :icon="mdiChevronUp" size="16" /></button></template>
              <v-list density="compact" class="zk-menu"><v-list-subheader>Micro</v-list-subheader>
                <v-list-item v-for="d in room.devices.mics" :key="d.deviceId" :title="d.label || 'Micro'" @click="room.switchDevice('audioinput', d.deviceId)" />
                <template v-if="room.devices.speakers.length > 1"><v-list-subheader>Haut-parleur</v-list-subheader><v-list-item v-for="d in room.devices.speakers" :key="d.deviceId" :title="d.label || 'Haut-parleur'" @click="room.switchDevice('audiooutput', d.deviceId)" /></template>
              </v-list>
            </v-menu>
          </div>
          <div class="zk-split">
            <button type="button" class="zk-round" :class="{ off: !room.camOn.value }" :aria-pressed="!room.camOn.value" aria-label="Caméra (Ctrl+E)" title="Caméra (Ctrl+E)" @click="room.toggleCam()"><v-icon :icon="room.camOn.value ? mdiVideo : mdiVideoOff" /></button>
            <v-menu v-if="room.devices.cams.length > 1" location="top">
              <template #activator="{ props }"><button v-bind="props" type="button" class="zk-chev" aria-label="Choisir la caméra"><v-icon :icon="mdiChevronUp" size="16" /></button></template>
              <v-list density="compact" class="zk-menu"><v-list-subheader>Caméra</v-list-subheader><v-list-item v-for="d in room.devices.cams" :key="d.deviceId" :title="d.label || 'Caméra'" @click="room.switchDevice('videoinput', d.deviceId)" /></v-list>
            </v-menu>
          </div>
          <button type="button" class="zk-round zk-hide-m" :class="{ active: room.sharing.value }" :aria-pressed="room.sharing.value" :aria-label="room.sharing.value ? 'Arrêter le partage' : 'Partager l\'écran'" :title="room.sharing.value ? 'Arrêter le partage' : 'Partager l\'écran'" @click="room.toggleShare()"><v-icon :icon="mdiMonitorShare" /></button>
          <button type="button" class="zk-round" :class="{ active: room.handUp.value }" :aria-pressed="room.handUp.value" aria-label="Lever la main" title="Lever la main" @click="room.toggleHand()"><v-icon :icon="mdiHandBackRight" /></button>
          <v-menu location="top">
            <template #activator="{ props }"><button v-bind="props" type="button" class="zk-round" aria-label="Réactions" title="Réactions"><v-icon :icon="mdiEmoticonOutline" /></button></template>
            <div class="zk-emojis"><button v-for="e in REACTIONS" :key="e" type="button" :aria-label="`Réaction ${e}`" @click="room.react(e)">{{ e }}</button></div>
          </v-menu>
          <v-menu location="top">
            <template #activator="{ props }"><button v-bind="props" type="button" class="zk-round zk-round--leave" aria-label="Quitter la réunion" title="Quitter"><v-icon :icon="mdiPhoneHangup" /></button></template>
            <v-list density="compact" class="zk-menu">
              <v-list-item title="Quitter la réunion" @click="leave" />
              <v-list-item v-if="joinInfo?.me.host" title="Terminer pour tous" base-color="error" @click="endForAll" />
            </v-list>
          </v-menu>
        </div>
        <div class="zk-bar__side">
          <button v-if="isHost && recorder.supported()" type="button" class="zk-round zk-round--ghost" :class="{ 'is-rec': recorder.state.value === 'recording' }" :disabled="recBusy || (!!live?.recording && recorder.state.value === 'idle')" :aria-label="recorder.state.value === 'recording' ? 'Arrêter l\'enregistrement' : 'Enregistrer la réunion'" :title="recorder.state.value === 'recording' ? 'Arrêter l\'enregistrement' : live?.recording ? 'Un enregistrement est déjà en cours' : 'Enregistrer la réunion'" @click="toggleRecording"><v-icon :icon="recorder.state.value === 'recording' ? mdiStopCircleOutline : mdiRecordCircleOutline" /></button>
          <button v-if="isHost" type="button" class="zk-round zk-round--ghost" :class="{ active: panel === 'rooms' }" aria-label="Salles de groupe" title="Salles de groupe" @click="openPanel('rooms')"><v-icon :icon="mdiDoorOpen" /></button>
          <button type="button" class="zk-round zk-round--ghost" :class="{ active: panel === 'people' }" aria-label="Participants" @click="openPanel('people')"><v-icon :icon="mdiAccountGroupOutline" /><small>{{ people.length }}</small></button>
          <button v-if="pipSupported" type="button" class="zk-round zk-round--ghost" aria-label="Mini-fenêtre vidéo" title="Mini-fenêtre vidéo" @click="popOut"><v-icon :icon="mdiPictureInPictureBottomRight" /></button>
          <button type="button" class="zk-round zk-round--ghost" :class="{ active: panel === 'activity' }" aria-label="Sondages et questions" title="Sondages et questions" @click="openPanel('activity')"><v-icon :icon="mdiPoll" /></button>
          <button type="button" class="zk-round zk-round--ghost" :class="{ active: panel === 'chat' }" aria-label="Discussion" @click="openPanel('chat')"><v-icon :icon="mdiMessageTextOutline" /><i v-if="room.unreadChat.value" class="zk-dot" /></button>
        </div>
      </footer>
    </template>
  </div>
</template>

<style scoped lang="scss">
.zk-call { position: relative; height: 100dvh; display: flex; flex-direction: column; color: #e8f1ed; overflow: hidden; }
.zk-call__audio { position: absolute; width: 0; height: 0; overflow: hidden; }
.zk-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.zk-tabular { font-variant-numeric: tabular-nums; }
.zk-center { margin: auto; text-align: center; padding: 24px; max-width: 480px; display: flex; flex-direction: column; align-items: center; &__title { font-size: 1.5rem; font-weight: 700; } &__text { margin-top: 8px; opacity: 0.75; } }

/* Salle d'attente */
.zk-lobby { margin: auto; width: min(1040px, 100%); padding: 24px; display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 40px; align-items: center;
  &__video { position: relative; aspect-ratio: 16 / 10; border-radius: var(--zk-radius); overflow: hidden; background: #1a2420; video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); } }
  &__off { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; opacity: 0.8; font-size: 0.92rem; p { margin: 0; max-width: 340px; } }
  &__ctrl { position: absolute; left: 0; right: 0; bottom: 14px; display: flex; justify-content: center; gap: 12px; }
  &__level { position: absolute; left: 14px; bottom: 22px; width: 64px; height: 4px; border-radius: 2px; background: rgba(255, 255, 255, 0.2); overflow: hidden; span { display: block; height: 100%; background: #3ccf91; transform-origin: left; transition: transform 80ms linear; } }
  &__devices { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; }
  &__title { font-size: clamp(1.5rem, 3vw, 2rem); font-weight: 700; line-height: 1.15; }
  &__code { margin: 6px 0 0; font-family: ui-monospace, monospace; letter-spacing: 0.06em; opacity: 0.6; }
  &__inside { margin: 18px 0 0; opacity: 0.85; }
  &__note { margin-top: 24px; font-size: 0.78rem; opacity: 0.55; line-height: 1.5; }
}
@media (max-width: 860px) { .zk-lobby { grid-template-columns: 1fr; gap: 20px; padding: 14px; overflow-y: auto; max-height: 100dvh; align-items: start; } }

/* Boutons ronds */
.zk-round { position: relative; display: inline-grid; place-items: center; width: 48px; height: 48px; border-radius: var(--zk-radius); border: 0; cursor: pointer; color: #fff; background: #2b3833; transition: background 120ms, transform 120ms; flex: none;
  &:hover { background: #374742; } &:active { transform: scale(0.95); }
  &:focus-visible { outline: 2px solid #3ccf91; outline-offset: 2px; }
  &.off { background: #c0392b; &:hover { background: #d44a3a; } }
  &.active { background: #3ccf91; color: #06281a; }
  &--leave { background: #c0392b; width: 60px; border-radius: var(--zk-radius); &:hover { background: #d44a3a; } }
  &--ghost { background: transparent; small { position: absolute; right: 2px; bottom: 2px; font-size: 0.65rem; background: #2b3833; border-radius: 8px; padding: 0 5px; } }
}
.zk-split { display: inline-flex; align-items: center; background: #2b3833; border-radius: var(--zk-radius); .zk-round { background: transparent; &.off { background: #c0392b; } } }
.zk-chev { width: 26px; height: 48px; display: grid; place-items: center; border: 0; background: transparent; color: #fff; cursor: pointer; border-radius: 0 var(--zk-radius) var(--zk-radius) 0; &:hover { background: rgba(255, 255, 255, 0.08); } }
.zk-icon { display: inline-grid; place-items: center; width: 36px; height: 36px; border: 0; border-radius: var(--zk-radius); background: transparent; color: inherit; cursor: pointer; &:hover:not(:disabled) { background: rgba(255, 255, 255, 0.1); } &:disabled { opacity: 0.4; cursor: default; } }
.zk-dot { position: absolute; top: 8px; right: 8px; width: 9px; height: 9px; border-radius: 50%; background: #3ccf91; }

/* Scène */
.zk-call__body { flex: 1; min-height: 0; display: flex; gap: 12px; padding: 12px 12px 0; }
.zk-stage { flex: 1; min-width: 0; min-height: 0; display: grid; gap: 10px; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); grid-auto-rows: 1fr;
  &.has-spot { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) 112px; }
  &__strip { display: flex; gap: 8px; overflow-x: auto; > * { flex: 0 0 auto; width: 170px; height: 100%; cursor: pointer; } }
}
@media (max-width: 700px) { .zk-stage:not(.has-spot) { grid-template-columns: repeat(min(var(--cols), 2), minmax(0, 1fr)); } .zk-stage.has-spot { grid-template-rows: minmax(0, 1fr) 88px; } .zk-stage__strip > * { width: 120px; } }

/* Panneaux latéraux */
.zk-panel-side { flex: none; width: 340px; display: flex; flex-direction: column; border-radius: var(--zk-radius); background: #fff; color: #1a1f1d; overflow: hidden;
  header { display: flex; align-items: center; justify-content: space-between; padding: 12px 8px 4px 18px; h2 { font-size: 1.05rem; font-weight: 600; } }
  &__note { margin: 0; padding: 0 18px 8px; font-size: 0.75rem; color: #6b7570; }
}
@media (max-width: 800px) { .zk-panel-side { position: fixed; inset: 0 0 76px 0; width: auto; z-index: 20; border-radius: 0; } }
.zk-chat { flex: 1; overflow-y: auto; padding: 8px 18px; display: flex; flex-direction: column; gap: 10px;
  &__empty { color: #6b7570; font-size: 0.85rem; }
  &__msg { display: flex; flex-direction: column; font-size: 0.9rem; strong { font-size: 0.78rem; color: #4a5550; } span { word-break: break-word; } &.mine strong { color: #0b6e4f; } }
  &__form { display: flex; gap: 6px; padding: 10px; border-top: 1px solid #e4e8e6; input { flex: 1; min-width: 0; border: 0; background: #f0f3f1; border-radius: var(--zk-radius); padding: 0 14px; height: 40px; outline: none; font-size: 0.9rem; &:focus { box-shadow: 0 0 0 2px #0b6e4f; } } .zk-icon { color: #0b6e4f; } }
}
.zk-invite { padding: 8px 18px 12px; font-size: 0.85rem; color: #4a5550; &__btn { display: inline-flex; align-items: center; gap: 8px; border: 1px solid #cfd8d4; background: #f6f8f7; border-radius: 8px; padding: 8px 12px; font-family: ui-monospace, monospace; cursor: pointer; color: #1a1f1d; &:hover { background: #eef2f0; } } }
.zk-inv { padding: 0 18px 16px; border-top: 1px solid #e4e8e6; h3 { margin: 14px 0 6px; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7570; } ul { list-style: none; margin: 0; padding: 0; li { display: flex; align-items: center; gap: 10px; padding: 6px 0; } } &__err { color: #b3261e; font-size: 0.8rem; margin: 0 0 6px; } &__btn { display: inline-flex; align-items: center; gap: 5px; border: 1px solid #cfd8d4; background: #f6f8f7; border-radius: var(--zk-radius); padding: 3px 11px; font-size: 0.8rem; cursor: pointer; color: #0b6e4f; &:hover:not(:disabled) { background: #eaf5ef; } &:disabled { opacity: 0.5; } } }
.zk-host { display: grid; gap: 4px; padding: 8px 12px 12px; margin: 0 6px 8px; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), 0.05); &__wait { padding-bottom: 8px; margin-bottom: 4px; border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.1); } &__row { display: flex; align-items: center; gap: 8px; padding: 4px 0; } }
.zk-people { list-style: none; margin: 0; padding: 4px 12px 16px; overflow-y: auto; li { display: flex; align-items: center; gap: 10px; padding: 8px 6px; } &__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; small { opacity: 0.6; } } }

/* Barre de commandes */
.zk-bar { flex: none; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 12px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
  &__info { display: flex; gap: 10px; font-size: 0.9rem; opacity: 0.85; min-width: 0; }
  &__sep { opacity: 0.4; }
  &__code { font-family: ui-monospace, monospace; letter-spacing: 0.04em; overflow: hidden; text-overflow: ellipsis; }
  &__main { display: flex; align-items: center; justify-content: center; gap: 10px; }
  &__side { display: flex; justify-content: flex-end; gap: 4px; }
}
@media (max-width: 800px) { .zk-bar { grid-template-columns: 1fr; &__info { display: none; } &__side { position: absolute; right: 8px; top: -50px; } } .zk-hide-m { display: none; } .zk-bar__main { gap: 8px; flex-wrap: wrap; } }
.zk-menu { min-width: 220px; }
.zk-emojis { display: flex; gap: 2px; padding: 6px; background: #fff; border-radius: var(--zk-radius); button { width: 42px; height: 42px; font-size: 1.5rem; border: 0; background: transparent; border-radius: 8px; cursor: pointer; &:hover { background: #eef2f0; } } }

/* Réunion planifiée, enregistrement, salles de groupe */
.zk-lobby__when { margin: 14px 0 0; display: flex; align-items: center; gap: 8px; opacity: 0.9; }
.zk-lobby__desc { margin: 8px 0 0; font-size: 0.9rem; opacity: 0.75; white-space: pre-line; }
.zk-lobby__rec { margin: 14px 0 0; display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: var(--zk-radius); background: rgba(229, 72, 77, 0.16); color: #ffd9da; font-size: 0.85rem; .v-icon { color: #ff6b70; margin-top: 1px; } }
.zk-lobby__hint { margin: 14px 0 0; font-size: 0.82rem; opacity: 0.6; }
.zk-rec { display: inline-flex; align-items: center; gap: 6px; color: #ff8a8e; font-weight: 700; font-size: 0.8rem; letter-spacing: 0.04em; i { width: 9px; height: 9px; border-radius: 50%; background: #e5484d; animation: zk-blink 1.4s ease-in-out infinite; } }
@keyframes zk-blink { 50% { opacity: 0.25; } }
.zk-round.is-rec { background: #e5484d; color: #fff; }
.zk-round:disabled { opacity: 0.45; cursor: default; }
.zk-roombar { position: absolute; z-index: 9; top: 12px; left: 12px; display: inline-flex; align-items: center; gap: 12px; padding: 6px 8px 6px 14px; border-radius: var(--zk-radius); background: #0b6e4f; color: #fff; font-size: 0.85rem; font-weight: 600; button { border: 0; border-radius: var(--zk-radius); padding: 4px 12px; background: rgba(255, 255, 255, 0.18); color: #fff; cursor: pointer; font-size: 0.8rem; &:hover { background: rgba(255, 255, 255, 0.28); } } &__t { display: inline-flex; align-items: center; gap: 4px; font-weight: 500; font-variant-numeric: tabular-nums; } }
.zk-prompt { position: absolute; z-index: 15; right: 16px; bottom: 100px; width: min(340px, calc(100% - 32px)); padding: 16px 18px; border-radius: var(--zk-radius); background: #fff; color: #1a1f1d; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35); h3 { margin: 0 0 6px; font-size: 1rem; } p { margin: 0 0 12px; font-size: 0.9rem; } &__list { display: flex; flex-wrap: wrap; gap: 6px; } }

/* Bannières et réactions */
.zk-banner { position: absolute; z-index: 10; top: 12px; left: 50%; transform: translateX(-50%); display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: var(--zk-radius); background: #f2b13c; color: #2a1d00; font-size: 0.85rem; border: 0; &--action { background: #3ccf91; color: #06281a; cursor: pointer; font-weight: 600; } &--warn { background: #ffd7d2; color: #5b1008; cursor: pointer; } }
.zk-banner--2 { top: 56px; }
.zk-banner--msg { background: #fff; color: #1a1f1d; cursor: pointer; top: 56px; max-width: min(560px, 92%); }
.zk-reactions { position: absolute; inset: 0 0 90px 0; pointer-events: none; overflow: hidden; span { position: absolute; bottom: 0; display: flex; flex-direction: column; align-items: center; animation: zk-rise 3.2s ease-out forwards; b { font-size: 2.2rem; font-weight: 400; } small { font-size: 0.7rem; background: rgba(0, 0, 0, 0.55); padding: 1px 7px; border-radius: 8px; } } }
@keyframes zk-rise { 0% { transform: translateY(0) scale(0.6); opacity: 0; } 15% { opacity: 1; transform: translateY(-40px) scale(1); } 100% { transform: translateY(-46vh); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .zk-reactions span { animation-duration: 0.01s; } }
</style>
