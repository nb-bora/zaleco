<script setup lang="ts">
import {
  mdiFolderOutline, mdiFolderPlusOutline, mdiTrayArrowUp, mdiFolderUploadOutline, mdiFileUploadOutline, mdiMagnify, mdiViewGridOutline, mdiFormatListBulleted, mdiChevronRight, mdiChevronDown,
  mdiDotsVertical, mdiDownloadOutline, mdiPencilOutline, mdiFolderMoveOutline, mdiTrashCanOutline, mdiAccountPlusOutline, mdiInformationOutline, mdiRestore, mdiDeleteForeverOutline,
  mdiEyeOutline, mdiAccountMultipleOutline, mdiAccountMultiple, mdiClose, mdiArrowUp, mdiArrowDown, mdiCloudAlertOutline, mdiDatabaseOutline, mdiHomeOutline, mdiPlus, mdiFileDocumentEditOutline, mdiFileSwapOutline, mdiPencil,
} from '@mdi/js'
import { NEW_DOCUMENTS, officeInfo, type OfficeExt } from '../../shared/utils/office'
import { DRIVE_MAX_FILE_BYTES, DRIVE_TRASH_DAYS, driveNameIssue, drivePreview, driveSize, driveType, splitName } from '../../shared/utils/drive'

useHead({ title: 'Fichiers' })
const session = useSession()
const route = useRoute()
const uploads = useDriveUploads()
const orgId = computed(() => session.currentOrg.value?.id)
const base = computed(() => `/api/orgs/${orgId.value}/drive`)

// ---------------------------------------------------------------- emplacement (dans l'adresse : partageable, bouton Retour)
type View = 'mine' | 'shared' | 'trash'
const VIEWS: Record<string, View> = { partages: 'shared', corbeille: 'trash' }
const view = computed<View>(() => VIEWS[String(route.query.vue ?? '')] ?? 'mine')
const folderId = computed(() => (typeof route.query.dossier === 'string' ? route.query.dossier : null))
const goView = (v: View) => navigateTo({ path: '/fichiers', query: v === 'shared' ? { vue: 'partages' } : v === 'trash' ? { vue: 'corbeille' } : {} })
const goFolder = (id: string | null) => (id ? navigateTo({ path: '/fichiers', query: { dossier: id } }) : goView('mine'))

const data = ref<DriveListing | null>(null)
const usage = ref<DriveUsage | null>(null)
const loading = ref(true)
const failure = ref<string | null>(null)
const search = ref('')
const query = ref('') // recherche effective, après une courte pause de frappe
let typing: ReturnType<typeof setTimeout> | undefined
watch(search, (v) => { clearTimeout(typing); typing = setTimeout(() => { query.value = (v ?? '').trim() }, 250) })

let ticket = 0
async function load(quiet = false) {
  if (!orgId.value) return
  const t = ++ticket
  if (!quiet) { loading.value = true; failure.value = null }
  try {
    const q = query.value ? { q: query.value } : folderId.value ? { parent: folderId.value } : { view: view.value }
    const r = await api<DriveListing>(`${base.value}/items`, { query: q })
    if (t !== ticket) return
    data.value = r; failure.value = null
    const ids = new Set(r.items.map(i => i.id))
    picked.value = new Set([...picked.value].filter(id => ids.has(id)))
  } catch (e) {
    if (t === ticket && !quiet) { data.value = null; failure.value = errorMessage(e) }
  } finally { if (t === ticket) loading.value = false }
}
const loadUsage = async () => { if (orgId.value) usage.value = await api<DriveUsage>(`${base.value}/usage`).catch(() => usage.value) }
const refresh = () => Promise.all([load(true), loadUsage()])

const picked = ref(new Set<string>())
watch([view, folderId, query], () => { picked.value = new Set(); load() })
watch([view, folderId], () => { search.value = ''; query.value = '' })
watch(orgId, () => { if (folderId.value) goView('mine'); load(); loadUsage() })
watch(uploads.doneTick, () => refresh())
onMounted(() => {
  mode.value = localStorage.getItem('zk-files-view') === 'grid' ? 'grid' : 'list'
  load(); loadUsage()
})
usePolling(() => load(true), 20_000)

// ---------------------------------------------------------------- affichage
const mode = ref<'list' | 'grid'>('list')
watch(mode, v => localStorage.setItem('zk-files-view', v))
const sort = ref<{ by: 'name' | 'updated' | 'size', desc: boolean }>({ by: 'name', desc: false })
const setSort = (by: typeof sort.value.by) => { sort.value = { by, desc: sort.value.by === by ? !sort.value.desc : by !== 'name' } }
const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })
const items = computed(() => {
  const { by, desc } = sort.value
  const cmp = (a: DriveItem, b: DriveItem) => (by === 'name' ? collator.compare(a.name, b.name) : by === 'size' ? a.size - b.size : +new Date(a.updatedAt) - +new Date(b.updatedAt))
  return [...(data.value?.items ?? [])].sort((a, b) => (a.kind === b.kind ? (desc ? -cmp(a, b) : cmp(a, b)) : a.kind === 'folder' ? -1 : 1))
})
const inTrash = computed(() => view.value === 'trash' && !folderId.value && !query.value)
const canAdd = computed(() => !query.value && (folderId.value ? !!data.value?.folder && canEditItem(data.value.folder) : view.value === 'mine'))
const crumbs = computed(() => {
  if (!folderId.value || !data.value?.folder) return []
  return [{ id: null as string | null, name: data.value.mine ? 'Mes fichiers' : 'Partagés avec moi' }, ...data.value.path]
})
const goCrumb = (c: { id: string | null }) => (c.id ? goFolder(c.id) : goView(data.value?.mine ? 'mine' : 'shared'))
const daysLeft = (i: DriveItem) => Math.max(0, DRIVE_TRASH_DAYS - Math.floor((Date.now() - +new Date(i.trashedAt!)) / 86_400_000))
const metaOf = (i: DriveItem) => (i.kind === 'folder' ? (i.children ? `${i.children} élément${i.children > 1 ? 's' : ''}` : 'Vide') : driveSize(i.size))
const mine = (i: DriveItem) => i.owner.id === session.user.value?.id
const usedPct = computed(() => (usage.value ? Math.min(100, usage.value.used / usage.value.limit * 100) : 0))

