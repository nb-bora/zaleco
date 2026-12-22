<script setup lang="ts">
import { mdiClose, mdiShuffleVariant, mdiPlus, mdiDoorOpen, mdiBullhornOutline, mdiAccountArrowRight, mdiTimerSand, mdiLoginVariant } from '@mdi/js'
import type { LiveBreakouts } from '~/composables/useCallLive'
import type { CallPerson } from '~/composables/useCallRoom'
import { autoAssign, shuffle, countdown } from '~/utils/breakouts'

// Panneau de l'organisateur : préparer les salles, répartir les personnes présentes, ouvrir, diffuser, fermer.
const props = defineProps<{ orgId: string, callId: string, state: LiveBreakouts, people: CallPerson[], myId: string, inRoom: string | null }>()
const emit = defineEmits<{ refresh: [], visit: [id: string], back: [], close: [] }>()

const MAX = 30
const busy = ref(false)
const err = ref<string | null>(null)
const base = computed(() => `/api/orgs/${props.orgId}/calls/${props.callId}/breakouts`)

// Brouillon local : noms et affectations modifiables tant que les salles ne sont pas ouvertes.
interface DraftRoom { name: string, memberIds: string[] }
const rooms = ref<DraftRoom[]>([])
const selfSelect = ref(false)
const count = ref(2)
const duration = ref<number | null>(15)
const message = ref('')
const sentMsg = ref(false)

const editable = computed(() => props.state.status === 'none' || props.state.status === 'draft')
const open = computed(() => props.state.status === 'open' || props.state.status === 'closing')

function loadFromServer() {
  rooms.value = props.state.rooms.map(r => ({ name: r.name, memberIds: (r.members ?? []).map(m => m.id) }))
  selfSelect.value = props.state.selfSelect
  if (rooms.value.length) count.value = rooms.value.length
}
onMounted(() => { loadFromServer(); if (!rooms.value.length) build() })

// Les participants que l'on peut répartir : ceux de la salle principale (l'organisateur circule, il n'est pas assigné).
const attendees = computed(() => props.people.filter(p => p.id !== props.myId))
const names = computed(() => new Map([...attendees.value.map(p => [p.id, p.name] as const), ...props.state.rooms.flatMap(r => (r.members ?? []).map(m => [m.id, m.name] as const))]))
const assigned = computed(() => new Set(rooms.value.flatMap(r => r.memberIds)))
const unassigned = computed(() => attendees.value.filter(p => !assigned.value.has(p.id)))

function build() {
  const n = Math.min(MAX, Math.max(1, Math.floor(count.value || 1)))
  rooms.value = Array.from({ length: n }, (_, i) => ({ name: rooms.value[i]?.name || `Salle ${i + 1}`, memberIds: [] }))
}
function randomize() {
  const groups = autoAssign(shuffle(attendees.value.map(p => p.id)), rooms.value.length)
  rooms.value.forEach((r, i) => { r.memberIds = groups[i] ?? [] })
}
function move(id: string, to: number | null) {
  rooms.value.forEach(r => { r.memberIds = r.memberIds.filter(x => x !== id) })
  if (to !== null) rooms.value[to]?.memberIds.push(id)
}
const where = (id: string) => rooms.value.findIndex(r => r.memberIds.includes(id))

async function run(fn: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  err.value = null
  try { await fn(); emit('refresh') } catch (e) { err.value = errorMessage(e) } finally { busy.value = false }
}
const save = () => api(base.value, { method: 'PUT', body: { selfSelect: selfSelect.value, rooms: rooms.value.map(r => ({ name: r.name.trim() || 'Salle', memberIds: r.memberIds })) } })
const openRooms = () => run(async () => { await save(); await api(`${base.value}/open`, { method: 'POST', body: duration.value ? { durationMin: duration.value } : {} }) })
const closeRooms = () => run(() => api(`${base.value}/close`, { method: 'POST', body: { graceSec: 60 } }))
const reassign = (userId: string, breakoutId: string | null) => run(() => api(`${base.value}/assign`, { method: 'POST', body: { userId, breakoutId } }))
const broadcast = () => run(async () => {
  const m = message.value.trim()
  if (!m) return
  await api(`${base.value}/broadcast`, { method: 'POST', body: { message: m } })
  message.value = ''
  sentMsg.value = true
  setTimeout(() => (sentMsg.value = false), 2500)
})

