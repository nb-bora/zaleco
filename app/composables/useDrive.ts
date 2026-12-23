import { DRIVE_CHUNK_BYTES, DRIVE_MAX_FILE_BYTES, driveSize, type DriveRole } from '../../shared/utils/drive'

export interface DriveItem {
  id: string
  kind: 'folder' | 'file'
  name: string
  mime: string | null
  size: number
  parentId: string | null
  role: DriveRole | null
  owner: { id: string, name: string, avatarUrl: string | null }
  shared: boolean
  children: number
  /** Personnes qui modifient ce document en ce moment. */
  editors: string[]
  versionId: string | null
  updatedAt: string
  updatedBy: string | null
  trashedAt: string | null
}
export interface DriveListing { folder: DriveItem | null, path: { id: string, name: string }[], mine?: boolean, items: DriveItem[] }
export interface DriveShare { type: 'everyone' | 'user' | 'group', id: string | null, name: string, email: string | null, avatarUrl: string | null, role: 'viewer' | 'commenter' | 'editor', inheritedFrom: string | null }
export interface DriveDetail extends DriveItem {
  path: { id: string, name: string }[]
  versions: { id: string, n: number, size: number, createdAt: string, by: string | null, current: boolean }[]
  shares: DriveShare[] | null
}
export interface DriveUsage { used: number, limit: number, mine: number, memberLimit: number | null, trash: number, canManage: boolean, members: { id: string, name: string, avatarUrl: string | null, bytes: number }[] | null }

export const driveContentUrl = (base: string, id: string, opts: { download?: boolean, version?: string } = {}) => {
  const q = new URLSearchParams({ ...(opts.download ? { download: '1' } : {}), ...(opts.version ? { v: opts.version } : {}) }).toString()
  return `${base}/items/${id}/content${q ? `?${q}` : ''}`
}
export const canEditItem = (i: Pick<DriveItem, 'role'>) => i.role === 'editor' || i.role === 'owner'

/** Message d'erreur de l'espace Fichiers. Quota (507) et éditeur absent (503) portent un texte utile, que errorMessage masque comme toute erreur 5xx. */
export const driveError = (e: unknown) => (e as { data?: { data?: { message?: string } } })?.data?.data?.message ?? errorMessage(e)

/** La modification en ligne est-elle activée (serveur de documents configuré) ? */
export const useOffice = () => !!useRuntimeConfig().public.officeUrl
/** Téléphone (l'écran, pas la fenêtre) : les documents s'y ouvrent en lecture seule. */
export const isPhone = () => Math.min(screen.width, screen.height) < 600

// ---------------------------------------------------------------- file d'envoi
export interface DriveJob {
  id: number
  name: string
  size: number
  sent: number
  status: 'queued' | 'uploading' | 'conflict' | 'done' | 'error'
  error: string | null
  /** L'élément du même nom est un dossier : on ne peut pas le remplacer. */
  conflictFolder: boolean
}
interface Work { file: File, base: string, parentId: string | null, mode: 'ask' | 'rename' | 'replace', abort: AbortController, uploadId: string | null }

// État partagé : un envoi continue quand on change de page.
const jobs = ref<DriveJob[]>([])
const doneTick = ref(0)
const works = new Map<number, Work>()
let nextId = 1
const PARALLEL = 2
const TRIES = 5
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

class SendError extends Error { constructor(public statusCode: number, public data?: unknown) { super('envoi') } }

function sendChunk(url: string, body: Blob, signal: AbortSignal, onProgress: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest() // fetch ne mesure pas l'avancement d'un envoi
    const stop = () => xhr.abort()
    xhr.open('PUT', url)
    xhr.responseType = 'json'
    xhr.timeout = 120_000
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = e => onProgress(e.loaded)
    xhr.onload = () => (xhr.status === 200 ? resolve() : reject(new SendError(xhr.status, xhr.response)))
    xhr.onerror = xhr.ontimeout = () => reject(new SendError(0))
    xhr.onabort = () => reject(new DOMException('annulé', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', stop)
    signal.addEventListener('abort', stop)
    xhr.send(body)
  })
}

async function runJob(job: DriveJob, w: Work) {
  job.status = 'uploading'; job.error = null; job.sent = 0
  try {
    const s = await api<{ uploadId: string }>(`${w.base}/uploads`, { method: 'POST', body: { name: job.name, size: job.size, parentId: w.parentId, mode: w.mode } })
    w.uploadId = s.uploadId
    for (let n = 0; n * DRIVE_CHUNK_BYTES < job.size; n++) {
      const from = n * DRIVE_CHUNK_BYTES
      const part = w.file.slice(from, from + DRIVE_CHUNK_BYTES)
      for (let attempt = 1; ; attempt++) {
        if (w.abort.signal.aborted) throw new DOMException('annulé', 'AbortError')
        try { await sendChunk(`${w.base}/uploads/${s.uploadId}/chunks/${n}`, part, w.abort.signal, (x) => { job.sent = from + Math.min(x, part.size) }); break } catch (e) {
          // Coupure réseau ou erreur passagère : on renvoie seulement ce morceau.
          const passing = e instanceof SendError && (e.statusCode === 0 || e.statusCode === 429 || e.statusCode >= 500)
          if (!passing || attempt >= TRIES) throw e
          await wait(500 * 2 ** attempt)
        }
      }
      job.sent = from + part.size
    }
    await api(`${w.base}/uploads/${s.uploadId}/complete`, { method: 'POST' })
    w.uploadId = null
    job.status = 'done'
    works.delete(job.id)
    doneTick.value++
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') { releaseUpload(w); return } // retiré de la liste par cancel()
    if (codeOf(e) === 'NAME_TAKEN') {
      job.conflictFolder = (e as { data?: { data?: { existing?: { kind: string } } } }).data?.data?.existing?.kind === 'folder'
      job.status = 'conflict'
      return
    }
    job.status = 'error'
    job.error = driveError(e)
    releaseUpload(w)
  }
}