// ---------------------------------------------------------------- droits (le serveur les revérifie toujours)
const canRemove = (i: DriveItem) => i.role === 'owner' || (!!i.parentId && !!data.value?.folder && canEditItem(data.value.folder))

// ---------------------------------------------------------------- messages
const toast = reactive({ show: false, text: '', error: false, undo: null as null | (() => unknown) })
const say = (text: string, opts: { error?: boolean, undo?: () => unknown } = {}) => Object.assign(toast, { show: true, text, error: !!opts.error, undo: opts.undo ?? null })

/** Applique une action à plusieurs éléments ; rend ceux qui ont réussi et signale la première erreur. */
async function each(list: DriveItem[], fn: (i: DriveItem) => Promise<unknown>) {
  const ok: DriveItem[] = []
  let first: unknown
  for (const i of list) { try { await fn(i); ok.push(i) } catch (e) { first ??= e } }
  picked.value = new Set()
  await refresh()
  if (first) say(list.length > 1 ? `${ok.length} sur ${list.length} : ${errorMessage(first)}` : errorMessage(first), { error: true })
  return ok
}
const countOf = (n: number) => `${n} élément${n > 1 ? 's' : ''}`

// ---------------------------------------------------------------- ouvrir, télécharger
const previewId = ref<string | null>(null)
const previewOpen = ref(false)
const previewable = computed(() => items.value.filter(i => i.kind === 'file' && drivePreview(i.mime) && !opensInEditor(i)))
const previewItems = computed(() => (previewable.value.some(i => i.id === previewId.value) ? previewable.value : items.value.filter(i => i.id === previewId.value)))
const office = useOffice()
const opensInEditor = (i: DriveItem) => office && !!officeInfo(i)
const phone = isPhone()
const editsInEditor = (i: DriveItem) => office && !phone && !!officeInfo(i)?.editable && canEditItem(i)
const openDoc = (i: DriveItem) => navigateTo({ path: `/document/${i.id}`, query: { org: orgId.value } })
async function convert(i: DriveItem) {
  say(`Conversion de « ${i.name} »…`)
  try {
    const copy = await api<DriveItem>(`${base.value}/items/${i.id}/convert`, { method: 'POST', timeout: 120_000 })
    await refresh()
    say(`Copie modifiable créée : « ${copy.name} ».`)
  } catch (e) { say(driveError(e), { error: true }) }
}
function openItem(i: DriveItem) {
  if (inTrash.value) return
  if (i.kind === 'folder') { goFolder(i.id); return }
  if (opensInEditor(i)) { openDoc(i); return }
  previewId.value = i.id
  previewOpen.value = true
}
function download(list: DriveItem[]) {
  for (const [n, i] of list.filter(x => x.kind === 'file').entries()) {
    setTimeout(() => { const a = document.createElement('a'); a.href = driveContentUrl(base.value, i.id, { download: true }); a.download = i.name; document.body.append(a); a.click(); a.remove() }, n * 400)
  }
}

// ---------------------------------------------------------------- créer, renommer
const nameDialog = reactive({ open: false, item: null as DriveItem | null, ext: null as OfficeExt | null, value: '', error: '', busy: false })
const nameInput = ref<{ $el: HTMLElement }>()
function askName(item: DriveItem | null, doc: typeof NEW_DOCUMENTS[number] | null = null) {
  Object.assign(nameDialog, { open: true, item, ext: doc?.ext ?? null, value: item?.name ?? doc?.name ?? '', error: '', busy: false })
  // Sélectionne le nom sans son extension, comme l'explorateur de fichiers.
  setTimeout(() => {
    const el = nameInput.value?.$el.querySelector('input')
    el?.focus()
    if (el && item) el.setSelectionRange(0, item.kind === 'file' ? splitName(item.name)[0].length : item.name.length)
    else if (doc) el?.select()
  }, 120)
}
async function saveName() {
  const issue = driveNameIssue(nameDialog.value)
  if (issue) { nameDialog.error = issue; return }
  nameDialog.busy = true
  try {
    if (nameDialog.item) await api(`${base.value}/items/${nameDialog.item.id}`, { method: 'PATCH', body: { name: nameDialog.value } })
    else if (nameDialog.ext) {
      const doc = await api<DriveItem>(`${base.value}/documents`, { method: 'POST', body: { name: nameDialog.value, ext: nameDialog.ext, parentId: folderId.value } })
      nameDialog.open = false
      await openDoc(doc)
      return
    } else await api(`${base.value}/folders`, { method: 'POST', body: { name: nameDialog.value, parentId: folderId.value } })
    nameDialog.open = false
    await load(true)
  } catch (e) { nameDialog.error = driveError(e) } finally { nameDialog.busy = false }
}

