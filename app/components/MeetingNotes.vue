<script setup lang="ts">
// Ordre du jour et compte rendu d'une réunion. Éditables par l'organisateur et les co-organisateurs, lisibles par les invités.
const props = defineProps<{ orgId: string, callId: string }>()

interface Notes {
  agenda: string | null, minutes: string | null, minutesUpdatedAt: string | null
  canEdit: boolean, cancelled: boolean, ended: boolean, started: boolean
}

const notes = ref<Notes | null>(null)
const error = ref<string | null>(null)
const agenda = ref('')
const minutes = ref('')
const saving = ref<'agenda' | 'minutes' | null>(null)
const saved = ref<string | null>(null)

const agendaLocked = computed(() => !notes.value || notes.value.cancelled || notes.value.ended)
const minutesLocked = computed(() => !notes.value || notes.value.cancelled || !notes.value.started)

async function load() {
  error.value = null
  try {
    const n = await api<Notes>(`/api/orgs/${props.orgId}/calls/${props.callId}/notes`)
    notes.value = n
    agenda.value = n.agenda ?? ''
    minutes.value = n.minutes ?? ''
  } catch (e) {
    notes.value = null
    error.value = errorMessage(e)
  }
}

async function save(kind: 'agenda' | 'minutes') {
  saving.value = kind
  error.value = null
  saved.value = null
  try {
    await api(`/api/orgs/${props.orgId}/calls/${props.callId}/notes`, {
      method: 'PUT',
      body: kind === 'agenda' ? { agenda: agenda.value.trim() || null } : { minutes: minutes.value.trim() || null },
    })
    saved.value = kind === 'agenda' ? 'Ordre du jour enregistré.' : 'Compte rendu enregistré.'
    await load()
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    saving.value = null
  }
}

watch(() => props.callId, load, { immediate: true })
</script>

<template>
  <section class="zk-notes" aria-label="Ordre du jour et compte rendu">
    <v-alert v-if="error" type="error" density="compact" variant="tonal" class="mb-3" role="alert">{{ error }}</v-alert>
    <v-alert v-if="saved" type="success" density="compact" variant="tonal" class="mb-3" role="status">{{ saved }}</v-alert>

    <template v-if="notes">
      <h3 class="zk-notes__h">Ordre du jour</h3>
      <template v-if="notes.canEdit && !agendaLocked">
        <v-textarea v-model="agenda" label="Points à aborder" rows="3" auto-grow maxlength="5000" counter variant="outlined" density="comfortable" hide-details="auto" />
        <div class="zk-notes__actions">
          <v-btn size="small" variant="tonal" :loading="saving === 'agenda'" @click="save('agenda')">Enregistrer l'ordre du jour</v-btn>
        </div>
      </template>
      <p v-else-if="notes.agenda" class="zk-notes__text">{{ notes.agenda }}</p>
      <p v-else class="zk-notes__empty">{{ notes.ended ? 'Aucun ordre du jour.' : notes.cancelled ? 'Réunion annulée.' : 'Aucun ordre du jour pour l\'instant.' }}</p>

      <h3 class="zk-notes__h">Compte rendu</h3>
      <template v-if="notes.canEdit && !minutesLocked">
        <v-textarea v-model="minutes" label="Décisions, actions, suites" rows="4" auto-grow maxlength="20000" counter variant="outlined" density="comfortable" hide-details="auto" />
        <div class="zk-notes__actions">
          <v-btn size="small" variant="tonal" :loading="saving === 'minutes'" @click="save('minutes')">Enregistrer le compte rendu</v-btn>
          <span v-if="notes.minutesUpdatedAt" class="zk-notes__stamp">Dernière mise à jour : {{ new Date(notes.minutesUpdatedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) }}</span>
        </div>
      </template>
      <p v-else-if="notes.minutes" class="zk-notes__text">{{ notes.minutes }}</p>
      <p v-else class="zk-notes__empty">{{ notes.cancelled ? 'Réunion annulée.' : notes.started ? 'Aucun compte rendu.' : 'Le compte rendu s\'ouvre au début de la réunion.' }}</p>
    </template>
  </section>
</template>

<style scoped lang="scss">
.zk-notes {
  margin-top: 14px;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding-top: 12px;
  &__h { font-size: 0.9rem; font-weight: 600; margin: 8px 0 6px; }
  &__text { white-space: pre-wrap; font-size: 0.9rem; margin: 0 0 6px; overflow-wrap: anywhere; }
  &__empty { font-size: 0.85rem; opacity: 0.65; margin: 0 0 6px; }
  &__actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 8px 0 4px; }
  &__stamp { font-size: 0.78rem; opacity: 0.65; }
}
</style>
