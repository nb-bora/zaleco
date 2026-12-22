<script setup lang="ts">
import {
  mdiVideoOutline, mdiDotsVertical, mdiPencilOutline, mdiCloseCircleOutline, mdiCalendarExport, mdiContentCopy,
  mdiRecordCircleOutline, mdiCheck, mdiRepeat, mdiDoorOpen, mdiClockOutline, mdiTimerSandEmpty, mdiInformationOutline,
  mdiCheckCircleOutline,
} from '@mdi/js'
import type { MeetingItem } from '~/components/ScheduleMeetingDialog.vue'

// Carte d'une réunion (liste « À venir » et « Passées ») : toute la logique d'affichage est ici, les actions remontent à la page.
const props = defineProps<{ m: MeetingItem, mode: 'upcoming' | 'past', orgId?: string, tz: string, now: number, copied?: boolean, busy?: boolean }>()
const emit = defineEmits<{ open: [], edit: [], cancel: [], copy: [], recordings: [], rsvp: [v: 'yes' | 'no' | 'maybe'] }>()

const hm = computed(() => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: props.tz }))
const start = computed(() => (props.m.scheduledAt ? new Date(props.m.scheduledAt) : null))
const mins = computed(() => props.m.durationMin ?? 60)
// Pastille de date : jour de la semaine, numéro et mois.
const tile = computed(() => {
  if (!start.value) return { dow: '', day: '–', mon: '' }
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { ...o, timeZone: props.tz }).format(start.value!).replace(/\.$/, '')
  return { dow: f({ weekday: 'short' }), day: f({ day: 'numeric' }), mon: f({ month: 'short' }) }
})
const timeLabel = computed(() => (start.value ? `${hm.value.format(start.value)} – ${hm.value.format(new Date(start.value.getTime() + mins.value * 60_000))}` : ''))
const durLabel = computed(() => (mins.value < 60 ? `${mins.value} min` : `${Math.floor(mins.value / 60)} h${mins.value % 60 ? String(mins.value % 60).padStart(2, '0') : ''}`))

/** Dans la fenêtre d'ouverture (10 min avant) ou déjà commencée. */
const joinable = computed(() => !props.m.cancelledAt && !props.m.endedAt && !!start.value && start.value.getTime() - 10 * 60_000 <= props.now)
const live = computed(() => !!start.value && !props.m.cancelledAt && !props.m.endedAt && start.value.getTime() <= props.now)
const startsIn = computed(() => {
  if (!start.value || props.mode !== 'upcoming') return ''
  const min = Math.round((start.value.getTime() - props.now) / 60_000)
  if (min <= 0) return ''
  if (min < 60) return `Dans ${min} min`
  if (min < 1440) return `Dans ${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`
  return ''
})

const status = computed(() => {
  if (props.m.cancelledAt) return { label: 'Annulée', tone: 'error' as const }
  if (props.mode === 'past') return { label: 'Terminée', tone: 'done' as const }
  if (live.value) return { label: 'En cours', tone: 'live' as const }
  return { label: 'À venir', tone: 'soon' as const }
})
const tone = computed(() => (props.mode === 'past' || props.m.cancelledAt ? 'is-neutral' : props.m.mine ? 'is-mine' : 'is-other'))

const shown = computed(() => props.m.invitees.slice(0, 3))
const extra = computed(() => Math.max(0, props.m.invitees.length - shown.value.length))
const rsvpCount = (v: string) => props.m.invitees.filter(i => i.rsvp === v).length
const RSVP = [['yes', 'Oui'], ['maybe', 'Peut-être'], ['no', 'Non']] as const
const canAct = computed(() => props.mode === 'upcoming' && !props.m.cancelledAt)
</script>