// Compte à rebours de fermeture.
const now = ref(Date.now())
let t: ReturnType<typeof setInterval> | undefined
onMounted(() => { t = setInterval(() => (now.value = Date.now()), 1000) })
onBeforeUnmount(() => clearInterval(t))
const left = computed(() => (props.state.closingAt ? new Date(props.state.closingAt).getTime() - now.value : null))
watch(() => props.state.status, (s, o) => { if (o && (s === 'draft' || s === 'none')) loadFromServer() })
</script>

<template>
  <aside class="bp" aria-label="Salles de groupe">
    <header>
      <h2>Salles de groupe</h2>
      <button type="button" class="bp__x" aria-label="Fermer" @click="emit('close')"><v-icon :icon="mdiClose" size="20" /></button>
    </header>

    <div class="bp__body">
      <p v-if="err" class="bp__err" role="alert">{{ err }}</p>

      <!-- Préparation -->
      <template v-if="editable">
        <p class="bp__hint">Répartissez les participants présents en petits groupes. Chaque salle est isolée : on n'y entend que ses membres.</p>
        <div class="bp__row">
          <label>Nombre de salles
            <input v-model.number="count" type="number" min="1" :max="MAX" @change="build">
          </label>
          <v-btn size="small" variant="tonal" :prepend-icon="mdiShuffleVariant" :disabled="!attendees.length" @click="randomize">Répartir au hasard</v-btn>
        </div>
        <label class="bp__check"><input v-model="selfSelect" type="checkbox"> Laisser chacun choisir sa salle</label>

        <div v-for="(r, i) in rooms" :key="i" class="bp__room">
          <input v-model="r.name" class="bp__name" maxlength="40" :aria-label="`Nom de la salle ${i + 1}`">
          <ul v-if="r.memberIds.length">
            <li v-for="id in r.memberIds" :key="id"><span>{{ names.get(id) ?? 'Participant' }}</span><button type="button" aria-label="Retirer" @click="move(id, null)"><v-icon :icon="mdiClose" size="14" /></button></li>
          </ul>
          <p v-else class="bp__empty">Aucun membre</p>
        </div>

        <div v-if="unassigned.length" class="bp__un">
          <h3>Sans salle ({{ unassigned.length }})</h3>
          <div v-for="p in unassigned" :key="p.id" class="bp__un-row">
            <span>{{ p.name }}</span>
            <select :value="where(p.id)" :aria-label="`Salle de ${p.name}`" @change="move(p.id, Number(($event.target as HTMLSelectElement).value) >= 0 ? Number(($event.target as HTMLSelectElement).value) : null)">
              <option :value="-1" :selected="where(p.id) === -1">—</option>
              <option v-for="(r, i) in rooms" :key="i" :value="i" :selected="where(p.id) === i">{{ r.name }}</option>
            </select>
          </div>
        </div>

        <div class="bp__row">
          <label>Durée (min)
            <input v-model.number="duration" type="number" min="1" max="240" placeholder="Illimitée">
          </label>
        </div>
        <v-btn color="primary" block :prepend-icon="mdiDoorOpen" :loading="busy" :disabled="!rooms.length" @click="openRooms">Ouvrir les salles</v-btn>
        <p class="bp__small">Les assignés sont invités à rejoindre leur salle ; vous restez libre d'aller dans chacune.</p>
      </template>

      <!-- En cours -->
      <template v-else-if="open">
        <div class="bp__live" :class="{ warn: state.status === 'closing' }">
          <v-icon :icon="mdiTimerSand" size="18" />
          <span v-if="state.status === 'closing' && left !== null">Fermeture dans {{ countdown(left) }}</span>
          <span v-else-if="left !== null">Se ferme dans {{ countdown(left) }}</span>
          <span v-else>Salles ouvertes</span>
        </div>

        <div v-for="r in state.rooms" :key="r.id" class="bp__room" :class="{ here: inRoom === r.id }">
          <div class="bp__room-h">
            <strong>{{ r.name }}</strong><small>{{ r.count }} présent{{ r.count > 1 ? 's' : '' }}</small>
            <v-btn v-if="inRoom !== r.id" size="x-small" variant="tonal" :prepend-icon="mdiLoginVariant" @click="emit('visit', r.id)">Visiter</v-btn>
            <v-chip v-else size="x-small" color="success">Vous y êtes</v-chip>
          </div>
          <ul v-if="r.members?.length">
            <li v-for="m in r.members" :key="m.id">
              <span>{{ m.name }}</span>
              <select :value="r.id" :aria-label="`Déplacer ${m.name}`" @change="reassign(m.id, ($event.target as HTMLSelectElement).value || null)">
                <option v-for="o in state.rooms" :key="o.id" :value="o.id" :selected="o.id === r.id">{{ o.name }}</option>
                <option value="">Retirer</option>
              </select>
            </li>
          </ul>
          <p v-else class="bp__empty">Aucun membre assigné</p>
        </div>

        <v-btn v-if="inRoom" variant="tonal" block :prepend-icon="mdiAccountArrowRight" class="mb-3" @click="emit('back')">Revenir à la salle principale</v-btn>

        <form class="bp__msg" @submit.prevent="broadcast">
          <input v-model="message" maxlength="300" placeholder="Message à toutes les salles" aria-label="Message à toutes les salles">
          <v-btn type="submit" size="small" variant="tonal" :prepend-icon="mdiBullhornOutline" :disabled="!message.trim()" :loading="busy">{{ sentMsg ? 'Envoyé' : 'Diffuser' }}</v-btn>
        </form>

        <v-btn v-if="state.status === 'open'" color="error" variant="tonal" block :loading="busy" @click="closeRooms">Fermer les salles (60 s)</v-btn>
        <p v-else class="bp__small">Tout le monde revient automatiquement à la salle principale.</p>
      </template>
    </div>
  </aside>
