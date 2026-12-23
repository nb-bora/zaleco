<script setup lang="ts">
import { mdiChevronRight, mdiFolderOutline, mdiHomeOutline, mdiAccountMultipleOutline, mdiArrowLeft } from '@mdi/js'

// Choix d'un dossier de destination, en parcourant ses fichiers et ceux qu'on peut modifier.
const props = defineProps<{ modelValue: boolean, base: string, items: DriveItem[] }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean], 'move': [parentId: string | null, name: string] }>()

const at = ref<string | null>(null)
const view = ref<'mine' | 'shared'>('mine')
const data = ref<DriveListing | null>(null)
const loading = ref(false)
const error = ref('')
let ticket = 0
async function load() {
  const t = ++ticket
  loading.value = true; error.value = ''
  try {
    const r = await api<DriveListing>(`${props.base}/items`, { query: at.value ? { parent: at.value } : { view: view.value } })
    if (t === ticket) data.value = r
  } catch (e) { if (t === ticket) error.value = errorMessage(e) } finally { if (t === ticket) loading.value = false }
}
watch(() => props.modelValue, (v) => { if (v) { at.value = null; view.value = 'mine'; data.value = null; load() } })
const go = (id: string | null, v = view.value) => { at.value = id; view.value = v; load() }

const moving = computed(() => new Set(props.items.map(i => i.id)))
const folders = computed(() => (data.value?.items ?? []).filter(i => i.kind === 'folder'))
const here = computed(() => data.value?.folder?.name ?? (view.value === 'mine' ? 'Mes fichiers' : 'Partagés avec moi'))
const sameplace = computed(() => props.items.every(i => i.parentId === at.value))
const allowed = computed(() => !loading.value && !sameplace.value && (at.value ? !!data.value?.folder && canEditItem(data.value.folder) : view.value === 'mine'))
const up = () => { const p = data.value?.path ?? []; go(p.length > 1 ? p[p.length - 2]!.id : null) }
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="480" scrollable @update:model-value="emit('update:modelValue', $event)">
    <v-card rounded="lg" data-test="move-dialog">
      <v-card-title class="pt-5 px-6 text-truncate">Déplacer {{ items.length > 1 ? `${items.length} éléments` : `« ${items[0]?.name} »` }}</v-card-title>
      <div class="zk-mv__at">
        <v-btn v-if="at" :icon="mdiArrowLeft" size="small" variant="text" aria-label="Dossier précédent" @click="up" />
        <template v-else>
          <v-btn size="small" :variant="view === 'mine' ? 'tonal' : 'text'" :color="view === 'mine' ? 'primary' : undefined" :prepend-icon="mdiHomeOutline" @click="go(null, 'mine')">Mes fichiers</v-btn>
          <v-btn size="small" :variant="view === 'shared' ? 'tonal' : 'text'" :color="view === 'shared' ? 'primary' : undefined" :prepend-icon="mdiAccountMultipleOutline" @click="go(null, 'shared')">Partagés avec moi</v-btn>
        </template>
        <strong v-if="at" class="text-truncate">{{ here }}</strong>
      </div>
      <v-card-text class="zk-mv__body">
        <v-alert v-if="error" type="error" variant="tonal" density="compact">{{ error }}</v-alert>
        <v-progress-linear v-if="loading" indeterminate color="primary" />
        <p v-else-if="!folders.length" class="zk-muted text-body-2 text-center py-8">Aucun sous-dossier ici.</p>
        <button v-for="f in folders" v-else :key="f.id" type="button" class="zk-mv__row" :disabled="moving.has(f.id)" @click="go(f.id)">
          <v-icon :icon="mdiFolderOutline" size="22" color="primary" /><span class="text-truncate">{{ f.name }}</span><v-icon :icon="mdiChevronRight" size="18" class="ml-auto zk-subtle" />
        </button>
      </v-card-text>
      <v-card-actions class="px-6 pb-5">
        <v-spacer />
        <v-btn variant="text" @click="emit('update:modelValue', false)">Annuler</v-btn>
        <v-btn color="primary" variant="flat" :disabled="!allowed" data-test="move-here" @click="emit('move', at, here)">Déplacer ici</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-mv {
  &__at { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 20px 6px; }
  &__body { min-height: 220px; max-height: 50vh; padding: 0 16px !important; border-block: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 46px; padding: 0 10px; font: inherit; font-size: .92rem; color: inherit; text-align: left; background: none; border: 0; border-radius: var(--zk-radius); cursor: pointer; &:hover { background: rgba(var(--v-theme-on-surface), .05); } &:disabled { opacity: .4; cursor: not-allowed; } }
}
</style>