<template>
  <article class="zk-mc" :class="[tone, { 'is-cancelled': m.cancelledAt, 'is-live': status.tone === 'live' }]" data-test="meeting-card">
    <span class="zk-mc__icon" aria-hidden="true">
      <span class="zk-mc__dow">{{ tile.dow }}</span>
      <strong class="zk-mc__day zk-tabular">{{ tile.day }}</strong>
      <span class="zk-mc__mon">{{ tile.mon }}</span>
    </span>

    <div class="zk-mc__main">
      <div class="zk-mc__top">
        <h3 class="zk-mc__title">
          <button type="button" class="zk-mc__open" @click="emit('open')">{{ m.title ?? 'Réunion' }}</button>
          <v-icon v-if="m.seriesId" :icon="mdiRepeat" size="15" class="zk-subtle flex-none" aria-label="Réunion récurrente" />
        </h3>
        <span class="zk-mc__badge" :class="`is-${status.tone}`">
          <v-icon v-if="status.tone === 'done'" :icon="mdiCheck" size="13" />
          <span v-else-if="status.tone !== 'error'" class="zk-mc__dot" aria-hidden="true" />
          {{ status.label }}
        </span>
      </div>
      <p v-if="m.description" class="zk-mc__desc">{{ m.description }}</p>

      <ul class="zk-mc__facts">
        <li><v-icon :icon="mdiClockOutline" size="15" /><span class="zk-tabular">{{ timeLabel }}</span></li>
        <li><v-icon :icon="mdiTimerSandEmpty" size="15" />{{ durLabel }}</li>
        <li v-if="startsIn" class="zk-mc__rel">{{ startsIn }}</li>
      </ul>

      <div class="zk-mc__people">
        <span class="zk-mc__org">{{ m.mine ? 'Vous organisez' : `Organisée par ${m.creatorName}` }}</span>
        <span v-if="m.invitees.length" class="zk-mc__stack" :title="m.invitees.map(i => i.displayName).join(', ')">
          <UserAvatar v-for="i in shown" :id="i.id" :key="i.id" :name="i.displayName" :size="24" />
          <span v-if="extra" class="zk-mc__more zk-tabular">+{{ extra }}</span>
        </span>
        <span v-if="m.invitees.length && m.mine && mode === 'upcoming'" class="zk-mc__rsvp-count zk-tabular">
          {{ rsvpCount('yes') }} oui · {{ rsvpCount('maybe') }} peut-être · {{ rsvpCount('no') }} non
        </span>
        <span v-else-if="m.invitees.length" class="zk-mc__rsvp-count">{{ m.invitees.length + 1 }} participants</span>
        <span v-if="m.groupName" class="zk-mc__chip" data-test="group-chip">Groupe : {{ m.groupName }}</span>
        <span v-for="b in m.bookings ?? []" :key="b.id" class="zk-mc__chip" data-test="booking" :title="b.autoAction === 'replaced' ? `Remplace ${b.replacedName}` : (b.reason ?? undefined)">
          <v-icon :icon="mdiDoorOpen" size="13" />{{ b.name }}
          <em :class="`is-${b.status}`">{{ b.autoAction === 'released' ? 'Libérée' : b.autoAction === 'replaced' ? 'Remplaçante' : b.status === 'accepted' ? 'Réservée' : b.status === 'pending' ? 'En attente' : 'Refusée' }}</em>
        </span>
      </div>

      <div v-if="canAct && m.myRsvp !== null && !m.mine" class="zk-mc__rsvp" role="group" aria-label="Votre réponse">
        <span>Participez-vous ?</span>
        <button v-for="[v, label] in RSVP" :key="v" type="button" :class="{ on: m.myRsvp === v }" :aria-pressed="m.myRsvp === v" :disabled="busy" @click="emit('rsvp', v)">{{ label }}</button>
      </div>
    </div>

    <div class="zk-mc__side">
      <template v-if="canAct">
        <v-btn v-if="joinable" color="primary" variant="flat" rounded="lg" :prepend-icon="mdiVideoOutline" :to="`/appel/${orgId}/${m.code}`">{{ m.mine ? 'Démarrer' : 'Rejoindre' }}</v-btn>
        <v-btn v-else variant="tonal" rounded="lg" :to="`/appel/${orgId}/${m.code}`">Salle d'attente</v-btn>
      </template>
      <v-btn v-if="m.recordings" variant="tonal" rounded="lg" :prepend-icon="mdiRecordCircleOutline" @click="emit('recordings')">{{ m.recordings }} enreg.</v-btn>
      <v-menu location="bottom end">
        <template #activator="{ props: mp }"><v-btn v-bind="mp" :icon="mdiDotsVertical" variant="text" size="small" aria-label="Actions de la réunion" /></template>
        <v-list density="compact" min-width="220">
          <v-list-item :prepend-icon="mdiInformationOutline" title="Détails et notes" @click="emit('open')" />
          <template v-if="canAct">
            <v-list-item :prepend-icon="copied ? mdiCheck : mdiContentCopy" :title="copied ? 'Lien copié' : 'Copier le lien'" @click="emit('copy')" />
            <v-list-item :prepend-icon="mdiCalendarExport" title="Ajouter à mon agenda (.ics)" :href="`/api/orgs/${orgId}/calls/${m.id}/ics`" />
            <template v-if="m.mine">
              <v-divider class="my-1" />
              <v-list-item :prepend-icon="mdiPencilOutline" title="Modifier" @click="emit('edit')" />
              <v-list-item :prepend-icon="mdiCloseCircleOutline" title="Annuler la réunion" base-color="error" @click="emit('cancel')" />
            </template>
          </template>
          <v-list-item v-else :prepend-icon="copied ? mdiCheckCircleOutline : mdiContentCopy" :title="copied ? 'Lien copié' : 'Copier le lien'" @click="emit('copy')" />
        </v-list>
      </v-menu>
    </div>
  </article>
</template>

