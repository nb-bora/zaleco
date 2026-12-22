<script setup lang="ts">
import { mdiCheck, mdiCheckAll, mdiClockOutline } from '@mdi/js'
import type { ReceiptState } from '../../shared/utils/receipts'

// Coches d'un message envoyé : une grise = envoyé, deux grises = remis, deux bleues = lu. L'horloge = en cours d'envoi.
const props = withDefaults(defineProps<{ state: ReceiptState | 'sending', size?: number }>(), { size: 16 })
const LABEL = { sending: 'Envoi en cours', sent: 'Envoyé', delivered: 'Remis', read: 'Lu' } as const
const icon = computed(() => (props.state === 'sending' ? mdiClockOutline : props.state === 'sent' ? mdiCheck : mdiCheckAll))
</script>

<template>
  <v-icon :icon="icon" :size="size" class="zk-ticks" :class="`is-${state}`" :aria-label="LABEL[state]" role="img" :title="LABEL[state]" />
</template>

<style scoped>
.zk-ticks.is-read { color: var(--zk-tick-read, #5cc8ff); opacity: 1; }
</style>