// ---------------------------------------------------------------- envoyer
const fileInput = ref<HTMLInputElement>()
const dirInput = ref<HTMLInputElement>()
const placing = ref(false)
async function upload(files: PickedFile[], parentId = folderId.value) {
  if (!files.length) return
  placing.value = true
  try { uploads.add(base.value, await placeFiles(base.value, parentId, files)); await load(true) } catch (e) { say(errorMessage(e), { error: true }) } finally { placing.value = false }
}
function onPick(e: Event) {
  const el = e.target as HTMLInputElement
  if (el.files) upload(filesFromInput(el.files))
  el.value = ''
}

// ---------------------------------------------------------------- glisser-déposer : fichiers de l'ordinateur, ou éléments vers un dossier
const MOVE_TYPE = 'application/x-zaleko-items'
const dragDepth = ref(0)
const overId = ref<string | null>(null)
const isFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
const isMove = (e: DragEvent) => !!e.dataTransfer?.types.includes(MOVE_TYPE)
const onEnter = (e: DragEvent) => { if (isFiles(e)) dragDepth.value++ }
const onLeave = (e: DragEvent) => { if (isFiles(e)) dragDepth.value = Math.max(0, dragDepth.value - 1) }
async function onDrop(e: DragEvent) {
  dragDepth.value = 0; overId.value = null
  if (!isFiles(e) || !e.dataTransfer) return
  if (!canAdd.value) { say('Vous ne pouvez pas ajouter de fichiers ici.', { error: true }); return }
  upload(await filesFromDrop(e.dataTransfer))
}
function onDragStart(e: DragEvent, i: DriveItem) {
  if (inTrash.value || !canRemove(i)) { e.preventDefault(); return }
  if (!picked.value.has(i.id)) picked.value = new Set([i.id])
  e.dataTransfer!.setData(MOVE_TYPE, '1')
  e.dataTransfer!.effectAllowed = 'move'
}
const canDropOn = (e: DragEvent, i: DriveItem) => i.kind === 'folder' && canEditItem(i) && ((isMove(e) && !picked.value.has(i.id)) || isFiles(e)) && !inTrash.value
function onOver(e: DragEvent, i: DriveItem) { if (canDropOn(e, i)) { e.preventDefault(); overId.value = i.id } }
async function onDropOn(e: DragEvent, i: DriveItem) {
  if (!canDropOn(e, i)) return
  e.preventDefault(); e.stopPropagation()
  dragDepth.value = 0; overId.value = null
  if (isFiles(e)) { upload(await filesFromDrop(e.dataTransfer!), i.id); return }
  moveTo(chosen.value, i.id, i.name)
}
function onCrumbDrop(e: DragEvent, c: { id: string | null, name: string }) {
  if (!isMove(e) || (!c.id && !data.value?.mine)) return
  e.preventDefault(); e.stopPropagation()
  moveTo(chosen.value, c.id, c.name)
}

// ---------------------------------------------------------------- déplacer, corbeille
const chosen = computed(() => items.value.filter(i => picked.value.has(i.id)))
const moveDialog = reactive({ open: false, items: [] as DriveItem[] })
const askMove = (list: DriveItem[]) => Object.assign(moveDialog, { open: true, items: list })
async function moveTo(list: DriveItem[], parentId: string | null, name: string) {
  moveDialog.open = false
  const ok = await each(list, i => api(`${base.value}/items/${i.id}`, { method: 'PATCH', body: { parentId } }))
  if (ok.length === list.length) say(`${countOf(ok.length)} déplacé${ok.length > 1 ? 's' : ''} vers « ${name} ».`)
}
async function trash(list: DriveItem[]) {
  const ok = await each(list, i => api(`${base.value}/items/${i.id}/trash`, { method: 'POST' }))
  if (ok.length === list.length) say(ok.length > 1 ? `${countOf(ok.length)} mis à la corbeille.` : `« ${ok[0]!.name} » est dans la corbeille.`, { undo: () => restore(ok, true) })
}
async function restore(list: DriveItem[], undo = false) {
  let moved = false
  const ok = await each(list, async (i) => { const r = await api<{ moved: boolean }>(`${base.value}/items/${i.id}/restore`, { method: 'POST' }); moved ||= r.moved })
  if (ok.length === list.length) say(moved ? 'Restauré dans « Mes fichiers » : le dossier d\'origine est supprimé.' : undo ? 'Suppression annulée.' : `${countOf(ok.length)} restauré${ok.length > 1 ? 's' : ''}.`)
}
const purge = reactive({ open: false, items: [] as DriveItem[], all: false, busy: false })
const askPurge = (list: DriveItem[], all = false) => Object.assign(purge, { open: true, items: list, all, busy: false })
async function doPurge() {
  purge.busy = true
  try {
    if (purge.all) { await api(`${base.value}/trash`, { method: 'DELETE' }); await refresh(); say('La corbeille est vide.') } else {
      const n = purge.items.length
      if ((await each(purge.items, i => api(`${base.value}/items/${i.id}`, { method: 'DELETE' }))).length === n) say(`${countOf(n)} supprimé${n > 1 ? 's' : ''} définitivement.`)
    }
  } catch (e) { say(errorMessage(e), { error: true }) } finally { purge.open = false; purge.busy = false }
}

