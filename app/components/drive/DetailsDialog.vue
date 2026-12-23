<script setup lang="ts">
import { mdiClose, mdiDownloadOutline } from '@mdi/js'
import { driveSize } from '../../../shared/utils/drive'

const props = defineProps<{ modelValue: boolean, base: string, item: DriveItem | null }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean] }>()
const d = ref<DriveDetail | null>(null)
const error = ref('')
watch(() => props.modelValue, async (v) => {
  if (!v || !props.item) return
  d.value = null; error.value = ''
  try { d.value = await api<DriveDetail>(`${props.base}/items/${props.item.id}`) } catch (e) { error.value = errorMessage(e) }
})
const when = (v: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(v))
const ROLE = { viewer: 'Vous pouvez consulter', commenter: 'Vous pouvez commenter', editor: 'Vous pouvez modifier', owner: 'Tous les droits' } as const
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="500" scrollable @update:model-value="emit('update:modelValue', $event)">
    <v-card v-if="item" rounded="lg" data-test="details-dialog">
      <div class="zk-dt__head"><DriveItemIcon :item="item" :size="28" /><h2>{{ item.name }}</h2><v-btn :icon="mdiClose" variant="text" size="small" aria-label="Fermer" @click="emit('update:modelValue', false)" /></div>
      <v-card-text class="px-6 pt-2 pb-6">
        <v-alert v-if="error" type="error" variant="tonal" density="compact">{{ error }}</v-alert>
        <v-progress-linear v-else-if="!d" indeterminate color="primary" />
        <template v-else>
          <dl class="zk-dt__facts">
            <dt>Emplacement</dt><dd>{{ d.path.length ? d.path.map(p => p.name).join(' › ') : d.role === 'owner' ? 'Mes fichiers' : 'Partagés avec moi' }}</dd>
            <dt>Propriétaire</dt><dd>{{ d.owner.name }}</dd>
            <dt>Votre accès</dt><dd>{{ d.role ? ROLE[d.role] : '' }}</dd>
            <template v-if="d.kind === 'file'"><dt>Taille</dt><dd>{{ driveSize(d.size) }}</dd></template>
            <template v-else><dt>Contenu</dt><dd>{{ d.children ? `${d.children} élément${d.children > 1 ? 's' : ''}` : 'Vide' }}</dd></template>
            <dt>Modifié</dt><dd>{{ when(d.updatedAt) }}<template v-if="d.updatedBy"> par {{ d.updatedBy }}</template></dd>
          </dl>
          <template v-if="d.versions.length">
            <h3 class="zk-eyebrow mt-5 mb-1">Versions ({{ d.versions.length }})</h3>
            <ul class="zk-dt__vers">
              <li v-for="v in d.versions" :key="v.id">
                <span class="zk-dt__v"><strong>Version {{ v.n }}<v-chip v-if="v.current" size="x-small" color="primary" variant="tonal" class="ml-2">Actuelle</v-chip></strong><small>{{ when(v.createdAt) }}{{ v.by ? ` · ${v.by}` : '' }} · {{ driveSize(v.size) }}</small></span>
                <v-btn :icon="mdiDownloadOutline" size="small" variant="text" :href="driveContentUrl(base, d.id, { download: true, version: v.id })" download :aria-label="`Télécharger la version ${v.n}`" />
              </li>
            </ul>
            <p class="zk-muted text-caption mt-2 mb-0">Les 5 dernières versions sont conservées et comptent dans l'espace utilisé.</p>
          </template>
        </template>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-dt {
  &__head { display: flex; align-items: center; gap: 12px; padding: 18px 16px 10px 24px; h2 { flex: 1; min-width: 0; font-size: 1.1rem; font-weight: 600; overflow-wrap: anywhere; } }
  &__facts { display: grid; grid-template-columns: auto 1fr; gap: 10px 20px; margin: 0; font-size: .9rem; dt { color: rgba(var(--v-theme-on-surface), .62); } dd { margin: 0; overflow-wrap: anywhere; } }
  &__vers { list-style: none; margin: 0; padding: 0; li { display: flex; align-items: center; min-height: 52px; border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); &:first-child { border-top: 0; } } }
  &__v { flex: 1; min-width: 0; display: flex; flex-direction: column; strong { font-size: .9rem; font-weight: 500; } small { font-size: .78rem; color: rgba(var(--v-theme-on-surface), .62); } }
}
</style>
