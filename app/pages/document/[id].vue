<script setup lang="ts">
import { mdiFileAlertOutline, mdiArrowLeft, mdiDownloadOutline, mdiFileSwapOutline, mdiInformationOutline, mdiClose } from '@mdi/js'
import { useTheme } from 'vuetify'

definePageMeta({ layout: 'editor' })

interface Opening { office: string, config: Record<string, unknown>, name: string, parentId: string | null, editing: boolean, readOnlyReason: 'quota' | 'format' | 'mobile' | null }
interface DocEditor { destroyEditor: () => void }
declare global { interface Window { DocsAPI?: { DocEditor: new (id: string, config: object) => DocEditor } } }

const route = useRoute()
const session = useSession()
const theme = useTheme()
const phone = isPhone()
const id = String(route.params.id)
// Le lien porte l'organisation du document : il s'ouvre même si une autre organisation est affichée.
const orgId = computed(() => session.orgs.value.find(o => o.id === route.query.org)?.id ?? session.currentOrg.value?.id)
const base = computed(() => `/api/orgs/${orgId.value}/drive`)

const open = ref<Opening | null>(null)
const ready = ref(false)
const failure = ref<{ title: string, text: string, download: boolean } | null>(null)
const name = ref('Document')
const unsaved = ref(false)
const notice = ref(false)
useHead({ title: () => `${unsaved.value ? '• ' : ''}${name.value}` })

let editor: DocEditor | null = null
let gone = false

function loadApi(url: string) {
  return new Promise<void>((resolve, reject) => {
    if (window.DocsAPI) return resolve()
    const s = document.createElement('script')
    s.src = `${url}/web-apps/apps/api/documents/api.js`
    s.onload = () => (window.DocsAPI ? resolve() : reject(new Error('api')))
    s.onerror = () => { s.remove(); reject(new Error('api')) }
    document.head.append(s)
  })
}

// Enregistrement régulier dans ZALEKO : 8 s après une première modification, puis au plus une fois par minute tant que le document change.
let saveTimer: ReturnType<typeof setTimeout> | undefined
let lastSave = 0
function planSave() {
  saveTimer ??= setTimeout(() => {
    saveTimer = undefined; lastSave = Date.now()
    api(`${base.value}/items/${id}/save`, { method: 'POST' }).catch(() => {}) // sans gravité : le document est aussi enregistré à la fermeture
  }, Math.max(8000, lastSave + 60_000 - Date.now()))
}

const leave = () => navigateTo(open.value?.parentId ? { path: '/fichiers', query: { dossier: open.value.parentId } } : '/fichiers')

async function start() {
  failure.value = null; ready.value = false
  editor?.destroyEditor(); editor = null
  let o: Opening
  try {
    o = await api<Opening>(`${base.value}/items/${id}/editor`, { method: 'POST', body: { mobile: phone, dark: theme.global.current.value.dark } })
  } catch (e) {
    failure.value = { title: 'Ce document ne peut pas être ouvert', text: driveError(e), download: codeOf(e) === 'OFFICE_OFF' }
    return
  }
  open.value = o; name.value = o.name; notice.value = !!o.readOnlyReason && !(phone && o.readOnlyReason === 'format')
  try { await loadApi(o.office) } catch {
    failure.value = { title: 'L\'éditeur ne répond pas', text: 'Votre document est intact. Réessayez dans un instant, ou téléchargez-le.', download: true }
    return
  }
  if (gone) return
  editor = new window.DocsAPI!.DocEditor('zk-editor', {
    ...o.config, width: '100%', height: '100%',
    events: {
      onDocumentReady: () => { ready.value = true },
      onAppReady: () => { ready.value = true },
      onDocumentStateChange: (e: { data: boolean }) => { unsaved.value = e.data; if (!e.data && o.editing) planSave() },
      onRequestClose: leave,
      // Session terminée ou document changé pendant une longue absence : on repart de la dernière version enregistrée.
      onOutdatedVersion: () => start(),
      onRequestRefreshFile: () => start(),
      onMetaChange: (e: { data?: { title?: string } }) => { if (e.data?.title) name.value = e.data.title },
      ...(o.editing ? { onRequestRename: async (e: { data: string }) => {
        const ext = name.value.slice(name.value.lastIndexOf('.'))
        try { name.value = (await api<DriveItem>(`${base.value}/items/${id}`, { method: 'PATCH', body: { name: e.data.endsWith(ext) ? e.data : `${e.data}${ext}` } })).name } catch (x) { problem.value = driveError(x) }
      } } : {}),
      onError: (e: { data: { errorCode: number, errorDescription: string } }) => { console.error('éditeur', e.data.errorCode, e.data.errorDescription); ready.value = true },
    },
  })
}