// ---------------------------------------------------------------- dialogues et menu
const shareDialog = reactive({ open: false, item: null as DriveItem | null })
const details = reactive({ open: false, item: null as DriveItem | null })
const storageOpen = ref(false)
const menu = reactive({ open: false, item: null as DriveItem | null, at: [0, 0] as [number, number] })
function openMenu(e: MouseEvent, i: DriveItem) {
  const button = (e.currentTarget as HTMLElement).closest('button')
  const box = button?.getBoundingClientRect()
  menu.open = false
  nextTick(() => Object.assign(menu, { open: true, item: i, at: e.type === 'contextmenu' || !box ? [e.clientX, e.clientY] : [box.right, box.bottom] }))
}
const actions = computed(() => {
  const i = menu.item
  if (!i) return []
  if (inTrash.value) {
    return [
      { label: 'Restaurer', icon: mdiRestore, run: () => restore([i]) },
      ...(i.role === 'owner' ? [{ label: 'Supprimer définitivement', icon: mdiDeleteForeverOutline, danger: true, run: () => askPurge([i]) }] : []),
    ]
  }
  return [
    { label: i.kind === 'folder' ? 'Ouvrir' : editsInEditor(i) ? 'Modifier' : opensInEditor(i) ? 'Ouvrir' : 'Aperçu', icon: i.kind === 'folder' ? mdiFolderOutline : editsInEditor(i) ? mdiFileDocumentEditOutline : mdiEyeOutline, run: () => openItem(i) },
    ...(opensInEditor(i) && officeInfo(i)!.convertTo && !phone ? [{ label: 'Convertir pour modifier', icon: mdiFileSwapOutline, run: () => convert(i) }] : []),
    ...(i.kind === 'file' ? [{ label: 'Télécharger', icon: mdiDownloadOutline, run: () => download([i]) }] : []),
    ...(i.role === 'owner' ? [{ label: 'Partager', icon: mdiAccountPlusOutline, run: () => Object.assign(shareDialog, { open: true, item: i }) }] : []),
    ...(canEditItem(i) ? [{ label: 'Renommer', icon: mdiPencilOutline, run: () => askName(i) }] : []),
    ...(canRemove(i) ? [{ label: 'Déplacer', icon: mdiFolderMoveOutline, run: () => askMove([i]) }] : []),
    { label: 'Détails', icon: mdiInformationOutline, run: () => Object.assign(details, { open: true, item: i }) },
    ...(canRemove(i) ? [{ label: 'Mettre à la corbeille', icon: mdiTrashCanOutline, danger: true, run: () => trash([i]) }] : []),
  ] as { label: string, icon: string, danger?: boolean, run: () => unknown }[]
})
function toggle(i: DriveItem) { const s = new Set(picked.value); if (!s.delete(i.id)) s.add(i.id); picked.value = s }
const allPicked = computed(() => items.value.length > 0 && picked.value.size === items.value.length)
const toggleAll = () => { picked.value = allPicked.value ? new Set() : new Set(items.value.map(i => i.id)) }

const empty = computed(() => {
  if (query.value) return { icon: mdiMagnify, title: 'Aucun résultat', text: `Rien ne correspond à « ${query.value} » dans vos fichiers et ceux qu'on vous a partagés.` }
  if (inTrash.value) return { icon: mdiTrashCanOutline, title: 'La corbeille est vide', text: `Les éléments supprimés restent ici ${DRIVE_TRASH_DAYS} jours.` }
  if (folderId.value) return { icon: mdiFolderOutline, title: 'Ce dossier est vide', text: canAdd.value ? 'Glissez des fichiers ici ou utilisez « Envoyer ».' : 'Rien n\'a encore été ajouté.' }
  if (view.value === 'shared') return { icon: mdiAccountMultipleOutline, title: 'Rien de partagé pour l\'instant', text: 'Les fichiers et dossiers que vos collègues partagent avec vous apparaîtront ici.' }
  return { icon: mdiFolderOutline, title: 'Déposez vos premiers fichiers', text: `Ils restent privés tant que vous ne les partagez pas. ${driveSize(DRIVE_MAX_FILE_BYTES)} par fichier au plus.` }
})
</script>