</template>

<style scoped lang="scss">
.bp { color-scheme: light; flex: none; width: 360px; display: flex; flex-direction: column; border-radius: var(--zk-radius); background: #fff; color: #1a1f1d; overflow: hidden;
  header { display: flex; align-items: center; justify-content: space-between; padding: 12px 8px 4px 18px; h2 { font-size: 1.05rem; font-weight: 600; } }
  &__x { display: inline-grid; place-items: center; width: 36px; height: 36px; border: 0; border-radius: var(--zk-radius); background: transparent; cursor: pointer; color: inherit; &:hover { background: #eef2f0; } }
  &__body { flex: 1; overflow-y: auto; padding: 8px 18px 18px; display: flex; flex-direction: column; gap: 12px; > * { flex: none; } }
  &__hint, &__small { margin: 0; font-size: 0.78rem; color: #6b7570; line-height: 1.45; }
  &__err { margin: 0; padding: 8px 10px; border-radius: 8px; background: #ffd7d2; color: #5b1008; font-size: 0.82rem; }
  &__row { display: flex; align-items: end; justify-content: space-between; gap: 10px; label { display: flex; flex-direction: column; gap: 4px; font-size: 0.78rem; color: #4a5550; } input { width: 110px; height: 36px; color: #1a1f1d; background: #fff; border: 1px solid #cfd8d4; border-radius: 8px; padding: 0 10px; font-size: 0.9rem; } }
  &__check { display: flex; align-items: center; gap: 8px; font-size: 0.88rem; }
  &__room { border: 1px solid #e0e6e3; border-radius: var(--zk-radius); padding: 10px 12px; &.here { border-color: #0b6e4f; background: #f1faf6; } ul { list-style: none; margin: 8px 0 0; padding: 0; li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 0; font-size: 0.86rem; button { border: 0; background: transparent; cursor: pointer; color: #6b7570; display: grid; place-items: center; } } } select { min-width: 96px; max-width: 150px; color: #1a1f1d; font-size: 0.8rem; border: 1px solid #cfd8d4; border-radius: 6px; padding: 2px 4px; background: #fff; } }
  &__room-h { display: flex; align-items: center; gap: 8px; strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } small { color: #6b7570; } }
  &__name { width: 100%; border: 0; border-bottom: 1px dashed #cfd8d4; font-weight: 600; font-size: 0.92rem; padding: 2px 0; color: #1a1f1d; background: transparent; outline: none; &:focus { border-bottom-color: #0b6e4f; } }
  &__empty { margin: 6px 0 0; font-size: 0.8rem; color: #8a948f; }
  &__un { h3 { margin: 0 0 4px; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; color: #6b7570; } &-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 0; font-size: 0.86rem; } select { font-size: 0.8rem; border: 1px solid #cfd8d4; border-radius: 6px; padding: 2px 4px; } }
  &__live { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: var(--zk-radius); background: #eaf5ef; color: #0b5a40; font-weight: 600; font-variant-numeric: tabular-nums; &.warn { background: #fff0cf; color: #7a4a00; } }
  &__msg { display: flex; gap: 6px; input { flex: 1; min-width: 0; height: 36px; color: #1a1f1d; background: #fff; border: 1px solid #cfd8d4; border-radius: 8px; padding: 0 10px; font-size: 0.88rem; } }
}
@media (max-width: 800px) { .bp { position: fixed; inset: 0 0 76px 0; width: auto; z-index: 20; border-radius: 0; } }
</style>
