import { sealFile, openFile, safeMime, type SealedAtt, type SealedKind } from '../../shared/utils/e2ee-files'
import {
  mdiFileOutline, mdiFileDocumentOutline, mdiFilePdfBox, mdiFileTableOutline, mdiFilePowerpointBox, mdiFileWordOutline,
  mdiFolderZipOutline, mdiFileMusicOutline, mdiFileVideoOutline, mdiFileImageOutline,
} from '@mdi/js'

export interface Att {
  id: string
  /** Présent seulement pour un fichier chiffré de bout en bout : de quoi le déchiffrer (ne quitte jamais le navigateur). */
  e2ee?: { key: string, iv: string }
  kind: 'image' | 'audio' | 'file'
  name: string
  mime: string
  size: number
  width: number | null
  height: number | null
  durationMs: number | null
  waveform: number[] | null
  preview: 'image' | 'pdf' | 'text' | null
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const MAX_PER_MESSAGE = 10

export const attachmentUrl = (base: string, id: string, download = false) => `${base}/attachments/${id}${download ? '?download=1' : ''}`

/** Ce qu'on sait montrer d'un type de fichier (le même découpage que le serveur pour les fichiers en clair). */
export const previewOfMime = (mime: string): Att['preview'] => (mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'pdf' : mime === 'text/plain' ? 'text' : null)

/** Un fichier chiffré est décrit par son type DÉCLARÉ par l'expéditeur : on ne le rend que s'il est dans la liste sûre. */
export function sealedToAtt(s: SealedAtt): Att {
  const mime = safeMime(s.mime)
  const kind: Att['kind'] = s.kind === 'image' && mime.startsWith('image/') ? 'image' : s.kind === 'audio' && mime.startsWith('audio/') ? 'audio' : 'file'
  return {
    id: s.id, e2ee: { key: s.key, iv: s.iv }, kind, name: s.name, mime, size: s.size,
    width: kind === 'image' ? s.width : null, height: kind === 'image' ? s.height : null,
    durationMs: kind === 'audio' ? s.durationMs : null, waveform: kind === 'audio' ? s.waveform : null,
    preview: previewOfMime(mime),
  }
}
/** Ce qui part dans le message chiffré pour une pièce jointe chiffrée. */
export function attToSealed(a: Att): SealedAtt {
  return {
    id: a.id, kind: a.kind, name: a.name, mime: a.mime, size: a.size, width: a.width, height: a.height,
    durationMs: a.durationMs, waveform: a.waveform, key: a.e2ee!.key, iv: a.e2ee!.iv,
  }
}

// ---- Lecture d'un fichier chiffré : téléchargement du blob, déchiffrement local, URL `blob:` (jamais envoyée au serveur).
const blobUrls = new Map<string, Promise<string>>()
async function fetchPlain(base: string, a: Att): Promise<Blob> {
  const r = await fetch(attachmentUrl(base, a.id), { credentials: 'same-origin' })
  if (!r.ok) throw new Error('Fichier indisponible')
  const plain = await openFile(await r.arrayBuffer(), a.e2ee!.key, a.e2ee!.iv)
  return new Blob([plain], { type: safeMime(a.mime) })
}
/** URL utilisable dans <img>, <audio>, <iframe>, fetch : directe pour un fichier en clair, déchiffrée localement sinon. */
export function attachmentSrc(base: string, a: Att): Promise<string> {
  if (!a.e2ee) return Promise.resolve(attachmentUrl(base, a.id))
  let p = blobUrls.get(a.id)
  if (!p) {
    p = fetchPlain(base, a).then(b => URL.createObjectURL(b))
    p.catch(() => blobUrls.delete(a.id)) // un échec n'est pas mis en cache : on peut réessayer
    blobUrls.set(a.id, p)
  }
  return p
}
/** À appeler en quittant la conversation : libère la mémoire des fichiers déchiffrés. */
export function releaseBlobUrls() {
  for (const p of blobUrls.values()) p.then(u => URL.revokeObjectURL(u), () => {})
  blobUrls.clear()
}
/** Enregistre un fichier (déchiffré si besoin) sous son vrai nom. */
export async function saveAttachment(base: string, a: Att) {
  const link = document.createElement('a')
  link.download = a.name
  if (a.e2ee) {
    const url = URL.createObjectURL(await fetchPlain(base, a))
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } else {
    link.href = attachmentUrl(base, a.id, true)
    link.click()
  }
}
/** Source réactive pour un composant : null tant que ce n'est pas prêt, 'error' si le déchiffrement échoue. */
export function useAttachmentSrc(base: () => string, att: () => Att) {
  const src = ref<string | null>(null)
  const failed = ref(false)
  watch([base, att], async () => {
    const a = att()
    failed.value = false
    if (!a.e2ee) { src.value = attachmentUrl(base(), a.id); return }
    src.value = null
    try { src.value = await attachmentSrc(base(), a) } catch { failed.value = true }
  }, { immediate: true })
  return { src, failed }
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} o`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} Mo`
}