<style scoped lang="scss">
.zk-mc {
  display: flex; align-items: flex-start; gap: 16px; padding: 16px 16px 16px 16px; border-radius: var(--zk-radius-lg);
  background: rgb(var(--v-theme-surface)); border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  transition: border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease);
  &:hover { border-color: rgba(var(--v-border-color), 0.2); box-shadow: var(--zk-shadow-1); }
  &.is-live { border-color: rgba(var(--v-theme-primary), 0.45); background: radial-gradient(circle at 100% 0, rgba(var(--v-theme-primary), 0.09), transparent 55%), rgb(var(--v-theme-surface)); }
  &.is-cancelled { .zk-mc__title { text-decoration: line-through; color: rgba(var(--v-theme-on-surface), 0.55); } }

  &__icon {
    flex: none; width: 60px; padding: 8px 0 9px; display: grid; justify-items: center; align-content: center; gap: 1px; border-radius: var(--zk-radius); line-height: 1.1;
    .is-mine & { color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1); }
    .is-other & { color: rgb(var(--v-theme-info)); background: rgba(var(--v-theme-info), 0.1); }
    .is-neutral & { color: rgba(var(--v-theme-on-surface), 0.55); background: rgba(var(--v-theme-on-surface), 0.06); }
    .is-live & { color: rgb(var(--v-theme-on-primary)); background: rgb(var(--v-theme-primary)); }
  }
  &__dow { font-size: 0.66rem; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; opacity: 0.85; }
  &__day { font-family: var(--zk-font-display); font-size: 1.5rem; font-weight: 700; }
  &__mon { font-size: 0.7rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.85; }
  &__main { flex: 1 1 auto; min-width: 0; }
  &__top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  &__title { display: flex; align-items: center; gap: 6px; min-width: 0; font-family: var(--zk-font-display); font-size: 1rem; font-weight: 650; letter-spacing: -0.01em; }
  &__open {
    min-width: 0; text-align: left; color: inherit; font: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 4px;
    &:hover { text-decoration: underline; text-underline-offset: 3px; }
  }
  &__badge {
    flex: none; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: var(--zk-radius); font-size: 0.74rem; font-weight: 600;
    &.is-soon { color: rgb(var(--v-theme-success)); background: rgba(var(--v-theme-success), 0.12); }
    &.is-live { color: rgb(var(--v-theme-on-primary)); background: rgb(var(--v-theme-primary)); .zk-mc__dot { background: currentcolor; animation: zk-pulse 1.6s ease-in-out infinite; } }
    &.is-done { color: rgba(var(--v-theme-on-surface), 0.62); background: rgba(var(--v-theme-on-surface), 0.07); }
    &.is-error { color: rgb(var(--v-theme-error)); background: rgba(var(--v-theme-error), 0.1); }
  }
  &__dot { width: 6px; height: 6px; border-radius: 50%; background: currentcolor; }
  &__desc { margin: 3px 0 0; font-size: 0.85rem; color: rgba(var(--v-theme-on-surface), 0.62); white-space: pre-line; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  &__facts {
    list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 0.84rem; color: rgba(var(--v-theme-on-surface), 0.78);
    li { display: inline-flex; align-items: center; gap: 6px; .v-icon { color: rgba(var(--v-theme-on-surface), 0.5); } }
  }
  &__rel { font-weight: 600; color: rgb(var(--v-theme-primary)); }
  &__people { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-top: 10px; font-size: 0.8rem; color: rgba(var(--v-theme-on-surface), 0.6); }
  &__stack { display: inline-flex; :deep(.v-avatar), :deep(.zk-avatar) { box-shadow: 0 0 0 2px rgb(var(--v-theme-surface)); } > * + * { margin-left: -6px; } }
  &__more { display: inline-grid; place-items: center; min-width: 24px; height: 24px; padding: 0 5px; border-radius: var(--zk-radius); font-size: 0.68rem; font-weight: 600; background: rgba(var(--v-theme-on-surface), 0.08); box-shadow: 0 0 0 2px rgb(var(--v-theme-surface)); }
  &__chip {
    display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 7px; font-size: 0.74rem; background: rgba(var(--v-theme-on-surface), 0.05); color: rgba(var(--v-theme-on-surface), 0.75);
    em { font-style: normal; font-weight: 600; &.is-accepted { color: rgb(var(--v-theme-success)); } &.is-pending { color: rgb(var(--v-theme-warning)); } &.is-declined { color: rgb(var(--v-theme-error)); } }
  }
  &__rsvp {
    margin-top: 12px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    span { font-size: 0.8rem; color: rgba(var(--v-theme-on-surface), 0.62); margin-right: 4px; }
    button {
      border: 1px solid rgba(var(--v-border-color), 0.22); background: transparent; border-radius: var(--zk-radius); padding: 3px 12px; font-size: 0.8rem; cursor: pointer; color: inherit;
      transition: background-color 120ms var(--zk-ease);
      &:hover:not(:disabled) { background: rgba(var(--v-theme-primary), 0.08); }
      &.on { background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); border-color: transparent; }
    }
  }
  &__side { flex: none; display: flex; align-items: center; gap: 6px; align-self: center; }

  @media (max-width: 720px) {
    flex-wrap: wrap; gap: 12px; padding: 14px;
    &__icon { width: 52px; border-radius: var(--zk-radius); }
    &__main { flex-basis: calc(100% - 68px); }
    &__side { flex-basis: 100%; justify-content: flex-end; align-self: stretch; > .v-btn:first-child { flex: 1 1 auto; } }
  }
}
@keyframes zk-pulse { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .zk-mc__dot { animation: none !important; } }
</style>
