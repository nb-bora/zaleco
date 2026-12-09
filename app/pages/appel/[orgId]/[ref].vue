<script setup lang="ts">
import {
  mdiMicrophone, mdiMicrophoneOff, mdiVideo, mdiVideoOff, mdiMonitorShare, mdiHandBackRight, mdiEmoticonOutline,
  mdiMessageTextOutline, mdiAccountGroupOutline, mdiPhoneHangup, mdiChevronUp, mdiContentCopy, mdiClose, mdiSend,
  mdiVolumeHigh, mdiAlertCircleOutline, mdiLockOutline, mdiCheck, mdiArrowLeft, mdiWifiAlert, mdiEmailFastOutline,
} from '@mdi/js'

definePageMeta({ layout: 'call' })

const route = useRoute()
const orgId = String(route.params.orgId)
const ref_ = String(route.params.ref)
const room = useCallRoom()
useHead({ title: 'Réunion · ZALEKO', meta: [{ name: 'referrer', content: 'no-referrer' }] })

// ---------------------------------------------------------------- aperçu (salle d'attente)
interface Preview { call: { id: string, code: string, title: string | null, conversationId: string | null }, inside: string[] }
const preview = ref<Preview | null>(null)
const previewError = ref<{ status: number, message: string } | null>(null)
const secure = import.meta.client ? window.isSecureContext && !!navigator.mediaDevices : true

async function loadPreview() {
  previewError.value = null
  try {
    preview.value = await api<Preview>(`/api/orgs/${orgId}/calls/${ref_}`)
  } catch (e) {
    previewError.value = { status: statusOf(e) ?? 0, message: errorMessage(e) }
  }
}

const lobby = reactive({ mic: true, cam: true, micId: '' as string, camId: '' as string, stream: null as MediaStream | null, denied: false, level: 0 })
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

async function startPreview() {
  if (!secure) return
  stopPreview()
  const want = { audio: lobby.micId ? { deviceId: { exact: lobby.micId } } : true, video: lobby.camId ? { deviceId: { exact: lobby.camId } } : { width: { ideal: 1280 }, height: { ideal: 720 } } }
  let s: MediaStream | null = null
  try { s = await navigator.mediaDevices.getUserMedia(want) } catch {
    // Un seul des deux périphériques manque ou est refusé : on tente chacun séparément.
    const [a, v] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ audio: want.audio }).catch(() => null),
      navigator.mediaDevices.getUserMedia({ video: want.video }).catch(() => null),
    ])
    s = a || v ? new MediaStream([...(a?.getTracks() ?? []), ...(v?.getTracks() ?? [])]) : null
  }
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
  const tracks = kind === 'mic' ? lobby.stream?.getAudioTracks() : lobby.stream?.getVideoTracks()
  tracks?.forEach(t => (t.enabled = lobby[kind]))
}

// ---------------------------------------------------------------- entrée
const joining = ref(false)
const joinInfo = ref<JoinInfo | null>(null)
const startedAt = ref(0)

async function join() {
  if (joining.value) return
  joining.value = true
  try {
    const info = await api<JoinInfo>(`/api/orgs/${orgId}/calls/${ref_}/token`, { method: 'POST' })
    joinInfo.value = info
    const mic = lobby.mic && !!lobby.stream?.getAudioTracks().length
    const cam = lobby.cam && !!lobby.stream?.getVideoTracks().length
    stopPreview() // libère les périphériques avant que LiveKit les rouvre
    startedAt.value = Date.now()
    await room.join(info, { mic, cam, micId: lobby.micId || undefined, camId: lobby.camId || undefined })
  } catch (e) {
    previewError.value = { status: statusOf(e) ?? 0, message: errorMessage(e) }
  } finally {
    joining.value = false
  }
}

onMounted(async () => {
  await loadPreview()
  if (!previewError.value) await startPreview()
})
onBeforeUnmount(stopPreview)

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

