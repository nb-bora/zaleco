/**
 * Enregistrement d'un message vocal (MediaRecorder). Réclame le micro uniquement au démarrage.
 * Fournit la durée, un niveau sonore en direct et une forme d'onde (48 barres) pour la bulle du message.
 */
const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4']
export const MAX_VOICE_MS = 5 * 60_000
export const MIN_VOICE_MS = 700

export function useVoiceRecorder() {
  const recording = ref(false)
  const elapsed = ref(0)
  const level = ref(0)
  const error = ref<string | null>(null)

  let recorder: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let ctx: AudioContext | null = null
  let chunks: Blob[] = []
  let peaks: number[] = []
  let timer: ReturnType<typeof setInterval> | undefined
  let startedAt = 0
  let finish: ((r: { blob: Blob, durationMs: number, waveform: number[] } | null) => void) | null = null
  let discard = false

  const supported = import.meta.client && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

  function cleanup() {
    clearInterval(timer)
    stream?.getTracks().forEach(t => t.stop())
    ctx?.close().catch(() => {})
    stream = null; ctx = null; recorder = null
    recording.value = false
    level.value = 0
  }

  async function start() {
    error.value = null
    if (!supported) { error.value = 'L\'enregistrement vocal n\'est pas disponible sur ce navigateur.'; return false }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      const n = (e as DOMException).name
      error.value = n === 'NotAllowedError' ? 'Autorisez le micro dans le navigateur pour enregistrer un message vocal.'
        : n === 'NotFoundError' ? 'Aucun micro détecté.'
          : window.isSecureContext ? 'Micro indisponible.' : 'Le micro exige une connexion sécurisée (HTTPS).'
      return false
    }
    const type = TYPES.find(t => MediaRecorder.isTypeSupported(t))
    recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
    chunks = []; peaks = []; discard = false
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data)
    recorder.onstop = () => {
      const durationMs = Date.now() - startedAt
      const blob = new Blob(chunks, { type: recorder?.mimeType || type || 'audio/webm' })
      cleanup()
      if (discard || durationMs < MIN_VOICE_MS || !blob.size) return finish?.(null)
      finish?.({ blob, durationMs, waveform: shape(peaks) })
    }

    // Niveau en direct + échantillons pour la forme d'onde.
    ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Uint8Array(analyser.fftSize)
    startedAt = Date.now()
    elapsed.value = 0
    recorder.start(250)
    recording.value = true
    timer = setInterval(() => {
      analyser.getByteTimeDomainData(buf)
      let max = 0
      for (const v of buf) max = Math.max(max, Math.abs(v - 128))
      level.value = Math.min(1, max / 64)
      peaks.push(level.value)
      elapsed.value = Date.now() - startedAt
      if (elapsed.value >= MAX_VOICE_MS) void stop()
    }, 80)
    return true
  }

  /** Termine et renvoie l'enregistrement (null s'il est trop court ou annulé). */
  function stop(): Promise<{ blob: Blob, durationMs: number, waveform: number[] } | null> {
    return new Promise((resolve) => {
      if (!recorder || recorder.state === 'inactive') return resolve(null)
      finish = resolve
      recorder.stop()
    })
  }

  function cancel() {
    discard = true
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    else cleanup()
  }

  onBeforeUnmount(cancel)
  return { supported, recording, elapsed, level, error, start, stop, cancel }
}

/** 48 barres (0-100) à partir des crêtes mesurées. */
function shape(peaks: number[]): number[] {
  const n = 48
  if (!peaks.length) return Array(n).fill(20)
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * peaks.length) / n)
    const b = Math.max(a + 1, Math.floor(((i + 1) * peaks.length) / n))
    out.push(Math.max(...peaks.slice(a, b)))
  }
  const top = Math.max(...out, 0.05)
  return out.map(v => Math.max(8, Math.round((v / top) * 100)))
}
