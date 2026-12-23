<script setup lang="ts">
import { mdiChevronDown, mdiChevronUp, mdiClose, mdiCheckCircle, mdiAlertCircleOutline, mdiRefresh, mdiHelpCircleOutline, mdiTrayArrowUp } from '@mdi/js'
import { driveSize } from '../../../shared/utils/drive'

// Suivi des envois, visible sur toutes les pages : un envoi continue quand on navigue.
const { jobs, active, resolve, cancel, retry, clear } = useDriveUploads()
const open = ref(true)
const conflicts = computed(() => jobs.value.filter(j => j.status === 'conflict').length)
const pending = computed(() => jobs.value.filter(j => j.status === 'uploading' || j.status === 'queued').length)
const done = computed(() => jobs.value.filter(j => j.status === 'done').length)
const failed = computed(() => jobs.value.filter(j => j.status === 'error').length)
const percent = computed(() => {
  const on = jobs.value.filter(j => j.status !== 'error' && j.status !== 'conflict')
  const total = on.reduce((a, j) => a + j.size, 0)
  return total ? Math.round(on.reduce((a, j) => a + (j.status === 'done' ? j.size : j.sent), 0) / total * 100) : 0
})
const title = computed(() => {
  if (pending.value) return `Envoi de ${pending.value} fichier${pending.value > 1 ? 's' : ''}… ${percent.value} %`
  if (conflicts.value) return `${conflicts.value} fichier${conflicts.value > 1 ? 's' : ''} à vérifier`
  if (failed.value) return `${failed.value} échec${failed.value > 1 ? 's' : ''} d'envoi`
  return `${done.value} fichier${done.value > 1 ? 's envoyés' : ' envoyé'}`
})
watch(conflicts, (n) => { if (n) open.value = true })

// Ce qui attend une réponse en premier, puis les échecs, les envois en cours et enfin les terminés.
const ORDER = { conflict: 0, error: 1, uploading: 2, queued: 3, done: 4 }
const sorted = computed(() => [...jobs.value].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.id - b.id))
// Tout est arrivé sans souci : le suivi se ferme seul.
let closing: ReturnType<typeof setTimeout> | undefined
watch(() => jobs.value.length > 0 && done.value === jobs.value.length, (all) => { clearTimeout(closing); if (all) closing = setTimeout(clear, 8000) })
onBeforeUnmount(() => clearTimeout(closing))

const warn = (e: BeforeUnloadEvent) => { if (active.value) e.preventDefault() }
onMounted(() => window.addEventListener('beforeunload', warn))
onBeforeUnmount(() => window.removeEventListener('beforeunload', warn))
</script>

<template>
  <section v-if="jobs.length" class="zk-up" aria-label="Envois de fichiers" data-test="upload-tray">
    <header class="zk-up__head">
      <v-icon :icon="conflicts ? mdiHelpCircleOutline : pending ? mdiTrayArrowUp : failed ? mdiAlertCircleOutline : mdiCheckCircle" size="20" :color="conflicts ? 'warning' : failed && !pending ? 'error' : 'primary'" />
      <strong aria-live="polite">{{ title }}</strong>
      <v-btn :icon="open ? mdiChevronDown : mdiChevronUp" size="small" variant="text" :aria-label="open ? 'Réduire' : 'Afficher le détail'" :aria-expanded="open" @click="open = !open" />
      <v-btn v-if="!pending && !conflicts" :icon="mdiClose" size="small" variant="text" aria-label="Fermer" data-test="upload-close" @click="clear" />
    </header>
    <v-progress-linear v-if="pending" :model-value="percent" color="primary" height="3" aria-label="Avancement des envois" />
    <ul v-show="open" class="zk-up__list">
      <li v-for="j in sorted" :key="j.id" class="zk-up__job">
        <DriveItemIcon :item="{ kind: 'file', name: j.name }" :size="22" />
        <div class="zk-up__txt">
          <span class="zk-up__name" :title="j.name">{{ j.name }}</span>
          <span v-if="j.status === 'error'" class="zk-up__sub is-error">{{ j.error }}</span>
          <span v-else-if="j.status === 'conflict'" class="zk-up__sub">Ce nom existe déjà à cet endroit.</span>
          <span v-else class="zk-up__sub zk-tabular">{{ j.status === 'done' ? driveSize(j.size) : j.status === 'queued' ? 'En attente' : `${driveSize(j.sent)} sur ${driveSize(j.size)}` }}</span>
          <div v-if="j.status === 'conflict'" class="zk-up__ask">
            <v-btn v-if="!j.conflictFolder" size="small" color="primary" variant="flat" data-test="conflict-replace" @click="resolve(j, 'replace')">Remplacer</v-btn>
            <v-btn size="small" variant="tonal" data-test="conflict-both" @click="resolve(j, 'rename')">Garder les deux</v-btn>
            <v-btn size="small" variant="text" @click="cancel(j)">Ignorer</v-btn>
          </div>
        </div>
        <v-icon v-if="j.status === 'done'" :icon="mdiCheckCircle" size="20" color="success" aria-label="Envoyé" />
        <template v-else-if="j.status !== 'conflict'">
          <v-btn v-if="j.status === 'error' && j.size" :icon="mdiRefresh" size="x-small" variant="text" :aria-label="`Réessayer ${j.name}`" @click="retry(j)" />
          <v-btn :icon="mdiClose" size="x-small" variant="text" :aria-label="`Annuler ${j.name}`" @click="cancel(j)" />
        </template>
      </li>
    </ul>
    <footer v-if="open && conflicts > 1" class="zk-up__all">
      <span>Pour tous :</span>
      <v-btn size="small" variant="text" color="primary" @click="resolve(jobs[0]!, 'replace', true)">Remplacer</v-btn>
      <v-btn size="small" variant="text" color="primary" @click="resolve(jobs[0]!, 'rename', true)">Garder les deux</v-btn>
    </footer>
  </section>
</template>

<style scoped lang="scss">
.zk-up {
  position: fixed; right: 24px; bottom: 24px; z-index: 1500; width: min(380px, calc(100vw - 32px)); overflow: hidden;
  background: rgb(var(--v-theme-surface)); border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); border-radius: var(--zk-radius); box-shadow: 0 12px 32px rgba(0, 0, 0, .18);
  @media (max-width: 1279px) { bottom: calc(76px + env(safe-area-inset-bottom)); right: 16px; }
  @media (max-width: 699px) { .zk-up__list { max-height: 26vh; } }
  &__head { display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; strong { flex: 1; font-size: .9rem; font-weight: 600; } }
  &__list { list-style: none; margin: 0; padding: 4px 0; max-height: min(300px, 40vh); overflow-y: auto; border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__job { display: flex; align-items: flex-start; gap: 10px; padding: 8px 14px; }
  &__txt { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.35; }
  &__name { font-size: .87rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__sub { font-size: .77rem; color: rgba(var(--v-theme-on-surface), .62); &.is-error { color: rgb(var(--v-theme-error)); } }
  &__ask { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  &__all { display: flex; align-items: center; gap: 4px; padding: 6px 14px; font-size: .82rem; border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
}
</style>
