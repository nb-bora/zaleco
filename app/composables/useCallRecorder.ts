import type { CallPerson } from './useCallRoom'

// Enregistreur de réunion (organisateur uniquement). Le montage est fait dans le navigateur de l'organisateur :
//   - image : une toile 1280×720 où l'on dessine la grille des participants (ou le partage d'écran + vignettes) ;
//   - son   : tous les micros mixés par WebAudio ;
//   - encodage : MediaRecorder (WebM VP9/VP8 + Opus), un morceau toutes les 5 s, envoyé au serveur au fil de l'eau.
// Si l'onglet de l'organisateur se ferme, il reste l'enregistrement jusqu'au dernier morceau envoyé (le serveur le clôt seul).
// Un minuteur dans un Worker évite le ralentissement des minuteurs d'un onglet en arrière-plan.

const W = 1280
const H = 720
const FPS = 15
const SLICE_MS = 5000
const MAX_QUEUE = 24 // ~2 min de morceaux en attente : au-delà, on arrête plutôt que de saturer la mémoire

export type RecorderState = 'idle' | 'starting' | 'recording' | 'stopping'

function pickMime() {
  for (const m of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']) if (MediaRecorder.isTypeSupported(m)) return m
  return ''
}

export function recordingSupported() {
  return import.meta.client && typeof MediaRecorder !== 'undefined' && !!pickMime() && typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype
}

export function useCallRecorder(opts: { orgId: string, callId: () => string | undefined, people: () => CallPerson[] }) {
  const state = ref<RecorderState>('idle')
  const error = ref<string | null>(null)
  const startedAt = ref(0)
  const pending = ref(0) // morceaux pas encore envoyés
  const recId = ref<string | null>(null)

  let canvas: HTMLCanvasElement | null = null
  let ctx2d: CanvasRenderingContext2D | null = null
  let rec: MediaRecorder | null = null
  let worker: Worker | null = null
  let actx: AudioContext | null = null
  let dest: MediaStreamAudioDestinationNode | null = null
  const sources = new Map<string, { node: MediaStreamAudioSourceNode, track: MediaStreamTrack }>()
  const videos = new Map<string, { el: HTMLVideoElement, track: Track_ }>()
  type Track_ = NonNullable<CallPerson['camTrack']>

  let queue: { n: number, blob: Blob }[] = []
  let nextN = 0
  let uploading = false
  let failed = false
  const base = () => `/api/orgs/${opts.orgId}/calls/${opts.callId()}/recordings`

  // ---------------------------------------------------------------- image
  function videoFor(key: string, track: Track_) {
    const cur = videos.get(key)
    if (cur && cur.track === track) return cur.el
    if (cur) { cur.track.detach(cur.el); cur.el.remove() }
    const el = document.createElement('video')
    el.muted = true
    el.playsInline = true
    track.attach(el)
    el.play().catch(() => {})
    videos.set(key, { el, track })
    return el
  }

  function cover(c: CanvasRenderingContext2D, v: HTMLVideoElement, x: number, y: number, w: number, h: number, contain = false) {
    const vw = v.videoWidth
    const vh = v.videoHeight
    if (!vw || !vh) return false
    const k = contain ? Math.min(w / vw, h / vh) : Math.max(w / vw, h / vh)
    const dw = vw * k
    const dh = vh * k
    c.save()
    c.beginPath()
    c.rect(x, y, w, h)
    c.clip()
    c.drawImage(v, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
    c.restore()
    return true
  }

  function tile(c: CanvasRenderingContext2D, p: CallPerson, x: number, y: number, w: number, h: number, source: 'cam' | 'screen') {
    c.fillStyle = '#1a2420'
    c.fillRect(x, y, w, h)
    const track = source === 'screen' ? p.screenTrack : p.camTrack
    const drawn = track ? cover(c, videoFor(`${p.id}:${source}`, track), x, y, w, h, source === 'screen') : false
    if (!drawn) {
      const r = Math.min(w, h) * 0.2
      c.fillStyle = '#2f6b55'
      c.beginPath(); c.arc(x + w / 2, y + h / 2, r, 0, Math.PI * 2); c.fill()
      c.fillStyle = '#fff'
      c.font = `600 ${Math.round(r * 0.9)}px system-ui, sans-serif`
      c.textAlign = 'center'; c.textBaseline = 'middle'
      c.fillText((p.name.trim()[0] ?? '?').toUpperCase(), x + w / 2, y + h / 2 + 2)
    }
    // Étiquette du nom
    const label = source === 'screen' ? `${p.name} — écran` : p.name
    c.font = '500 15px system-ui, sans-serif'
    c.textAlign = 'left'; c.textBaseline = 'middle'
    const tw = Math.min(w - 16, c.measureText(label).width + 16)
    c.fillStyle = 'rgba(0,0,0,0.55)'
    c.fillRect(x + 8, y + h - 32, tw, 24)
    c.fillStyle = '#fff'
    c.fillText(label, x + 16, y + h - 20, tw - 12)
    if (p.speaking) { c.strokeStyle = '#3ccf91'; c.lineWidth = 3; c.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3) }
  }

  function draw() {
    const c = ctx2d
    if (!c) return
    const people = opts.people()
    c.fillStyle = '#0f1613'
    c.fillRect(0, 0, W, H)
    const sharer = people.find(p => p.screenTrack)
    const gap = 8
    if (sharer) {
      const stripH = 130
      tile(c, sharer, gap, gap, W - gap * 2, H - stripH - gap * 3, 'screen')
      const shown = people.slice(0, 6)
      const tw = (W - gap * (shown.length + 1)) / shown.length
      shown.forEach((p, i) => tile(c, p, gap + i * (tw + gap), H - stripH - gap, tw, stripH, 'cam'))
    } else if (people.length) {
      const n = people.length
      const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4
      const rows = Math.ceil(n / cols)
      const tw = (W - gap * (cols + 1)) / cols
      const th = (H - gap * (rows + 1)) / rows
      people.forEach((p, i) => tile(c, p, gap + (i % cols) * (tw + gap), gap + Math.floor(i / cols) * (th + gap), tw, th, 'cam'))
    }
    // Pastille « REC » incrustée : l'enregistrement est lui-même signalé comme tel.
    c.fillStyle = 'rgba(0,0,0,0.6)'
    c.fillRect(W - 78, 12, 66, 26)
    c.fillStyle = '#e5484d'
    c.beginPath(); c.arc(W - 62, 25, 6, 0, Math.PI * 2); c.fill()
    c.fillStyle = '#fff'
    c.font = '700 14px system-ui, sans-serif'
    c.textAlign = 'left'; c.textBaseline = 'middle'
    c.fillText('REC', W - 50, 26)
    syncAudio(people)
    // Libère les lecteurs vidéo des pistes disparues.
    const alive = new Set(people.flatMap(p => [p.camTrack && `${p.id}:cam`, p.screenTrack && `${p.id}:screen`]).filter(Boolean) as string[])
    for (const [k, v] of videos) if (!alive.has(k)) { v.track.detach(v.el); v.el.remove(); videos.delete(k) }
  }

  // ---------------------------------------------------------------- son
  function syncAudio(people: CallPerson[]) {
    if (!actx || !dest) return
    const want = new Map<string, MediaStreamTrack>()
    for (const p of people) { const t = p.micTrack?.mediaStreamTrack; if (t && t.readyState === 'live') want.set(p.id, t) }
    for (const [id, s] of sources) {
      if (want.get(id) !== s.track) { try { s.node.disconnect() } catch { /* déjà déconnecté */ } sources.delete(id) }
    }
    for (const [id, t] of want) {
      if (sources.has(id)) continue
      const node = actx.createMediaStreamSource(new MediaStream([t]))
      node.connect(dest)
      sources.set(id, { node, track: t })
    }
  }

  // ---------------------------------------------------------------- envoi
  async function pump() {
    if (uploading) return
    uploading = true
    try {
      while (queue.length) {
        const item = queue[0]!
        let ok = false
        for (let attempt = 0; attempt < 5 && !ok; attempt++) {
          try {
            await $fetch(`${base()}/${recId.value}/chunks/${item.n}`, { method: 'PUT', body: item.blob, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 60_000, retry: 0 })
            ok = true
          } catch (e) {
            const st = statusOf(e)
            if (st === 413) { fail('Limite de 1 Go atteinte : l\'enregistrement est arrêté, la partie déjà envoyée est conservée.'); return }
            if (st === 409 || st === 404 || st === 401 || st === 403) { fail('Le serveur a clos l\'enregistrement.'); return }
            await new Promise(r => setTimeout(r, 1000 * 2 ** attempt))
          }
        }
        if (!ok) { fail('Envoi de l\'enregistrement impossible (réseau). Il a été arrêté ; la partie envoyée est conservée.'); return }
        queue.shift()
        pending.value = queue.length
      }
    } finally {
      uploading = false
    }
  }

  function fail(message: string) {
    failed = true
    error.value = message
    queue = []
    pending.value = 0
    void stop(true)
  }

  // ---------------------------------------------------------------- cycle de vie
  async function start() {
    if (state.value !== 'idle') return
    error.value = null
    failed = false
    if (!recordingSupported()) { error.value = 'Votre navigateur ne sait pas enregistrer (utilisez Chrome, Edge ou Firefox récent).'; return }
    state.value = 'starting'
    try {
      const mime = pickMime()
      const r = await api<{ id: string, startedAt: string }>(base(), { method: 'POST', body: { mime: 'video/webm' } })
      recId.value = r.id
      nextN = 0
      queue = []
      canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      ctx2d = canvas.getContext('2d', { alpha: false })
      actx = new AudioContext()
      await actx.resume().catch(() => {})
      dest = actx.createMediaStreamDestination()
      draw()
      const stream = canvas.captureStream(FPS)
      dest.stream.getAudioTracks().forEach(t => stream.addTrack(t))
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 96_000 })
      rec.ondataavailable = (e) => {
        if (!e.data.size || failed) return
        if (queue.length >= MAX_QUEUE) { fail('Réseau trop lent pour envoyer l\'enregistrement : il est arrêté, la partie envoyée est conservée.'); return }
        queue.push({ n: nextN++, blob: e.data })
        pending.value = queue.length
        void pump()
      }
      rec.onerror = () => fail('Erreur d\'encodage de l\'enregistrement.')
      // Dessin à 15 images/s, piloté par un Worker (non bridé en arrière-plan).
      const src = 'let t;onmessage=e=>{clearInterval(t);if(e.data)t=setInterval(()=>postMessage(0),e.data)}'
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })))
      worker.onmessage = draw
      worker.postMessage(Math.round(1000 / FPS))
      rec.start(SLICE_MS)
      startedAt.value = Date.now()
      state.value = 'recording'
    } catch (e) {
      error.value = statusOf(e) === 409 ? 'Un enregistrement est déjà en cours dans cette réunion.' : errorMessage(e)
      cleanup()
      // Un enregistrement créé côté serveur mais jamais alimenté est clos par le serveur au bout de 2 min.
      state.value = 'idle'
    }
  }

  function cleanup() {
    worker?.postMessage(0)
    worker?.terminate()
    worker = null
    for (const v of videos.values()) { v.track.detach(v.el); v.el.remove() }
    videos.clear()
    for (const s of sources.values()) { try { s.node.disconnect() } catch { /* ignoré */ } }
    sources.clear()
    actx?.close().catch(() => {})
    actx = null
    dest = null
    canvas = null
    ctx2d = null
    rec = null
  }

  /** Arrête, envoie les derniers morceaux puis clôt côté serveur. `silent` : arrêt déclenché par une erreur (le message reste affiché). */
  async function stop(silent = false) {
    if (state.value !== 'recording' && state.value !== 'starting') return
    state.value = 'stopping'
    const durationMs = Date.now() - startedAt.value
    const r = rec
    if (r && r.state !== 'inactive') {
      await new Promise<void>((res) => { r.addEventListener('stop', () => res(), { once: true }); try { r.stop() } catch { res() } })
    }
    cleanup()
    // Laisse le temps d'envoyer la file restante (dernier morceau compris).
    const t0 = Date.now()
    while ((queue.length || uploading) && !failed && Date.now() - t0 < 120_000) await new Promise(res => setTimeout(res, 200))
    const id = recId.value
    if (id) {
      try { await api(`${base()}/${id}/stop`, { method: 'POST', body: { durationMs } }) } catch (e) { if (!silent) error.value = errorMessage(e) }
    }
    recId.value = null
    pending.value = 0
    state.value = 'idle'
  }

  /** Sortie de la page : on libère tout. Le serveur clôt seul un enregistrement resté sans morceau pendant 2 min. */
  function abandon() { cleanup() }

  if (import.meta.client) {
    const warn = (e: BeforeUnloadEvent) => { if (state.value === 'recording') { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    onBeforeUnmount(() => { window.removeEventListener('beforeunload', warn); abandon() })
  }

  return { state, error, startedAt, pending, start, stop, supported: recordingSupported }
}