<template>
  <div class="zk-page zk-fi" @dragenter="onEnter" @dragleave="onLeave" @dragover="e => isFiles(e) && e.preventDefault()" @drop.prevent="onDrop">
    <PageHeader :icon="mdiFolderOutline" title="Fichiers" subtitle="Les documents de votre organisation, rangés et partagés au même endroit.">
      <template #actions>
        <v-btn v-if="!office || phone" variant="outlined" rounded="lg" :prepend-icon="mdiFolderPlusOutline" :disabled="!canAdd" data-test="new-folder" @click="askName(null)">Nouveau dossier</v-btn>
        <v-menu v-else location="bottom end">
          <template #activator="{ props: p }">
            <v-btn v-bind="p" variant="outlined" rounded="lg" :prepend-icon="mdiPlus" :append-icon="mdiChevronDown" :disabled="!canAdd" data-test="new">Nouveau</v-btn>
          </template>
          <v-list density="comfortable" min-width="230">
            <v-list-item v-for="d in NEW_DOCUMENTS" :key="d.ext" :title="d.label" :data-test="`new-${d.ext}`" @click="askName(null, d)"><template #prepend><DriveItemIcon :item="{ kind: 'file', name: `x.${d.ext}` }" class="mr-4" /></template></v-list-item>
            <v-divider class="my-1" />
            <v-list-item title="Dossier" data-test="new-folder" @click="askName(null)"><template #prepend><DriveItemIcon :item="{ kind: 'folder', name: '' }" class="mr-4" /></template></v-list-item>
          </v-list>
        </v-menu>
        <v-menu location="bottom end">
          <template #activator="{ props: p }">
            <v-btn v-bind="p" color="primary" variant="flat" rounded="lg" :prepend-icon="mdiTrayArrowUp" :append-icon="mdiChevronDown" :disabled="!canAdd" :loading="placing" data-test="upload">Envoyer</v-btn>
          </template>
          <v-list density="comfortable" min-width="220">
            <v-list-item :prepend-icon="mdiFileUploadOutline" title="Des fichiers" @click="fileInput?.click()" />
            <v-list-item :prepend-icon="mdiFolderUploadOutline" title="Un dossier" @click="dirInput?.click()" />
          </v-list>
        </v-menu>
      </template>
    </PageHeader>
    <input ref="fileInput" type="file" multiple hidden aria-label="Choisir des fichiers" data-test="file-input" @change="onPick">
    <input ref="dirInput" type="file" webkitdirectory hidden aria-label="Choisir un dossier" @change="onPick">

    <div class="zk-fi__top">
      <nav class="zk-fi__views" aria-label="Emplacements">
        <button v-for="v in ([['mine', 'Mes fichiers', mdiHomeOutline], ['shared', 'Partagés', mdiAccountMultipleOutline], ['trash', 'Corbeille', mdiTrashCanOutline]] as const)" :key="v[0]" type="button" :class="{ 'is-active': (folderId ? (data?.mine === false ? 'shared' : 'mine') : view) === v[0] }" :aria-current="view === v[0] && !folderId ? 'page' : undefined" :data-test="`view-${v[0]}`" @click="goView(v[0])">
          <v-icon :icon="v[2]" size="18" /><span>{{ v[1] }}<span v-if="v[0] === 'shared'" class="zk-fi__long"> avec moi</span></span>
        </button>
      </nav>
      <button v-if="usage" type="button" class="zk-fi__usage" data-test="usage" :aria-label="`Stockage : ${driveSize(usage.used)} utilisés sur ${driveSize(usage.limit)}`" @click="storageOpen = true">
        <v-icon :icon="mdiDatabaseOutline" size="18" />
        <span class="zk-fi__bar"><i :class="{ 'is-full': usedPct > 90 }" :style="{ width: `${Math.max(usedPct, usage.used ? 2 : 0)}%` }" /></span>
        <span class="zk-tabular">{{ driveSize(usage.used) }} sur {{ driveSize(usage.limit) }}</span>
      </button>
    </div>

    <section class="zk-panel zk-fi__panel" :aria-busy="loading">
      <!-- Sélection en cours : ses actions remplacent la barre d'outils -->
      <div v-if="picked.size" class="zk-fi__tools is-selection" role="toolbar" aria-label="Actions sur la sélection">
        <v-btn :icon="mdiClose" size="small" variant="text" aria-label="Annuler la sélection" @click="picked = new Set()" />
        <strong aria-live="polite">{{ picked.size }} sélectionné{{ picked.size > 1 ? 's' : '' }}</strong>
        <v-spacer />
        <template v-if="inTrash">
          <v-btn variant="text" :prepend-icon="mdiRestore" @click="restore(chosen)">Restaurer</v-btn>
          <v-btn v-if="chosen.every(i => i.role === 'owner')" variant="text" color="error" :prepend-icon="mdiDeleteForeverOutline" @click="askPurge(chosen)">Supprimer</v-btn>
        </template>
        <template v-else>
          <v-btn v-if="chosen.every(i => i.kind === 'file')" variant="text" :prepend-icon="mdiDownloadOutline" @click="download(chosen)">Télécharger</v-btn>
          <template v-if="chosen.every(canRemove)">
            <v-btn variant="text" :prepend-icon="mdiFolderMoveOutline" @click="askMove(chosen)">Déplacer</v-btn>
            <v-btn variant="text" color="error" :prepend-icon="mdiTrashCanOutline" data-test="bulk-trash" @click="trash(chosen)">Corbeille</v-btn>
          </template>
        </template>
      </div>
      <div v-else class="zk-fi__tools">
        <nav v-if="crumbs.length && !query" class="zk-fi__crumbs" aria-label="Fil d'Ariane">
          <template v-for="(c, n) in crumbs" :key="c.id ?? 'root'">
            <v-icon v-if="n" :icon="mdiChevronRight" size="18" class="zk-subtle" />
            <strong v-if="n === crumbs.length - 1" aria-current="page">{{ c.name }}</strong>
            <button v-else type="button" @click="goCrumb(c)" @dragover="e => isMove(e) && (c.id || data?.mine) && e.preventDefault()" @drop="onCrumbDrop($event, c)">{{ c.name }}</button>
          </template>
        </nav>
        <span v-else-if="inTrash" class="zk-fi__note">Suppression définitive après {{ DRIVE_TRASH_DAYS }} jours.</span>
        <span v-else-if="query" class="zk-fi__note" aria-live="polite">{{ loading ? 'Recherche…' : `${items.length} résultat${items.length > 1 ? 's' : ''}` }}</span>
        <v-spacer />
        <v-btn v-if="inTrash && items.some(i => i.role === 'owner')" variant="text" color="error" :prepend-icon="mdiDeleteForeverOutline" data-test="empty-trash" @click="askPurge([], true)">Vider la corbeille</v-btn>
        <v-text-field v-if="!inTrash" v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher un fichier" aria-label="Rechercher un fichier" variant="outlined" density="compact" hide-details clearable class="zk-fi__search" data-test="file-search" />
        <v-btn-toggle v-model="mode" mandatory density="compact" variant="outlined" divided rounded="lg" color="primary" class="zk-fi__mode">
          <v-btn value="list" :icon="mdiFormatListBulleted" aria-label="Vue en liste" /><v-btn value="grid" :icon="mdiViewGridOutline" aria-label="Vue en cartes" />
        </v-btn-toggle>
      </div>

      <div v-if="loading && !data" class="pa-4"><v-skeleton-loader v-for="n in 5" :key="n" type="list-item-avatar" /></div>
      <div v-else-if="failure" class="zk-fi__state">
        <EmptyState :icon="mdiCloudAlertOutline" tone="error" title="Impossible d'afficher ce contenu" :text="failure">
          <v-btn variant="tonal" @click="load()">Réessayer</v-btn><v-btn v-if="folderId" variant="text" @click="goView('mine')">Mes fichiers</v-btn>
        </EmptyState>
      </div>
      <div v-else-if="!items.length" class="zk-fi__state" data-test="files-empty">
        <EmptyState :icon="empty.icon" :title="empty.title" :text="empty.text"><v-btn v-if="canAdd" color="primary" variant="flat" rounded="lg" :prepend-icon="mdiTrayArrowUp" @click="fileInput?.click()">Envoyer des fichiers</v-btn></EmptyState>
      </div>

      <!-- Liste -->
      <table v-else-if="mode === 'list'" class="zk-fi__table">
        <thead>
          <tr>
            <th class="is-check"><v-checkbox-btn :model-value="allPicked" :indeterminate="picked.size > 0 && !allPicked" density="compact" aria-label="Tout sélectionner" @update:model-value="toggleAll" /></th>
            <th :aria-sort="sort.by === 'name' ? (sort.desc ? 'descending' : 'ascending') : undefined"><button type="button" @click="setSort('name')">Nom<v-icon v-if="sort.by === 'name'" :icon="sort.desc ? mdiArrowDown : mdiArrowUp" size="14" /></button></th>
            <th class="is-owner">Propriétaire</th>
            <th class="is-date" :aria-sort="sort.by === 'updated' ? (sort.desc ? 'descending' : 'ascending') : undefined"><button v-if="!inTrash" type="button" @click="setSort('updated')">Modifié<v-icon v-if="sort.by === 'updated'" :icon="sort.desc ? mdiArrowDown : mdiArrowUp" size="14" /></button><template v-else>Temps restant</template></th>
            <th class="is-size" :aria-sort="sort.by === 'size' ? (sort.desc ? 'descending' : 'ascending') : undefined"><button type="button" @click="setSort('size')">Taille<v-icon v-if="sort.by === 'size'" :icon="sort.desc ? mdiArrowDown : mdiArrowUp" size="14" /></button></th>
            <th class="is-act"><span class="zk-fi__sr">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="i in items" :key="i.id" :class="{ 'is-picked': picked.has(i.id), 'is-over': overId === i.id }" :draggable="!inTrash && canRemove(i)" data-test="file-row" :data-name="i.name" @contextmenu.prevent="openMenu($event, i)" @dblclick="openItem(i)" @dragstart="onDragStart($event, i)" @dragover="onOver($event, i)" @dragleave="overId = null" @drop="onDropOn($event, i)">
            <td class="is-check"><v-checkbox-btn :model-value="picked.has(i.id)" density="compact" :aria-label="`Sélectionner ${i.name}`" @update:model-value="toggle(i)" /></td>
            <td class="is-name">
              <button type="button" :disabled="inTrash" @click="openItem(i)">
                <DriveItemIcon :item="i" />
                <span class="zk-fi__nm"><span class="zk-fi__label"><span :title="i.name">{{ i.name }}</span><v-icon v-if="i.shared" :icon="mdiAccountMultiple" size="15" class="zk-subtle" aria-label="Partagé" /></span><small>{{ metaOf(i) }} · {{ inTrash ? `${daysLeft(i)} j restants` : formatListDate(i.updatedAt) }}</small></span>
                <v-chip v-if="i.editors.length" size="x-small" color="primary" variant="tonal" :prepend-icon="mdiPencil" class="zk-fi__live" :title="`En cours de modification par ${i.editors.join(', ')}`" data-test="live">{{ i.editors.length > 1 ? `${i.editors.length} personnes` : i.editors[0] }}</v-chip>
              </button>
            </td>
            <td class="is-owner"><span><UserAvatar :id="i.owner.id" :name="i.owner.name" :src="i.owner.avatarUrl" :size="24" />{{ mine(i) ? 'Vous' : i.owner.name }}</span></td>
            <td class="is-date zk-tabular">{{ inTrash ? `${daysLeft(i)} jour${daysLeft(i) > 1 ? 's' : ''}` : formatListDate(i.updatedAt) }}</td>
            <td class="is-size zk-tabular">{{ metaOf(i) }}</td>
            <td class="is-act"><v-btn :icon="mdiDotsVertical" size="small" variant="text" :aria-label="`Actions pour ${i.name}`" aria-haspopup="menu" data-test="file-menu" @click.stop="openMenu($event, i)" /></td>
          </tr>
        </tbody>
      </table>

      <!-- Cartes -->
      <ul v-else class="zk-fi__grid">
        <li v-for="i in items" :key="i.id" class="zk-fi__card" :class="{ 'is-picked': picked.has(i.id), 'is-over': overId === i.id }" :draggable="!inTrash && canRemove(i)" @contextmenu.prevent="openMenu($event, i)" @dragstart="onDragStart($event, i)" @dragover="onOver($event, i)" @dragleave="overId = null" @drop="onDropOn($event, i)">
          <button type="button" class="zk-fi__thumb" :disabled="inTrash" :aria-label="`Ouvrir ${i.name}`" @click="openItem(i)">
            <img v-if="driveType(i) === 'image' && i.size < 4_000_000 && !inTrash" :src="driveContentUrl(base, i.id)" alt="" loading="lazy" draggable="false">
            <DriveItemIcon v-else :item="i" :size="52" />
          </button>
          <v-checkbox-btn class="zk-fi__pick" :model-value="picked.has(i.id)" density="compact" :aria-label="`Sélectionner ${i.name}`" @update:model-value="toggle(i)" />
          <div class="zk-fi__cap">
            <span class="zk-fi__nm"><span class="zk-fi__label"><span :title="i.name">{{ i.name }}</span><v-icon v-if="i.shared" :icon="mdiAccountMultiple" size="15" class="zk-subtle" aria-label="Partagé" /></span><small>{{ metaOf(i) }}</small></span>
            <v-btn :icon="mdiDotsVertical" size="x-small" variant="text" :aria-label="`Actions pour ${i.name}`" aria-haspopup="menu" @click.stop="openMenu($event, i)" />
          </div>
        </li>
      </ul>
    </section>

    <div v-if="dragDepth > 0" class="zk-fi__drop" :class="{ 'is-no': !canAdd }"><div><v-icon :icon="mdiTrayArrowUp" size="40" /><strong>{{ canAdd ? `Déposez pour envoyer dans « ${data?.folder?.name ?? 'Mes fichiers'} »` : 'Vous ne pouvez pas ajouter de fichiers ici' }}</strong></div></div>

    <v-menu v-model="menu.open" :target="menu.at" location="bottom end">
      <v-list density="comfortable" min-width="230" data-test="file-actions">
        <v-list-item v-for="a in actions" :key="a.label" :prepend-icon="a.icon" :title="a.label" :base-color="a.danger ? 'error' : undefined" @click="a.run()" />
      </v-list>
    </v-menu>

    <v-dialog v-model="nameDialog.open" max-width="440">
      <v-card rounded="lg">
        <form @submit.prevent="saveName">
          <v-card-title class="pt-5 px-6">{{ nameDialog.item ? 'Renommer' : nameDialog.ext ? NEW_DOCUMENTS.find(d => d.ext === nameDialog.ext)!.label : 'Nouveau dossier' }}</v-card-title>
          <v-card-text class="px-6 pb-2"><v-text-field ref="nameInput" v-model="nameDialog.value" label="Nom" variant="outlined" maxlength="120" :error-messages="nameDialog.error" autocomplete="off" data-test="name-input" @update:model-value="nameDialog.error = ''" /></v-card-text>
          <v-card-actions class="px-6 pb-5"><v-spacer /><v-btn variant="text" @click="nameDialog.open = false">Annuler</v-btn><v-btn type="submit" color="primary" variant="flat" :loading="nameDialog.busy" data-test="name-save">{{ nameDialog.item ? 'Renommer' : 'Créer' }}</v-btn></v-card-actions>
        </form>
      </v-card>
    </v-dialog>

    <v-dialog v-model="purge.open" max-width="440">
      <v-card rounded="lg">
        <v-card-title class="pt-5 px-6">{{ purge.all ? 'Vider la corbeille ?' : 'Supprimer définitivement ?' }}</v-card-title>
        <v-card-text class="px-6 pb-2">{{ purge.all ? 'Tous vos éléments dans la corbeille seront effacés' : purge.items.length > 1 ? `Ces ${purge.items.length} éléments seront effacés` : `« ${purge.items[0]?.name} » sera effacé` }}, avec leur contenu, y compris ce que d'autres personnes ont ajouté dans vos dossiers. Cette action est irréversible.</v-card-text>
        <v-card-actions class="px-6 pb-5"><v-spacer /><v-btn variant="text" @click="purge.open = false">Annuler</v-btn><v-btn color="error" variant="flat" :loading="purge.busy" data-test="purge-confirm" @click="doPurge">Supprimer</v-btn></v-card-actions>
      </v-card>
    </v-dialog>

    <DriveShareDialog v-if="orgId" v-model="shareDialog.open" :base="base" :org-id="orgId" :item="shareDialog.item" @saved="load(true); say('Accès enregistrés.')" />
    <DriveMoveDialog v-model="moveDialog.open" :base="base" :items="moveDialog.items" @move="(id, name) => moveTo(moveDialog.items, id, name)" />
    <DriveDetailsDialog v-model="details.open" :base="base" :item="details.item" />
    <DriveStorageDialog v-model="storageOpen" :base="base" :usage="usage" @saved="loadUsage(); say('Limite enregistrée.')" />
    <DrivePreviewDialog v-model="previewOpen" v-model:item-id="previewId" :base="base" :items="previewItems" />

    <v-snackbar v-model="toast.show" :color="toast.error ? 'error' : undefined" :timeout="6000">
      {{ toast.text }}
      <template v-if="toast.undo" #actions><v-btn variant="text" data-test="undo" @click="toast.show = false; toast.undo?.()">Annuler</v-btn></template>
    </v-snackbar>
  </div>
