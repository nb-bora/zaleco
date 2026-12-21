import type { Room, RemoteTrack, LocalTrack, Track, Participant } from 'livekit-client'

// Salle d'appel : encapsule livekit-client (chargé à la demande, ~500 Ko) et expose un état réactif simple.
// Le média passe directement entre les participants et le serveur LiveKit ; ZALEKO ne fournit que le jeton d'accès.
// NB : ce n'est pas du chiffrement de bout en bout — le serveur média relaie les flux (chiffrés en transit, DTLS-SRTP).

export interface CallPerson {
  id: string
  name: string
  isLocal: boolean
  mic: boolean
  cam: boolean
  screen: boolean
  speaking: boolean
  hand: boolean
  quality: 'excellent' | 'good' | 'poor' | 'lost' | 'unknown'
  camTrack: Track | null
  screenTrack: Track | null
  /** Piste micro (sert à l'enregistreur pour mixer l'audio). */
  micTrack: Track | null
}
export interface CallChatMessage { id: string, from: string, name: string, text: string, at: number, mine: boolean }
export interface CallReaction { id: number, emoji: string, name: string, left: number }
export type CallPhase = 'idle' | 'connecting' | 'in' | 'ended' | 'error'
export interface JoinInfo { url: string, token: string, call: { id: string, code: string, title: string | null, conversationId: string | null }, me: { id: string, name: string, host: boolean }, breakout?: { id: string, name: string } }

const enc = new TextEncoder()
const dec = new TextDecoder()