const panel = ref<'chat' | 'people' | null>(null)
function openPanel(p: 'chat' | 'people') {
  panel.value = panel.value === p ? null : p
  room.openChat(panel.value === 'chat')
  if (panel.value === 'people') loadMembers()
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
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => (now.value = Date.now()), 1000) })
onBeforeUnmount(() => clearInterval(timer))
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
const back = computed(() => (preview.value?.call.conversationId ? `/discussions/${preview.value.call.conversationId}` : '/'))
async function leave() {
  room.leave()
  await navigateTo(back.value)
}
async function endForAll() {
  if (!joinInfo.value) return
  try { await api(`/api/orgs/${orgId}/calls/${joinInfo.value.call.id}/end`, { method: 'POST' }) } catch { /* la sortie reste possible */ }
  await leave()
}
async function rejoin() {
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
      <h1 class="zk-center__title">{{ previewError.status === 410 ? 'Réunion terminée' : previewError.status === 404 ? 'Réunion introuvable' : 'Impossible de rejoindre' }}</h1>
      <p class="zk-center__text">{{ previewError.message }}</p>
      <div class="d-flex ga-3 mt-6"><v-btn color="primary" to="/">Retour à l'accueil</v-btn><v-btn v-if="previewError.status >= 500 || !previewError.status" variant="tonal" @click="loadPreview">Réessayer</v-btn></div>
    </section>

    <!-- SALLE D'ATTENTE -->
    <section v-else-if="room.phase.value === 'idle' && preview" class="zk-lobby">
      <div class="zk-lobby__media">
        <div class="zk-lobby__video">
          <video v-show="lobby.stream?.getVideoTracks().length && lobby.cam" ref="lobbyVideo" autoplay playsinline muted />
          <div v-if="!lobby.stream?.getVideoTracks().length || !lobby.cam" class="zk-lobby__off">
            <template v-if="!secure"><v-icon :icon="mdiLockOutline" size="30" /><p>La caméra et le micro exigent une connexion sécurisée (HTTPS, ou localhost).</p></template>
            <template v-else-if="lobby.denied"><v-icon :icon="mdiVideoOff" size="30" /><p>Caméra et micro non autorisés. Autorisez-les dans la barre d'adresse, puis rechargez.</p></template>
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
        <p class="zk-lobby__inside">{{ insideText }}</p>
        <v-btn color="primary" size="x-large" class="zk-cta mt-6" :loading="joining" @click="join">Participer</v-btn>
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

        <aside v-if="panel" class="zk-panel-side" :aria-label="panel === 'chat' ? 'Discussion de la réunion' : 'Participants'">
          <header><h2>{{ panel === 'chat' ? 'Discussion' : `Participants (${people.length})` }}</h2><button type="button" class="zk-icon" aria-label="Fermer" @click="panel = null; room.openChat(false)"><v-icon :icon="mdiClose" size="20" /></button></header>
          <template v-if="panel === 'chat'">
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
            <ul class="zk-people">
              <li v-for="p in people" :key="p.id">
                <UserAvatar :id="p.id" :name="p.name" :size="34" />
                <span class="zk-people__name">{{ p.name }}<small v-if="p.isLocal"> (vous)</small></span>
                <v-icon v-if="p.hand" :icon="mdiHandBackRight" size="16" color="warning" />
                <v-icon :icon="p.mic ? mdiMicrophone : mdiMicrophoneOff" size="16" :class="{ 'text-error': !p.mic }" />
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
        <div class="zk-bar__info"><span class="zk-tabular">{{ elapsed }}</span><span class="zk-bar__sep">|</span><span class="zk-bar__code">{{ joinInfo?.call.code }}</span></div>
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
          <button type="button" class="zk-round zk-round--ghost" :class="{ active: panel === 'people' }" aria-label="Participants" @click="openPanel('people')"><v-icon :icon="mdiAccountGroupOutline" /><small>{{ people.length }}</small></button>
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
  &__video { position: relative; aspect-ratio: 16 / 10; border-radius: 18px; overflow: hidden; background: #1a2420; video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); } }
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
.zk-round { position: relative; display: inline-grid; place-items: center; width: 48px; height: 48px; border-radius: 50%; border: 0; cursor: pointer; color: #fff; background: #2b3833; transition: background 120ms, transform 120ms; flex: none;
  &:hover { background: #374742; } &:active { transform: scale(0.95); }
  &:focus-visible { outline: 2px solid #3ccf91; outline-offset: 2px; }
  &.off { background: #c0392b; &:hover { background: #d44a3a; } }
  &.active { background: #3ccf91; color: #06281a; }
  &--leave { background: #c0392b; width: 60px; border-radius: 26px; &:hover { background: #d44a3a; } }
  &--ghost { background: transparent; small { position: absolute; right: 2px; bottom: 2px; font-size: 0.65rem; background: #2b3833; border-radius: 8px; padding: 0 5px; } }
}
.zk-split { display: inline-flex; align-items: center; background: #2b3833; border-radius: 26px; .zk-round { background: transparent; &.off { background: #c0392b; } } }
.zk-chev { width: 26px; height: 48px; display: grid; place-items: center; border: 0; background: transparent; color: #fff; cursor: pointer; border-radius: 0 26px 26px 0; &:hover { background: rgba(255, 255, 255, 0.08); } }
.zk-icon { display: inline-grid; place-items: center; width: 36px; height: 36px; border: 0; border-radius: 50%; background: transparent; color: inherit; cursor: pointer; &:hover:not(:disabled) { background: rgba(255, 255, 255, 0.1); } &:disabled { opacity: 0.4; cursor: default; } }
.zk-dot { position: absolute; top: 8px; right: 8px; width: 9px; height: 9px; border-radius: 50%; background: #3ccf91; }

/* Scène */
.zk-call__body { flex: 1; min-height: 0; display: flex; gap: 12px; padding: 12px 12px 0; }
.zk-stage { flex: 1; min-width: 0; min-height: 0; display: grid; gap: 10px; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); grid-auto-rows: 1fr;
  &.has-spot { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) 112px; }
  &__strip { display: flex; gap: 8px; overflow-x: auto; > * { flex: 0 0 auto; width: 170px; height: 100%; cursor: pointer; } }
}
@media (max-width: 700px) { .zk-stage:not(.has-spot) { grid-template-columns: repeat(min(var(--cols), 2), minmax(0, 1fr)); } .zk-stage.has-spot { grid-template-rows: minmax(0, 1fr) 88px; } .zk-stage__strip > * { width: 120px; } }

/* Panneaux latéraux */
.zk-panel-side { flex: none; width: 340px; display: flex; flex-direction: column; border-radius: 14px; background: #fff; color: #1a1f1d; overflow: hidden;
  header { display: flex; align-items: center; justify-content: space-between; padding: 12px 8px 4px 18px; h2 { font-size: 1.05rem; font-weight: 600; } }
  &__note { margin: 0; padding: 0 18px 8px; font-size: 0.75rem; color: #6b7570; }
}
@media (max-width: 800px) { .zk-panel-side { position: fixed; inset: 0 0 76px 0; width: auto; z-index: 20; border-radius: 0; } }
.zk-chat { flex: 1; overflow-y: auto; padding: 8px 18px; display: flex; flex-direction: column; gap: 10px;
  &__empty { color: #6b7570; font-size: 0.85rem; }
  &__msg { display: flex; flex-direction: column; font-size: 0.9rem; strong { font-size: 0.78rem; color: #4a5550; } span { word-break: break-word; } &.mine strong { color: #0b6e4f; } }
  &__form { display: flex; gap: 6px; padding: 10px; border-top: 1px solid #e4e8e6; input { flex: 1; min-width: 0; border: 0; background: #f0f3f1; border-radius: 20px; padding: 0 14px; height: 40px; outline: none; font-size: 0.9rem; &:focus { box-shadow: 0 0 0 2px #0b6e4f; } } .zk-icon { color: #0b6e4f; } }
}
.zk-invite { padding: 8px 18px 12px; font-size: 0.85rem; color: #4a5550; &__btn { display: inline-flex; align-items: center; gap: 8px; border: 1px solid #cfd8d4; background: #f6f8f7; border-radius: 8px; padding: 8px 12px; font-family: ui-monospace, monospace; cursor: pointer; color: #1a1f1d; &:hover { background: #eef2f0; } } }
.zk-inv { padding: 0 18px 16px; border-top: 1px solid #e4e8e6; h3 { margin: 14px 0 6px; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7570; } ul { list-style: none; margin: 0; padding: 0; li { display: flex; align-items: center; gap: 10px; padding: 6px 0; } } &__err { color: #b3261e; font-size: 0.8rem; margin: 0 0 6px; } &__btn { display: inline-flex; align-items: center; gap: 5px; border: 1px solid #cfd8d4; background: #f6f8f7; border-radius: 16px; padding: 3px 11px; font-size: 0.8rem; cursor: pointer; color: #0b6e4f; &:hover:not(:disabled) { background: #eaf5ef; } &:disabled { opacity: 0.5; } } }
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
.zk-emojis { display: flex; gap: 2px; padding: 6px; background: #fff; border-radius: 12px; button { width: 42px; height: 42px; font-size: 1.5rem; border: 0; background: transparent; border-radius: 8px; cursor: pointer; &:hover { background: #eef2f0; } } }

/* Bannières et réactions */
.zk-banner { position: absolute; z-index: 10; top: 12px; left: 50%; transform: translateX(-50%); display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 10px; background: #f2b13c; color: #2a1d00; font-size: 0.85rem; border: 0; &--action { background: #3ccf91; color: #06281a; cursor: pointer; font-weight: 600; } &--warn { background: #ffd7d2; color: #5b1008; cursor: pointer; } }
.zk-reactions { position: absolute; inset: 0 0 90px 0; pointer-events: none; overflow: hidden; span { position: absolute; bottom: 0; display: flex; flex-direction: column; align-items: center; animation: zk-rise 3.2s ease-out forwards; b { font-size: 2.2rem; font-weight: 400; } small { font-size: 0.7rem; background: rgba(0, 0, 0, 0.55); padding: 1px 7px; border-radius: 8px; } } }
@keyframes zk-rise { 0% { transform: translateY(0) scale(0.6); opacity: 0; } 15% { opacity: 1; transform: translateY(-40px) scale(1); } 100% { transform: translateY(-46vh); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .zk-reactions span { animation-duration: 0.01s; } }
</style>
