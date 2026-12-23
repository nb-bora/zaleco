// Espace « Fichiers » : règles communes au navigateur et au serveur (tailles, noms, droits, types).

/** Taille d'un morceau d'envoi. Vercel refuse les requêtes de plus de 4,5 Mo : on reste nettement en dessous. */
export const DRIVE_CHUNK_BYTES = 3 * 1024 * 1024
export const DRIVE_MAX_FILE_BYTES = 50 * 1024 * 1024
export const DRIVE_NAME_MAX = 120
/** Profondeur maximale de l'arborescence. */
export const DRIVE_MAX_DEPTH = 20
export const DRIVE_TRASH_DAYS = 30
/** Versions conservées par fichier (la courante comprise). */
export const DRIVE_KEEP_VERSIONS = 5

export type DriveRole = 'viewer' | 'commenter' | 'editor' | 'owner'
const RANKS: DriveRole[] = ['viewer', 'commenter', 'editor', 'owner']
/** 0 = aucun droit (voir la fonction SQL drive_role). */
export const roleOfRank = (rank: number): DriveRole | null => RANKS[rank - 1] ?? null

export const chunkCount = (size: number) => Math.ceil(size / DRIVE_CHUNK_BYTES)
/** Taille exacte attendue pour le morceau n (0 = morceau hors du fichier). */
export function chunkLength(size: number, n: number): number {
  if (!Number.isInteger(n) || n < 0 || n >= chunkCount(size)) return 0
  return Math.min(DRIVE_CHUNK_BYTES, size - n * DRIVE_CHUNK_BYTES)
}

/** Problème d'un nom saisi, en clair ; null si le nom convient. */
export function driveNameIssue(raw: string): string | null {
  const n = raw.trim()
  if (!n) return 'Donnez un nom.'
  if (n.length > DRIVE_NAME_MAX) return `Le nom est trop long (${DRIVE_NAME_MAX} caractères au plus).`
  if (/[\\/]/.test(n)) return 'Un nom ne peut pas contenir / ni \\.'
  if (/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(n)) return 'Ce nom contient des caractères interdits.'
  if (/^\.+$/.test(n)) return 'Ce nom n\'est pas autorisé.'
  return null
}

export function splitName(name: string): [base: string, ext: string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 && name.length - dot <= 12 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
}

/** Premier nom libre : « Budget.xlsx », puis « Budget (2).xlsx »… (comparaison sans tenir compte des majuscules). */
export function freeName(name: string, taken: Iterable<string>, folder = false): string {
  const used = new Set([...taken].map(t => t.toLowerCase()))
  if (!used.has(name.toLowerCase())) return name
  const [base, ext] = folder ? [name, ''] : splitName(name)
  for (let i = 2; ; i++) {
    const suffix = ` (${i})${ext}`
    const candidate = base.slice(0, DRIVE_NAME_MAX - suffix.length) + suffix
    if (!used.has(candidate.toLowerCase())) return candidate
  }
}

export type DriveType = 'folder' | 'word' | 'excel' | 'powerpoint' | 'pdf' | 'image' | 'audio' | 'video' | 'text' | 'archive' | 'other'
const BY_EXT: Record<string, DriveType> = {
  doc: 'word', docx: 'word', odt: 'word', rtf: 'word', dotx: 'word',
  xls: 'excel', xlsx: 'excel', ods: 'excel', csv: 'excel', tsv: 'excel', xltx: 'excel',
  ppt: 'powerpoint', pptx: 'powerpoint', odp: 'powerpoint', potx: 'powerpoint',
  txt: 'text', md: 'text', log: 'text', json: 'text',
  zip: 'archive', rar: 'archive', '7z': 'archive', gz: 'archive', tar: 'archive',
}
/** Famille d'un élément, pour l'icône et le libellé. Le type détecté par le serveur passe avant l'extension. */
export function driveType(item: { kind: string, name: string, mime?: string | null }): DriveType {
  if (item.kind === 'folder') return 'folder'
  const mime = item.mime ?? ''
  for (const t of ['image', 'audio', 'video'] as const) if (mime.startsWith(`${t}/`)) return t
  if (mime === 'application/pdf') return 'pdf'
  return BY_EXT[splitName(item.name)[1].slice(1).toLowerCase()] ?? (mime === 'text/plain' ? 'text' : 'other')
}

/** Aperçu possible dans la page ? */
export function drivePreview(mime: string | null | undefined): 'image' | 'pdf' | 'text' | 'audio' | 'video' | null {
  if (!mime) return null
  for (const t of ['image', 'audio', 'video'] as const) if (mime.startsWith(`${t}/`)) return t
  return mime === 'application/pdf' ? 'pdf' : mime === 'text/plain' ? 'text' : null
}

/** « 1,4 Mo » — unités françaises. */
export function driveSize(bytes: number): string {
  const units = ['octets', 'Ko', 'Mo', 'Go']
  let v = bytes
  let u = 0
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++ }
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: u && v < 100 ? 1 : 0 }).format(v)} ${u === 0 && bytes < 2 ? 'octet' : units[u]}`
}