function releaseUpload(w: Work) {
  if (!w.uploadId) return
  void api(`${w.base}/uploads/${w.uploadId}`, { method: 'DELETE' }).catch(() => {})
  w.uploadId = null
}
function pump() {
  while (jobs.value.filter(j => j.status === 'uploading').length < PARALLEL) {
    const job = jobs.value.find(j => j.status === 'queued')
    if (!job) return
    void runJob(job, works.get(job.id)!).finally(pump)
  }
}

export function useDriveUploads() {
  function add(base: string, files: { file: File, parentId: string | null }[]) {
    for (const { file, parentId } of files) {
      const id = nextId++
      const issue = !file.size ? 'Ce fichier est vide.' : file.size > DRIVE_MAX_FILE_BYTES ? `Ce fichier dépasse ${driveSize(DRIVE_MAX_FILE_BYTES)}.` : null
      works.set(id, { file, base, parentId, mode: 'ask', abort: new AbortController(), uploadId: null })
      jobs.value.push({ id, name: file.name, size: file.size, sent: 0, status: issue ? 'error' : 'queued', error: issue, conflictFolder: false })
    }
    pump()
  }
  /** Répond à un conflit de nom, éventuellement pour tous ceux en attente. */
  function resolve(job: DriveJob, mode: 'rename' | 'replace', all = false) {
    for (const j of all ? jobs.value.filter(x => x.status === 'conflict') : [job]) {
      works.get(j.id)!.mode = mode === 'replace' && j.conflictFolder ? 'rename' : mode
      j.status = 'queued'
    }
    pump()
  }
  function cancel(job: DriveJob) {
    const w = works.get(job.id)
    if (w) { w.abort.abort(); releaseUpload(w); works.delete(job.id) }
    jobs.value = jobs.value.filter(j => j.id !== job.id)
    pump()
  }
  function retry(job: DriveJob) { job.status = 'queued'; pump() }
  function clear() { for (const j of [...jobs.value]) if (j.status === 'done' || j.status === 'error') { works.delete(j.id); jobs.value = jobs.value.filter(x => x.id !== j.id) } }
  const active = computed(() => jobs.value.some(j => j.status === 'uploading' || j.status === 'queued'))
  return { jobs, doneTick, active, add, resolve, cancel, retry, clear }
}

// ---------------------------------------------------------------- dossiers déposés depuis l'ordinateur
export interface PickedFile { file: File, dirs: string[] }

/** Fichiers d'un dépôt (glisser-déposer), dossiers compris. À appeler pendant l'événement : le navigateur vide ensuite la liste. */
export async function filesFromDrop(dt: DataTransfer): Promise<PickedFile[]> {
  const entries = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e)
  if (!entries.length) return [...dt.files].map(file => ({ file, dirs: [] }))
  const out: PickedFile[] = []
  const walk = async (e: FileSystemEntry, dirs: string[]): Promise<void> => {
    if (e.isFile) { out.push({ file: await new Promise<File>((ok, ko) => (e as FileSystemFileEntry).file(ok, ko)), dirs }); return }
    const reader = (e as FileSystemDirectoryEntry).createReader()
    for (;;) { // readEntries rend au plus 100 éléments à la fois
      const batch = await new Promise<FileSystemEntry[]>((ok, ko) => reader.readEntries(ok, ko))
      if (!batch.length) break
      for (const c of batch) await walk(c, [...dirs, e.name])
    }
  }
  for (const e of entries) await walk(e, [])
  return out
}
export const filesFromInput = (list: FileList): PickedFile[] => [...list].map(file => ({ file, dirs: file.webkitRelativePath.split('/').slice(0, -1) }))

/** Recrée les sous-dossiers nécessaires (ou réutilise ceux du même nom) et rend chaque fichier avec son dossier de destination. */
export async function placeFiles(base: string, parentId: string | null, files: PickedFile[]) {
  const known = new Map<string, string | null>([['', parentId]])
  const ensure = async (dirs: string[]): Promise<string | null> => {
    const key = dirs.join('/')
    if (known.has(key)) return known.get(key)!
    const parent = await ensure(dirs.slice(0, -1))
    let id: string
    try { id = (await api<DriveItem>(`${base}/folders`, { method: 'POST', body: { name: dirs.at(-1), parentId: parent } })).id } catch (e) {
      const same = (e as { data?: { data?: { existing?: { id: string, kind: string } } } }).data?.data?.existing
      if (codeOf(e) !== 'NAME_TAKEN' || same?.kind !== 'folder') throw e
      id = same.id
    }
    known.set(key, id)
    return id
  }
  const out: { file: File, parentId: string | null }[] = []
  for (const f of files) out.push({ file: f.file, parentId: await ensure(f.dirs) })
  return out
}