export function useCallRoom() {
  const phase = ref<CallPhase>('idle')
  const error = ref<string | null>(null)
  const people = shallowRef<CallPerson[]>([])
  const chat = ref<CallChatMessage[]>([])
  const unreadChat = ref(0)
  const reactions = ref<CallReaction[]>([])
  const reconnecting = ref(false)
  const needsAudioStart = ref(false)
  const sharing = ref(false)
  const micOn = ref(false)
  const camOn = ref(false)
  const handUp = ref(false)
  const chatOpen = ref(false)
  const devices = reactive<{ mics: MediaDeviceInfo[], cams: MediaDeviceInfo[], speakers: MediaDeviceInfo[] }>({ mics: [], cams: [], speakers: [] })
  const audioHost = ref<HTMLElement | null>(null)

  let room: Room | null = null
  let switching = false
  const roomLabel = ref<string | null>(null)
  let lk: typeof import('livekit-client') | null = null
  let wake: WakeLockSentinel | null = null
  let reactionSeq = 0

  const quality = (q: string): CallPerson['quality'] => (['excellent', 'good', 'poor', 'lost'].includes(q) ? q as CallPerson['quality'] : 'unknown')

  function view(p: Participant, local: boolean): CallPerson {
    const L = lk!
    const cam = p.getTrackPublication(L.Track.Source.Camera)
    const scr = p.getTrackPublication(L.Track.Source.ScreenShare)
    const mic = p.getTrackPublication(L.Track.Source.Microphone)
    return {
      id: p.identity,
      name: p.name || 'Participant',
      isLocal: local,
      mic: p.isMicrophoneEnabled,
      cam: !!cam?.track && !cam.isMuted,
      screen: !!scr?.track,
      speaking: p.isSpeaking,
      hand: p.attributes?.hand === '1',
      quality: quality(String(p.connectionQuality)),
      camTrack: cam?.track && !cam.isMuted ? cam.track : null,
      screenTrack: scr?.track ?? null,
      micTrack: mic?.track && !mic.isMuted ? mic.track : null,
    }
  }

  function sync() {
    if (!room || !lk) return
    const list = [view(room.localParticipant, true), ...Array.from(room.remoteParticipants.values()).map(p => view(p, false))]
    people.value = list
    micOn.value = room.localParticipant.isMicrophoneEnabled
    camOn.value = room.localParticipant.isCameraEnabled
    sharing.value = room.localParticipant.isScreenShareEnabled
    handUp.value = room.localParticipant.attributes?.hand === '1'
  }

  async function refreshDevices() {
    if (!lk || !import.meta.client) return
    const get = (k: MediaDeviceKind) => lk!.Room.getLocalDevices(k, false).catch(() => [] as MediaDeviceInfo[])
    const [mics, cams, speakers] = await Promise.all([get('audioinput'), get('videoinput'), get('audiooutput')])
    devices.mics = mics
    devices.cams = cams
    devices.speakers = speakers
  }

  async function join(info: JoinInfo, opts: { mic: boolean, cam: boolean, micId?: string, camId?: string }) {
    phase.value = 'connecting'
    error.value = null
    try {
      lk = await import('livekit-client')
      const L = lk
      room = new L.Room({
        adaptiveStream: true, // ne reçoit que la résolution réellement affichée (économise la bande passante)
        dynacast: true, // n'envoie que les couches vidéo que quelqu'un regarde
        audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: opts.micId },
        videoCaptureDefaults: { resolution: L.VideoPresets.h720.resolution, deviceId: opts.camId },
        publishDefaults: { simulcast: true, videoSimulcastLayers: [L.VideoPresets.h180, L.VideoPresets.h360], dtx: true, red: true },
      })
      const E = L.RoomEvent
      for (const ev of [E.ParticipantConnected, E.ParticipantDisconnected, E.TrackSubscribed, E.TrackUnsubscribed, E.TrackMuted, E.TrackUnmuted,
        E.LocalTrackPublished, E.LocalTrackUnpublished, E.ActiveSpeakersChanged, E.ParticipantAttributesChanged, E.ConnectionQualityChanged, E.ParticipantNameChanged]) {
        room.on(ev as any, sync)
      }
      room.on(E.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind === L.Track.Kind.Audio && audioHost.value) audioHost.value.appendChild(track.attach())
      })
      room.on(E.TrackUnsubscribed, (track: RemoteTrack) => { track.detach().forEach(el => el.remove()) })
      room.on(E.AudioPlaybackStatusChanged, () => { needsAudioStart.value = !room!.canPlaybackAudio })
      room.on(E.Reconnecting, () => { reconnecting.value = true })
      room.on(E.Reconnected, () => { reconnecting.value = false; sync() })
      room.on(E.MediaDevicesChanged, refreshDevices)
      room.on(E.MediaDevicesError, (e: Error) => { error.value = deviceErrorMessage(e) })
      room.on(E.Disconnected, (reason) => {
        if (!switching && (phase.value === 'in' || phase.value === 'connecting')) {
          phase.value = reason === L.DisconnectReason.CLIENT_INITIATED ? 'idle' : 'ended'
          if (reason === L.DisconnectReason.ROOM_DELETED) error.value = 'La réunion a été terminée par l\'organisateur.'
          else if (reason === L.DisconnectReason.PARTICIPANT_REMOVED) error.value = 'Vous avez été retiré de la réunion.'
          else if (reason === L.DisconnectReason.DUPLICATE_IDENTITY) error.value = 'Vous avez rejoint la réunion depuis un autre appareil ou onglet.'
        }
        releaseWake()
      })
      room.on(E.DataReceived, (payload: Uint8Array, from?: Participant, _k?: unknown, topic?: string) => {
        let data: any
        try { data = JSON.parse(dec.decode(payload)) } catch { return }
        if (topic === 'chat' && typeof data.text === 'string') {
          chat.value.push({ id: String(data.id ?? Math.random()), from: from?.identity ?? '', name: from?.name ?? 'Participant', text: data.text.slice(0, 2000), at: Date.now(), mine: false })
          if (!chatOpen.value) unreadChat.value++
        } else if (topic === 'react' && typeof data.emoji === 'string' && REACTIONS.includes(data.emoji)) {
          pushReaction(data.emoji, from?.name ?? 'Participant')
        }
      })

      await room.connect(info.url, info.token)
      phase.value = 'in'
      sync()
      await refreshDevices()
      needsAudioStart.value = !room.canPlaybackAudio
      // Publication après la connexion : un refus de caméra/micro ne doit pas empêcher d'entrer dans la réunion.
      if (opts.mic) await room.localParticipant.setMicrophoneEnabled(true).catch(e => { error.value = deviceErrorMessage(e) })
      if (opts.cam) await room.localParticipant.setCameraEnabled(true).catch(e => { error.value = deviceErrorMessage(e) })
      sync()
      await keepAwake()
    } catch (e) {
      phase.value = 'error'
      error.value = (e as Error)?.message?.includes('permission') ? 'Autorisez le micro et la caméra pour participer.' : 'Connexion à la réunion impossible. Vérifiez votre réseau puis réessayez.'
      room?.disconnect()
    }
  }

  /**
   * Change de salle LiveKit (salle de groupe ↔ salle principale) en gardant la même interface : on ferme la connexion
   * en cours sans passer par l'écran « vous avez quitté », puis on rejoint l'autre salle avec micro/caméra dans le même état.
   */
  async function switchTo(info: JoinInfo) {
    if (switching) return
    switching = true
    const mic = micOn.value
    const cam = camOn.value
    try {
      const old = room
      room = null
      old?.removeAllListeners()
      await old?.disconnect()
      chat.value = []
      people.value = []
      await join(info, { mic, cam })
      roomLabel.value = info.breakout?.name ?? null
    } finally {
      switching = false
    }
  }

  async function keepAwake() {
    try { wake = await (navigator as any).wakeLock?.request('screen') } catch { /* non supporté ou refusé : sans importance */ }
  }
  function releaseWake() { wake?.release().catch(() => {}); wake = null }
  if (import.meta.client) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && phase.value === 'in') void keepAwake() })

  const wrap = async (fn: () => Promise<unknown>) => { try { await fn() } catch (e) { error.value = deviceErrorMessage(e as Error) } sync() }
  const toggleMic = () => wrap(() => room!.localParticipant.setMicrophoneEnabled(!room!.localParticipant.isMicrophoneEnabled))
  const toggleCam = () => wrap(() => room!.localParticipant.setCameraEnabled(!room!.localParticipant.isCameraEnabled))
  const toggleShare = () => wrap(() => room!.localParticipant.setScreenShareEnabled(!room!.localParticipant.isScreenShareEnabled, { audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' } as any))
  const toggleHand = () => wrap(() => room!.localParticipant.setAttributes({ hand: handUp.value ? '0' : '1' }))
  const switchDevice = (kind: MediaDeviceKind, id: string) => wrap(() => room!.switchActiveDevice(kind, id))
  const startAudio = () => room?.startAudio().then(() => { needsAudioStart.value = false })

  function pushReaction(emoji: string, name: string) {
    const r = { id: ++reactionSeq, emoji, name, left: 10 + Math.random() * 80 }
    reactions.value.push(r)
    setTimeout(() => { reactions.value = reactions.value.filter(x => x.id !== r.id) }, 3200)
  }
  const publish = (topic: string, body: unknown) => room!.localParticipant.publishData(enc.encode(JSON.stringify(body)), { reliable: true, topic })
  async function react(emoji: string) {
    if (!REACTIONS.includes(emoji)) return
    pushReaction(emoji, 'Vous')
    await publish('react', { emoji }).catch(() => {})
  }
  async function send(text: string) {
    const t = text.trim().slice(0, 2000)
    if (!t || !room) return
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    chat.value.push({ id, from: room.localParticipant.identity, name: 'Vous', text: t, at: Date.now(), mine: true })
    await publish('chat', { id, text: t }).catch(() => { error.value = 'Message non envoyé : connexion instable.' })
  }
  function openChat(v: boolean) { chatOpen.value = v; if (v) unreadChat.value = 0 }

  function leave() { releaseWake(); phase.value = 'idle'; room?.disconnect(); room = null }
  onBeforeUnmount(leave)

  return {
    phase, error, people, chat, unreadChat, reactions, reconnecting, needsAudioStart, sharing, micOn, camOn, handUp, chatOpen, devices, audioHost,
    join, switchTo, roomLabel, leave, toggleMic, toggleCam, toggleShare, toggleHand, switchDevice, startAudio, react, send, openChat, refreshDevices,
  }
}

export const REACTIONS = ['👍', '👏', '❤️', '😂', '😮', '🎉']

export function deviceErrorMessage(e: Error) {
  const n = (e as any)?.name ?? ''
  if (n === 'NotAllowedError' || /permission|denied/i.test(e?.message ?? '')) return 'Accès refusé. Autorisez le micro, la caméra ou le partage dans la barre d\'adresse du navigateur.'
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Aucun périphérique trouvé (micro ou caméra).'
  if (n === 'NotReadableError') return 'Ce périphérique est utilisé par une autre application.'
  return 'Impossible d\'utiliser ce périphérique.'
}
