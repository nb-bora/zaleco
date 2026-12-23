// Pièces jointes chiffrées de bout en bout.
//
// Chaque fichier est chiffré DANS LE NAVIGATEUR (AES-256-GCM, clé et IV aléatoires propres au fichier) avant
// d'être téléversé : le serveur ne stocke qu'un blob opaque, sans nom, sans type, sans dimensions.
// La clé, l'IV et les métadonnées (nom, type, taille, dimensions, durée, forme d'onde) voyagent DANS le message
// chiffré (Olm), donc seuls les participants les lisent.
//
// Pur WebCrypto : ce module tourne tel quel dans le navigateur et sous Node (tests/e2ee-files.test.mjs).

export type SealedKind = 'image' | 'audio' | 'file'

/** Ce qui est joint à un message chiffré : référence du blob sur le serveur + tout ce qu'il faut pour le lire. */
export interface SealedAtt {
  id: string
  kind: SealedKind
  name: string
  mime: string
  /** Taille du fichier en clair, en octets. */
  size: number
  width: number | null
  height: number | null
  durationMs: number | null
  waveform: number[] | null
  /** Clé AES-256 (base64) et IV de 96 bits (base64). */
  key: string
  iv: string
}

/** Préfixe d'un texte chiffré qui porte des pièces jointes (caractères de contrôle : impossible à saisir au clavier). */
export const SEALED_MARK = '\u0001ZK-F1\u0001'
export const MAX_SEALED_ATTS = 10

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B64_KEY = /^[A-Za-z0-9+/]{43}=$/ // 32 octets
const B64_IV = /^[A-Za-z0-9+/]{16}$/ // 12 octets

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
function fromB64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/** Chiffre un fichier : renvoie le blob à téléverser, et la clé / l'IV à glisser dans le message chiffré. */
export async function sealFile(plain: ArrayBuffer | Uint8Array): Promise<{ cipher: Uint8Array<ArrayBuffer>, key: string, iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const data = plain instanceof Uint8Array ? plain : new Uint8Array(plain)
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data as Uint8Array<ArrayBuffer>))
  return { cipher, key: toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key))), iv: toB64(iv) }
}

/** Déchiffre un blob. Lève une erreur si la clé est fausse ou si le blob a été altéré (étiquette GCM invalide). */
export async function openFile(cipher: ArrayBuffer | Uint8Array, key: string, iv: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!B64_KEY.test(key) || !B64_IV.test(iv)) throw new Error('Clé de fichier invalide')
  const k = await crypto.subtle.importKey('raw', fromB64(key) as Uint8Array<ArrayBuffer>, { name: 'AES-GCM' }, false, ['decrypt'])
  const data = cipher instanceof Uint8Array ? cipher : new Uint8Array(cipher)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) as Uint8Array<ArrayBuffer> }, k, data as Uint8Array<ArrayBuffer>))
}

/** Assemble le texte clair d'un message chiffré. Sans pièce jointe, c'est le texte lui-même (format inchangé). */
export function packMessage(text: string, atts: SealedAtt[]): string {
  if (!atts.length) return text
  return SEALED_MARK + JSON.stringify({ t: text, a: atts })
}

const int = (v: unknown, min: number, max: number): number | null => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null)

function cleanAtt(raw: unknown): SealedAtt | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Record<string, unknown>
  if (typeof a.id !== 'string' || !UUID.test(a.id)) return null
  if (typeof a.key !== 'string' || !B64_KEY.test(a.key) || typeof a.iv !== 'string' || !B64_IV.test(a.iv)) return null
  const kind: SealedKind = a.kind === 'image' || a.kind === 'audio' ? a.kind : 'file'
  const wf = Array.isArray(a.waveform) && a.waveform.length >= 4 && a.waveform.length <= 64 && a.waveform.every(n => int(n, 0, 100) !== null) ? (a.waveform as number[]) : null
  return {
    id: a.id.toLowerCase(),
    kind,
    name: typeof a.name === 'string' && a.name.trim() ? a.name.slice(0, 120) : 'fichier',
    mime: typeof a.mime === 'string' ? a.mime.slice(0, 100).toLowerCase() : 'application/octet-stream',
    size: int(a.size, 0, 64 * 1024 * 1024) ?? 0,
    width: kind === 'image' ? int(a.width, 1, 20000) : null,
    height: kind === 'image' ? int(a.height, 1, 20000) : null,
    durationMs: kind === 'audio' ? int(a.durationMs, 1, 3_600_000) : null,
    waveform: kind === 'audio' ? wf : null,
    key: a.key,
    iv: a.iv,
  }
}

/**
 * Relit un texte clair déchiffré. Ne lève jamais : un texte ordinaire est rendu tel quel, et une charge
 * mal formée donne un message sans texte ni fichier plutôt que du JSON brut dans la conversation.
 * Le sender est une personne de confiance (chiffrement de bout en bout) mais ses champs sont tout de même validés.
 */
export function unpackMessage(plain: string): { text: string, atts: SealedAtt[] } {
  if (!plain.startsWith(SEALED_MARK)) return { text: plain, atts: [] }
  try {
    const o = JSON.parse(plain.slice(SEALED_MARK.length)) as { t?: unknown, a?: unknown }
    const atts = (Array.isArray(o.a) ? o.a : []).slice(0, MAX_SEALED_ATTS).map(cleanAtt).filter((x): x is SealedAtt => x !== null)
    return { text: typeof o.t === 'string' ? o.t : '', atts }
  } catch {
    return { text: '', atts: [] }
  }
}

/**
 * Types qu'on accepte de rendre dans une page à partir d'un fichier déchiffré. Les octets viennent d'un correspondant
 * et le blob serait de la MÊME origine que l'application : un type actif (HTML, SVG, JavaScript…) y exécuterait du code.
 * Tout ce qui n'est pas dans cette liste est ramené à application/octet-stream (téléchargement seulement).
 */
const SAFE_MIME = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav',
  'application/pdf', 'text/plain',
])
export const safeMime = (mime: string) => {
  const m = mime.split(';')[0]!.trim().toLowerCase() // « audio/webm;codecs=opus » → « audio/webm »
  return SAFE_MIME.has(m) ? m : 'application/octet-stream'
}