const problem = ref('')
const converting = ref(false)
async function convert() {
  converting.value = true
  try {
    const copy = await api<DriveItem>(`${base.value}/items/${id}/convert`, { method: 'POST', timeout: 120_000 })
    await navigateTo({ path: `/document/${copy.id}`, query: { org: orgId.value } }, { replace: true })
  } catch (e) { problem.value = driveError(e) } finally { converting.value = false }
}

onMounted(start)
onBeforeUnmount(() => { gone = true; clearTimeout(saveTimer); editor?.destroyEditor() })
</script>

<template>
  <div class="zk-doc">
    <div v-if="failure" class="zk-doc__state">
      <EmptyState :icon="mdiFileAlertOutline" tone="error" :title="failure.title" :text="failure.text">
        <v-btn color="primary" variant="flat" @click="start">Réessayer</v-btn>
        <v-btn v-if="failure.download" variant="tonal" :prepend-icon="mdiDownloadOutline" :href="driveContentUrl(base, id, { download: true })" download>Télécharger</v-btn>
        <v-btn variant="text" :prepend-icon="mdiArrowLeft" @click="leave">Retour aux fichiers</v-btn>
      </EmptyState>
    </div>
    <template v-else>
      <!-- L'éditeur mobile n'a pas de bouton de sortie. -->
      <div v-if="phone" class="zk-doc__bar"><v-btn :icon="mdiArrowLeft" variant="text" size="small" aria-label="Retour aux fichiers" data-test="doc-back" @click="leave" /><span class="text-truncate">{{ name }}</span></div>
      <div v-if="notice && open" class="zk-doc__notice" role="status" data-test="doc-notice">
        <v-icon :icon="mdiInformationOutline" size="18" />
        <span v-if="open.readOnlyReason === 'format'">Ancien format, ouvert en lecture seule. Une copie convertie sera modifiable ; l'original reste intact.</span>
        <span v-else-if="open.readOnlyReason === 'mobile'">Lecture seule sur téléphone. Ouvrez ce document sur un ordinateur pour le modifier.</span>
        <span v-else>L'espace de l'organisation est plein : ce document s'ouvre en lecture seule.</span>
        <v-btn v-if="open.readOnlyReason === 'format'" size="small" color="primary" variant="flat" :prepend-icon="mdiFileSwapOutline" :loading="converting" data-test="doc-convert" @click="convert">Convertir et modifier</v-btn>
        <v-btn :icon="mdiClose" size="x-small" variant="text" aria-label="Masquer ce message" @click="notice = false" />
      </div>
      <div class="zk-doc__stage">
        <div id="zk-editor" />
        <div v-if="!ready" class="zk-doc__wait"><v-progress-circular indeterminate color="primary" /><p>Ouverture de {{ name }}…</p><v-btn variant="text" size="small" @click="leave">Annuler</v-btn></div>
      </div>
    </template>
    <v-snackbar :model-value="!!problem" color="error" :timeout="6000" @update:model-value="problem = ''">{{ problem }}</v-snackbar>
  </div>
</template>

<style scoped lang="scss">
.zk-doc {
  height: 100dvh; display: flex; flex-direction: column; overflow: hidden;
  &__state { margin: auto; }
  &__stage { position: relative; flex: 1; min-height: 0; :deep(iframe) { display: block; border: 0; } }
  &__wait { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; background: rgb(var(--v-theme-background)); p { margin: 0; color: rgba(var(--v-theme-on-surface), .7); } }
  &__bar { display: flex; align-items: center; gap: 6px; padding: 4px 8px; font-weight: 600; background: rgb(var(--v-theme-surface)); border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__notice { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 14px; font-size: .88rem; border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); background: rgb(var(--v-theme-surface)); span { flex: 1 1 260px; } }
}
</style>