</template>

<style scoped lang="scss">
$line: rgba(var(--v-border-color), var(--v-border-opacity));
$muted: rgba(var(--v-theme-on-surface), .62);

.zk-fi {
  position: relative; min-height: 100%;
  &__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  &__top { display: flex; align-items: center; justify-content: space-between; gap: 12px 24px; flex-wrap: wrap; margin-bottom: 14px; }
  &__views {
    display: flex; gap: 4px; max-width: 100%; padding: 4px; overflow-x: auto; scrollbar-width: none; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), .05);
    button { display: flex; align-items: center; gap: 8px; min-height: 38px; padding: 0 14px; font: inherit; font-size: .88rem; font-weight: 500; white-space: nowrap; color: $muted; background: none; border: 0; border-radius: var(--zk-radius); cursor: pointer; &:hover { color: rgb(var(--v-theme-on-surface)); } &.is-active { color: rgb(var(--v-theme-primary)); font-weight: 600; background: rgb(var(--v-theme-surface)); box-shadow: var(--zk-shadow-1); } }
  }
  &__usage { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 10px; font: inherit; font-size: .84rem; color: $muted; background: none; border: 0; border-radius: var(--zk-radius); cursor: pointer; &:hover { background: rgba(var(--v-theme-on-surface), .05); } }
  &__bar { width: 96px; height: 6px; overflow: hidden; border-radius: 3px; background: rgba(var(--v-theme-on-surface), .12); i { display: block; height: 100%; border-radius: 3px; background: rgb(var(--v-theme-primary)); &.is-full { background: rgb(var(--v-theme-error)); } } }

  &__panel { overflow: hidden; }
  &__tools { display: flex; align-items: center; gap: 10px; min-height: 60px; padding: 8px 14px; border-bottom: 1px solid $line; &.is-selection { background: rgba(var(--v-theme-primary), .08); strong { font-size: .92rem; } } }
  &__crumbs { display: flex; align-items: center; gap: 2px; min-width: 0; flex-wrap: wrap; font-size: .92rem; button, strong { max-width: 220px; padding: 6px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } button { font: inherit; color: $muted; background: none; border: 0; border-radius: var(--zk-radius); cursor: pointer; &:hover { color: rgb(var(--v-theme-on-surface)); background: rgba(var(--v-theme-on-surface), .06); } } }
  &__note { font-size: .88rem; color: $muted; padding-left: 6px; }
  &__search { flex: 0 1 280px; min-width: 150px; }
  &__mode { flex: none; }
  &__state { padding: 40px 16px 56px; }

  &__table {
    width: 100%; table-layout: fixed; border-collapse: collapse; font-size: .9rem;
    th { height: 40px; padding: 0 12px; text-align: left; font-size: .78rem; font-weight: 600; color: $muted; border-bottom: 1px solid $line; button { display: inline-flex; align-items: center; gap: 4px; padding: 4px 0; font: inherit; color: inherit; background: none; border: 0; cursor: pointer; &:hover { color: rgb(var(--v-theme-on-surface)); } } }
    td { height: 54px; padding: 0 12px; border-bottom: 1px solid $line; color: $muted; }
    tbody tr { transition: background-color .12s; &:last-child td { border-bottom: 0; } &:hover { background: rgba(var(--v-theme-on-surface), .03); } &.is-picked { background: rgba(var(--v-theme-primary), .08); } &.is-over { background: rgba(var(--v-theme-primary), .16); box-shadow: inset 0 0 0 2px rgb(var(--v-theme-primary)); } }
    .is-check { width: 52px; padding-right: 0; }
    .is-owner { width: 20%; span { display: flex; align-items: center; gap: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
    .is-date { width: 130px; } .is-size { width: 116px; } .is-act { width: 56px; padding: 0 8px; text-align: right; }
    .is-name { small { display: none; } button { display: flex; align-items: center; gap: 12px; max-width: 100%; min-height: 40px; padding: 0; font: inherit; text-align: left; color: rgb(var(--v-theme-on-surface)); background: none; border: 0; cursor: pointer; &:hover:not(:disabled) .zk-fi__label > span { text-decoration: underline; text-underline-offset: 3px; } &:disabled { cursor: default; } } }
  }
  &__nm { min-width: 0; display: flex; flex-direction: column; line-height: 1.35; small { font-size: .78rem; color: $muted; } }
  &__live { flex: none; max-width: 160px; }
  &__label { display: flex; align-items: center; gap: 6px; min-width: 0; font-weight: 500; > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }

  &__grid { list-style: none; margin: 0; padding: 14px; display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; }
  &__card { position: relative; min-width: 0; overflow: hidden; border: 1px solid $line; border-radius: var(--zk-radius); transition: border-color .12s; &:hover { border-color: rgba(var(--v-theme-primary), .5); } &.is-picked { border-color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .06); } &.is-over { box-shadow: 0 0 0 2px rgb(var(--v-theme-primary)); } }
  &__thumb { display: grid; place-items: center; width: 100%; height: 128px; padding: 0; overflow: hidden; background: rgba(var(--v-theme-on-surface), .035); border: 0; cursor: pointer; img { width: 100%; height: 100%; object-fit: cover; } &:disabled { cursor: default; } }
  &__pick { position: absolute; top: 6px; left: 6px; width: auto; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface)); }
  &__cap { display: flex; align-items: center; gap: 4px; padding: 10px 6px 10px 12px; .zk-fi__nm { flex: 1; font-size: .88rem; } }

  &__drop { position: fixed; inset: 0; z-index: 1400; display: grid; place-items: center; pointer-events: none; background: rgba(var(--v-theme-background), .82); > div { display: flex; flex-direction: column; align-items: center; gap: 12px; margin: 24px; padding: 40px 56px; text-align: center; color: rgb(var(--v-theme-primary)); background: rgb(var(--v-theme-surface)); border: 2px dashed currentColor; border-radius: var(--zk-radius); } &.is-no > div { color: rgb(var(--v-theme-error)); } }

  @media (max-width: 899px) { &__table .is-owner { display: none; } }
  @media (max-width: 699px) {
    &__table { .is-date, .is-size { display: none; } .is-name small { display: block; } td { height: 62px; } thead { display: none; } .is-check { width: 46px; padding-left: 6px; } }
    &__tools { flex-wrap: wrap; padding: 8px 10px; &.is-selection .v-btn:not(.v-btn--icon) { padding: 0 8px; } }
    &__search { flex: 1 1 160px; }
    &__crumbs { flex-basis: 100%; }
    &__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 10px; }
    &__usage { padding: 0 4px; }
    &__views { width: 100%; button { flex: 1 1 auto; justify-content: center; padding: 0 8px; .v-icon { display: none; } } }
    &__long { display: none; }
  }
}
</style>
