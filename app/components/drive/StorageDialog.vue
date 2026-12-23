<script setup lang="ts">
import { mdiClose } from '@mdi/js'
import { driveSize } from '../../../shared/utils/drive'

const props = defineProps<{ modelValue: boolean, base: string, usage: DriveUsage | null }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean], 'saved': [] }>()
const MB = 1024 * 1024
const limited = ref(false)
const mb = ref<number | null>(null)
const saving = ref(false)
const error = ref('')
watch(() => props.modelValue, (v) => {
  if (!v || !props.usage) return
  error.value = ''
  limited.value = !!props.usage.memberLimit
  mb.value = Math.round((props.usage.memberLimit ?? Math.min(100 * MB, props.usage.limit)) / MB)
})
const pct = (a: number, b: number) => Math.min(100, a / b * 100)
async function save() {
  saving.value = true; error.value = ''
  try {
    await api(`${props.base}/settings`, { method: 'PUT', body: { memberLimit: limited.value ? Math.round(Number(mb.value) || 0) * MB : null } })
    emit('saved'); emit('update:modelValue', false)
  } catch (e) { error.value = errorMessage(e) } finally { saving.value = false }
}
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="520" scrollable @update:model-value="emit('update:modelValue', $event)">
    <v-card v-if="usage" rounded="lg" data-test="storage-dialog">
      <div class="zk-st__head"><h2>Stockage</h2><v-btn :icon="mdiClose" variant="text" size="small" aria-label="Fermer" @click="emit('update:modelValue', false)" /></div>
      <v-card-text class="px-6 pt-0 pb-4">
        <div class="zk-st__line"><span>Organisation</span><span class="zk-tabular">{{ driveSize(usage.used) }} sur {{ driveSize(usage.limit) }}</span></div>
        <v-progress-linear :model-value="pct(usage.used, usage.limit)" :color="usage.used / usage.limit > .9 ? 'error' : 'primary'" height="8" rounded aria-label="Espace de l'organisation" />
        <div class="zk-st__line mt-4"><span>Vos fichiers</span><span class="zk-tabular">{{ driveSize(usage.mine) }}{{ usage.memberLimit ? ` sur ${driveSize(usage.memberLimit)}` : '' }}</span></div>
        <v-progress-linear v-if="usage.memberLimit" :model-value="pct(usage.mine, usage.memberLimit)" color="primary" height="8" rounded aria-label="Votre espace" />
        <div class="zk-st__line mt-4"><span>Dans votre corbeille</span><span class="zk-tabular">{{ driveSize(usage.trash) }}</span></div>
        <template v-if="usage.canManage">
          <v-divider class="my-5" />
          <h3 class="text-subtitle-2 mb-1">Limite par personne</h3>
          <v-switch v-model="limited" color="primary" density="compact" hide-details label="Limiter l'espace de chaque membre" data-test="limit-switch" />
          <v-text-field v-if="limited" v-model.number="mb" type="number" min="1" suffix="Mo par personne" variant="outlined" density="comfortable" hide-details class="mt-2" aria-label="Limite en Mo" />
          <p class="zk-muted text-caption mt-2 mb-0">Baisser la limite n'efface rien : elle bloque seulement les nouveaux envois.</p>
          <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>
          <template v-if="usage.members?.length">
            <h3 class="text-subtitle-2 mt-5 mb-1">Espace par membre</h3>
            <ul class="zk-st__members">
              <li v-for="m in usage.members" :key="m.id"><UserAvatar :id="m.id" :name="m.name" :src="m.avatarUrl" :size="28" /><span class="text-truncate">{{ m.name }}</span><span class="ml-auto zk-tabular zk-muted">{{ driveSize(m.bytes) }}</span></li>
            </ul>
            <p class="zk-muted text-caption mb-0">Vous voyez la place occupée, pas les fichiers privés des membres.</p>
          </template>
        </template>
      </v-card-text>
      <v-card-actions v-if="usage.canManage" class="px-6 pb-5"><v-spacer /><v-btn variant="text" @click="emit('update:modelValue', false)">Annuler</v-btn><v-btn color="primary" variant="flat" :loading="saving" data-test="storage-save" @click="save">Enregistrer</v-btn></v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-st {
  &__head { display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 12px 24px; h2 { font-size: 1.12rem; font-weight: 600; } }
  &__line { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 6px; font-size: .9rem; }
  &__members { list-style: none; margin: 0 0 8px; padding: 0; max-height: 220px; overflow-y: auto; li { display: flex; align-items: center; gap: 10px; min-height: 42px; font-size: .9rem; } }
}
</style>