export function formatDuration(ms: number | null | undefined) {
  const s = Math.max(0, Math.round((ms ?? 0) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function fileIcon(name: string, mime = '') {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  if (mime === 'application/pdf' || ext === 'pdf') return mdiFilePdfBox
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return mdiFileWordOutline
  if (['xls', 'xlsx', 'ods', 'csv', 'tsv'].includes(ext)) return mdiFileTableOutline
  if (['ppt', 'pptx', 'odp'].includes(ext)) return mdiFilePowerpointBox
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return mdiFolderZipOutline
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(ext)) return mdiFileMusicOutline
  if (['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) return mdiFileVideoOutline
  if (mime.startsWith('image/')) return mdiFileImageOutline
  if (['txt', 'md', 'json', 'log', 'xml'].includes(ext)) return mdiFileDocumentOutline
  return mdiFileOutline
}

/** Dimensions d'une image locale (pour réserver la place dans le fil avant le chargement). */
export function imageSize(file: Blob): Promise<{ width: number, height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(url) }
    img.onerror = () => { resolve(null); URL.revokeObjectURL(url) }
    img.src = url
  })
}

export interface UploadOptions {
  name: string
  durationMs?: number
  waveform?: number[]
  width?: number
  height?: number
  onProgress?: (ratio: number) => void
  signal?: AbortSignal
  /** Chiffre le fichier dans le navigateur avant l'envoi (conversation chiffrée de bout en bout). */
  encrypt?: boolean
}

/** Erreur de téléversement : une vraie `Error` qui garde `statusCode`, `data` et `aborted` pour les appelants. */
function uploadError(message: string, extra: { statusCode?: number, data?: unknown, aborted?: boolean }) {
  return Object.assign(new Error(message), extra)
}

/** Téléversement binaire brut avec progression (XMLHttpRequest : fetch ne mesure pas l'envoi). */
export async function uploadAttachment(base: string, file: Blob, o: UploadOptions): Promise<Att> {
  // Chiffré : le serveur ne reçoit que le blob chiffré ; nom, type et dimensions restent dans le message chiffré.
  const sealed = o.encrypt ? await sealFile(await file.arrayBuffer()) : null
  const body: Blob | Uint8Array<ArrayBuffer> = sealed ? sealed.cipher : file
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${base}/attachments`)
    xhr.responseType = 'json'
    if (sealed) {
      xhr.setRequestHeader('Content-Type', 'application/octet-stream')
      xhr.setRequestHeader('x-encrypted', '1')
    } else {
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
      xhr.setRequestHeader('x-file-name', encodeURIComponent(o.name))
      if (o.durationMs) xhr.setRequestHeader('x-duration-ms', String(Math.round(o.durationMs)))
      if (o.waveform?.length) xhr.setRequestHeader('x-waveform', o.waveform.join(','))
      if (o.width && o.height) { xhr.setRequestHeader('x-width', String(o.width)); xhr.setRequestHeader('x-height', String(o.height)) }
    }
    xhr.upload.onprogress = e => e.lengthComputable && o.onProgress?.(e.loaded / e.total)
    xhr.onload = () => {
      if (xhr.status === 201 && sealed) {
        const mime = (file.type || 'application/octet-stream').split(';')[0]!.trim().toLowerCase()
        const kind: SealedKind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file'
        const id = (xhr.response as { id: string }).id
        return resolve(sealedToAtt({
          id, kind, name: o.name.slice(0, 120), mime, size: file.size,
          width: kind === 'image' ? o.width ?? null : null, height: kind === 'image' ? o.height ?? null : null,
          durationMs: kind === 'audio' && o.durationMs ? Math.round(o.durationMs) : null, waveform: kind === 'audio' ? o.waveform ?? null : null,
          key: sealed.key, iv: sealed.iv,
        }))
      }
      if (xhr.status === 201) return resolve(xhr.response as Att)
      if (xhr.status === 401) useSession().clear()
      reject(uploadError('Échec du téléversement', { statusCode: xhr.status, data: xhr.response }))
    }
    xhr.onerror = () => reject(uploadError('Réseau indisponible', { statusCode: 0 }))
    xhr.onabort = () => reject(uploadError('Téléversement annulé', { aborted: true }))
    o.signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(body)
  })
}

/** Texte de l'aperçu d'une conversation pour un message sans texte. */
export function attachmentLabel(kind: string | null | undefined) {
  return kind === 'audio' ? '🎤 Message vocal' : kind === 'image' ? '📷 Photo' : kind ? '📎 Fichier' : ''
}
