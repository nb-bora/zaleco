import { splitName } from './drive.ts'

// Documents bureautiques : ce qui s'ouvre, se modifie ou se convertit en ligne.

export type OfficeKind = 'word' | 'cell' | 'slide'
export type OfficeExt = 'docx' | 'xlsx' | 'pptx'
export const OFFICE_MIME: Record<OfficeExt, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const MODERN: Record<OfficeExt, OfficeKind> = { docx: 'word', xlsx: 'cell', pptx: 'slide' }
// Anciens formats et formats OpenDocument : consultation, puis conversion pour modifier (les enregistrer tels quels perdrait de la mise en forme).
const OTHER: Record<string, OfficeKind> = { doc: 'word', odt: 'word', rtf: 'word', xls: 'cell', ods: 'cell', csv: 'cell', ppt: 'slide', odp: 'slide' }
const TARGET: Record<OfficeKind, OfficeExt> = { word: 'docx', cell: 'xlsx', slide: 'pptx' }

export interface OfficeInfo { kind: OfficeKind, ext: string, editable: boolean, convertTo: OfficeExt | null }

/** Ce que l'éditeur peut faire d'un fichier ; null s'il ne s'ouvre pas en ligne. */
export function officeInfo(item: { kind: string, name: string, mime?: string | null }): OfficeInfo | null {
  if (item.kind !== 'file') return null
  const ext = splitName(item.name)[1].slice(1).toLowerCase()
  const mime = item.mime ?? ''
  if (ext in MODERN) {
    // Le contenu doit correspondre à l'extension (une image renommée en .docx, un .docx renommé en .xlsx).
    return mime === OFFICE_MIME[ext as OfficeExt] ? { kind: MODERN[ext as OfficeExt], ext, editable: true, convertTo: null } : null
  }
  const kind = OTHER[ext]
  if (!kind || /^(image|audio|video)\//.test(mime) || mime === 'application/pdf') return null
  return { kind, ext, editable: false, convertTo: TARGET[kind] }
}

export const NEW_DOCUMENTS: { ext: OfficeExt, label: string, name: string }[] = [
  { ext: 'docx', label: 'Document texte', name: 'Document' },
  { ext: 'xlsx', label: 'Feuille de calcul', name: 'Classeur' },
  { ext: 'pptx', label: 'Présentation', name: 'Présentation' },
]
