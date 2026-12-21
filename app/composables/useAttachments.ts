import {
  mdiFileOutline, mdiFileDocumentOutline, mdiFilePdfBox, mdiFileTableOutline, mdiFilePowerpointBox, mdiFileWordOutline,
  mdiFolderZipOutline, mdiFileMusicOutline, mdiFileVideoOutline, mdiFileImageOutline,
} from '@mdi/js'

export interface Att {
  id: string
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
}

/** Erreur de téléversement : une vraie `Error` qui garde `statusCode`, `data` et `aborted` pour les appelants. */
function uploadError(message: string, extra: { statusCode?: number, data?: unknown, aborted?: boolean }) {
  return Object.assign(new Error(message), extra)
}

/** Téléversement binaire brut avec progression (XMLHttpRequest : fetch ne mesure pas l'envoi). */
export function uploadAttachment(base: string, file: Blob, o: UploadOptions): Promise<Att> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${base}/attachments`)
    xhr.responseType = 'json'
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    xhr.setRequestHeader('x-file-name', encodeURIComponent(o.name))
    if (o.durationMs) xhr.setRequestHeader('x-duration-ms', String(Math.round(o.durationMs)))
    if (o.waveform?.length) xhr.setRequestHeader('x-waveform', o.waveform.join(','))
    if (o.width && o.height) { xhr.setRequestHeader('x-width', String(o.width)); xhr.setRequestHeader('x-height', String(o.height)) }
    xhr.upload.onprogress = e => e.lengthComputable && o.onProgress?.(e.loaded / e.total)
    xhr.onload = () => {
      if (xhr.status === 201) return resolve(xhr.response as Att)
      if (xhr.status === 401) useSession().clear()
      reject(uploadError('Échec du téléversement', { statusCode: xhr.status, data: xhr.response }))
    }
    xhr.onerror = () => reject(uploadError('Réseau indisponible', { statusCode: 0 }))
    xhr.onabort = () => reject(uploadError('Téléversement annulé', { aborted: true }))
    o.signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(file)
  })
}

/** Texte de l'aperçu d'une conversation pour un message sans texte. */
export function attachmentLabel(kind: string | null | undefined) {
  return kind === 'audio' ? '🎤 Message vocal' : kind === 'image' ? '📷 Photo' : kind ? '📎 Fichier' : ''
}
