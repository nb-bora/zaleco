import type { H3Event } from 'h3'
import type { Tx } from './db'

// Pièces jointes : validation par CONTENU (octets magiques), jamais seulement par le type annoncé par le navigateur.
// Seuls les formats sûrs à afficher sont servis « inline » ; tout le reste est téléchargé (Content-Disposition: attachment).

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const MAX_PER_MESSAGE = 10
export const UPLOADS_PER_HOUR = 60
export const ORG_QUOTA_BYTES = 2 * 1024 * 1024 * 1024

export type AttachmentKind = 'image' | 'audio' | 'file'
export type Preview = 'image' | 'pdf' | 'text' | null

// Extensions exécutables ou capables d'exécuter du code côté destinataire : refusées d'emblée.
export const BLOCKED_EXT = new Set(['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'jar', 'hta', 'lnk', 'reg', 'dll', 'sys', 'apk', 'app', 'dmg', 'iso', 'sh', 'bash', 'html', 'htm', 'xhtml', 'svg', 'swf'])
const TEXT_EXT = new Set(['txt', 'csv', 'md', 'json', 'log', 'xml', 'yaml', 'yml', 'ini', 'tsv'])

const startsWith = (b: Buffer, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)
const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1')

export function attachmentError(statusCode: number, code: string, message: string): never {
  throw createError({ statusCode, message, data: { code, message } })
}

/** Nom d'affichage sûr : sans chemin, sans caractères de contrôle ni d'inversion de lecture, 120 caractères au plus. */
export function cleanFileName(raw: string | undefined): string {
  let n = (raw ?? '').normalize('NFC').split(/[\\/]/).pop() ?? ''
  n = n.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '')
  if (n.length > 120) {
    const dot = n.lastIndexOf('.')
    const ext = dot > 0 && n.length - dot <= 12 ? n.slice(dot) : ''
    n = n.slice(0, 120 - ext.length) + ext
  }
  return n || 'fichier'
}

const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')

function sniffImage(b: Buffer): string | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp'
  return null
}

function sniffAudio(b: Buffer): string | null {
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return 'audio/webm' // EBML (WebM / Matroska)
  if (ascii(b, 0, 4) === 'OggS') return 'audio/ogg'
  if (ascii(b, 4, 8) === 'ftyp') return 'audio/mp4'
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'audio/mpeg'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return 'audio/wav'
  return null
}

function looksLikeText(b: Buffer): boolean {
  const sample = b.subarray(0, Math.min(b.length, 8192))
  if (sample.includes(0)) return false
  // stream: true : l'échantillon peut s'arrêter au milieu d'un caractère accentué, ce n'est pas une erreur.
  try { new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: true }); return true } catch { return false }
}

/**
 * Détermine la nature réelle du fichier. Refuse : type annoncé (image/audio) qui ne correspond pas au contenu,
 * extensions dangereuses, fichiers vides. Le type stocké est celui détecté, jamais celui annoncé.
 */
export function classifyUpload(buf: Buffer, claimedMime: string, name: string): { kind: AttachmentKind, mime: string } {
  if (!buf.length) attachmentError(400, 'EMPTY_FILE', 'Ce fichier est vide.')
  const claimed = claimedMime.split(';')[0]!.trim().toLowerCase()
  const ext = extOf(name)
  if (BLOCKED_EXT.has(ext)) attachmentError(415, 'BLOCKED_TYPE', `Les fichiers « .${ext} » ne peuvent pas être envoyés (risque pour le destinataire).`)

  if (claimed.startsWith('image/')) {
    const m = sniffImage(buf)
    if (!m) attachmentError(415, 'BAD_IMAGE', 'Ce fichier n\'est pas une image valide (PNG, JPEG, GIF ou WebP).')
    return { kind: 'image', mime: m }
  }
  if (claimed.startsWith('audio/')) {
    const m = sniffAudio(buf)
    if (!m) attachmentError(415, 'BAD_AUDIO', 'Ce fichier n\'est pas un enregistrement audio valide.')
    return { kind: 'audio', mime: m }
  }
  // Fichier quelconque : on reconnaît ce qu'on sait prévisualiser, le reste sera téléchargé.
  const img = sniffImage(buf)
  if (img) return { kind: 'image', mime: img }
  if (ascii(buf, 0, 5) === '%PDF-') return { kind: 'file', mime: 'application/pdf' }
  if (TEXT_EXT.has(ext) && looksLikeText(buf)) return { kind: 'file', mime: 'text/plain' }
  return { kind: 'file', mime: 'application/octet-stream' }
}

export const previewOf = (mime: string): Preview =>
  mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'pdf' : mime === 'text/plain' ? 'text' : null

/** Entête numérique optionnel, borné. */
export function intHeader(event: H3Event, name: string, max: number): number | null {
  const v = Number(getHeader(event, name))
  return Number.isInteger(v) && v >= 1 && v <= max ? v : null
}

export function waveformHeader(event: H3Event): number[] | null {
  const raw = getHeader(event, 'x-waveform')
  if (!raw) return null
  const parts = raw.split(',').map(Number)
  return parts.length >= 4 && parts.length <= 64 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 100) ? parts : null
}

export function toAttachment(r: Record<string, any>) {
  return {
    id: r.id as string,
    kind: r.kind as AttachmentKind,
    name: r.name as string,
    mime: r.mime as string,
    size: Number(r.size),
    width: (r.width as number | null) ?? null,
    height: (r.height as number | null) ?? null,
    durationMs: (r.duration_ms as number | null) ?? null,
    waveform: (r.waveform as number[] | null) ?? null,
    preview: previewOf(r.mime as string),
  }
}

type MessageDto = ReturnType<typeof toMessage>
/** Ajoute `attachments` à chaque message (une seule requête pour toute la page). */
export async function withAttachments(tx: Tx, conversationId: string, messages: MessageDto[]) {
  const seqs = messages.map(m => m.seq)
  const rows = seqs.length
    ? await tx`SELECT id, message_seq, kind, name, mime, size, width, height, duration_ms, waveform FROM attachments
                WHERE conversation_id = ${conversationId} AND message_seq = ANY(${seqs}::bigint[]) ORDER BY created_at, id`
    : []
  const by = new Map<number, ReturnType<typeof toAttachment>[]>()
  for (const r of rows) {
    const k = Number(r.message_seq)
    by.set(k, [...(by.get(k) ?? []), toAttachment(r)])
  }
  return messages.map(m => ({ ...m, attachments: by.get(m.seq) ?? [] }))
}
