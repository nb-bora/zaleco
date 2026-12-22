<script setup lang="ts">
import { mdiChevronLeft, mdiChevronRight } from '@mdi/js'
import type { MeetingItem } from '~/components/ScheduleMeetingDialog.vue'
import { addDays, layoutDay, minutesOf, monthCells, monthOf, weekDays, weekdayIndex, type Placed } from '../../shared/utils/calendar'
import { DEFAULT_TIMEZONE, cityOf, zonedParts } from '../../shared/utils/timezone'

// Calendrier semaine / mois. Les dates sont celles du fuseau de l'utilisateur ; le parent fournit les réunions de la plage affichée.
const props = defineProps<{ items: MeetingItem[], timeZone?: string }>()
const view = defineModel<'week' | 'month'>('view', { default: 'week' })
const anchor = defineModel<string>('anchor', { required: true })
const emit = defineEmits<{ open: [m: MeetingItem], slot: [s: { date: string, time: string }] }>()

const HOUR = 48 // hauteur d'une heure, en px
const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const pad = (n: number) => String(n).padStart(2, '0')

const tz = computed(() => props.timeZone ?? DEFAULT_TIMEZONE)
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | undefined
onMounted(() => { tick = setInterval(() => (now.value = Date.now()), 60_000) })
onBeforeUnmount(() => clearInterval(tick))
const today = computed(() => zonedParts(new Date(now.value), tz.value).date)
const nowMinutes = computed(() => minutesOf(zonedParts(new Date(now.value), tz.value).time))

const days = computed(() => (view.value === 'week' ? weekDays(anchor.value) : monthCells(anchor.value)))

// Réunions regroupées par jour calendaire (dans le fuseau de l'utilisateur).
const byDay = computed(() => {
  const map = new Map<string, MeetingItem[]>()
  for (const m of props.items) {
    if (!m.scheduledAt) continue
    const { date } = zonedParts(new Date(m.scheduledAt), tz.value)
    const list = map.get(date)
    if (list) list.push(m); else map.set(date, [m])
  }
  return map
})

interface Block { m: MeetingItem, top: number, height: number, col: number, cols: number }
const blocksOf = (day: string): Block[] => {
  const list = byDay.value.get(day) ?? []
  const spans = list.map((m) => {
    const p = zonedParts(new Date(m.scheduledAt!), tz.value)
    const start = minutesOf(p.time)
    const end = Math.min(1440, start + (m.durationMin ?? 60))
    return { m, start, end }
  })
  const placed: Placed[] = layoutDay(spans.map(s => ({ start: s.start, end: s.end })))
  return spans.map((s, i) => ({
    m: s.m,
    top: (s.start / 60) * HOUR,
    height: Math.max(((s.end - s.start) / 60) * HOUR, 20),
    col: placed[i].col,
    cols: placed[i].cols,
  }))
}

// Au premier affichage (et à chaque changement de semaine), on amène les heures utiles à l'écran : l'heure courante si la semaine
// est en cours, sinon 8 h. Le calendrier défile dans son cadre, avec en-têtes et colonne des heures figés.
const scroller = ref<HTMLElement>()
function scrollToWork() {
  const el = scroller.value
  if (!el) return
  const inWeek = days.value.includes(today.value)
  const startMin = inWeek ? Math.max(0, nowMinutes.value - 120) : 8 * 60 - 30
  el.scrollTop = (startMin / 60) * HOUR
}
onMounted(() => nextTick(scrollToWork))
watch([view, anchor], () => nextTick(scrollToWork))

const endLabel = (m: MeetingItem) => zonedParts(new Date(new Date(m.scheduledAt!).getTime() + (m.durationMin ?? 60) * 60_000), tz.value).time
const openDay = (d: string) => { anchor.value = d; view.value = 'week' }

const monthItems = (day: string) => byDay.value.get(day) ?? []
const timeLabel = (m: MeetingItem) => zonedParts(new Date(m.scheduledAt!), tz.value).time

const dayNum = (d: string) => Number(d.slice(8))
const dowLabel = (d: string) => WEEKDAYS[weekdayIndex(d)]
const utcFormat = (opts: Intl.DateTimeFormatOptions) => (d: string) => new Intl.DateTimeFormat('fr-FR', { ...opts, timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))

const title = computed(() => {
  if (view.value === 'month') {
    const { year, month } = monthOf(anchor.value)
    const s = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month, 1)))
    return s.charAt(0).toUpperCase() + s.slice(1)
  }
  const [first, last] = [days.value[0], days.value[6]]
  const short = utcFormat({ day: 'numeric', month: 'short' })
  return `${short(first)} – ${utcFormat({ day: 'numeric', month: 'short', year: 'numeric' })(last)}`
})

// Navigation : une semaine, ou un mois, à la fois.
function shift(dir: -1 | 1) {
  if (view.value === 'week') { anchor.value = addDays(anchor.value, 7 * dir); return }
  const { year, month } = monthOf(anchor.value)
  const d = new Date(Date.UTC(year, month + dir, 1))
  anchor.value = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`
}

// Clic dans une colonne : créneau arrondi à la demi-heure.
function slotAt(e: MouseEvent, day: string) {
  const el = e.currentTarget as HTMLElement
  const y = e.clientY - el.getBoundingClientRect().top
  const minutes = Math.min(23 * 60 + 30, Math.max(0, Math.round((y / HOUR) * 60 / 30) * 30))
  emit('slot', { date: day, time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` })
}

const evStyle = (b: Block) => ({
  top: `${b.top}px`,
  height: `${b.height}px`,
  left: `calc(${(b.col / b.cols) * 100}% + 2px)`,
  width: `calc(${100 / b.cols}% - 4px)`,
})
const evLabel = (m: MeetingItem) => `${m.title ?? 'Réunion'}, à ${timeLabel(m)}${m.cancelledAt ? ', annulée' : ''}`
</script>

<template>
  <div class="zk-cal">
    <div class="zk-cal__bar">
      <div class="zk-cal__nav">
        <v-btn :icon="mdiChevronLeft" variant="text" size="small" aria-label="Période précédente" @click="shift(-1)" />
        <v-btn variant="tonal" size="small" @click="anchor = today">Aujourd'hui</v-btn>
        <v-btn :icon="mdiChevronRight" variant="text" size="small" aria-label="Période suivante" @click="shift(1)" />
        <h2 class="zk-cal__title" aria-live="polite">{{ title }}</h2>
      </div>
      <div class="zk-cal__seg" role="group" aria-label="Affichage">
        <button type="button" :class="{ on: view === 'week' }" :aria-pressed="view === 'week'" @click="view = 'week'">Semaine</button>
        <button type="button" :class="{ on: view === 'month' }" :aria-pressed="view === 'month'" @click="view = 'month'">Mois</button>
      </div>
    </div>

    <div v-if="view === 'week'" ref="scroller" class="zk-cal__week" role="grid" :aria-label="`Semaine : ${title}`">
      <div class="zk-cal__corner" />
      <div v-for="d in days" :key="`h${d}`" class="zk-cal__dh" :class="{ 'is-today': d === today }" role="columnheader">
        <span>{{ dowLabel(d) }}</span>
        <strong>{{ dayNum(d) }}</strong>
      </div>

      <div class="zk-cal__gutter" aria-hidden="true">
        <div v-for="h in HOURS" :key="h" class="zk-cal__hour" :style="{ height: `${HOUR}px` }">{{ pad(h) }}:00</div>
      </div>
      <div
        v-for="d in days" :key="d" class="zk-cal__col" :class="{ 'is-today': d === today }" :style="{ height: `${24 * HOUR}px` }"
        role="gridcell" :aria-label="`${dowLabel(d)} ${dayNum(d)}, cliquer pour planifier`" @click="slotAt($event, d)"
      >
        <div v-for="h in HOURS" :key="h" class="zk-cal__line" :style="{ top: `${h * HOUR}px` }" />
        <button
          v-for="b in blocksOf(d)" :key="b.m.id" type="button" class="zk-cal__ev" :class="{ 'is-cancelled': b.m.cancelledAt, 'is-mine': b.m.mine, 'is-other': !b.m.mine, 'is-short': b.height < 40 }"
          :style="evStyle(b)" :aria-label="evLabel(b.m)" @click.stop="emit('open', b.m)"
        >
          <span class="zk-cal__evn">{{ b.m.title ?? 'Réunion' }}</span>
          <span class="zk-cal__evt">{{ timeLabel(b.m) }} – {{ endLabel(b.m) }}</span>
        </button>
        <div v-if="d === today" class="zk-cal__now" :style="{ top: `${(nowMinutes / 60) * HOUR}px` }" aria-hidden="true" />
      </div>
    </div>

    <div v-else class="zk-cal__month" role="grid" :aria-label="`Mois : ${title}`">
      <div v-for="w in WEEKDAYS" :key="w" class="zk-cal__wh" role="columnheader">{{ w }}</div>
      <div
        v-for="d in days" :key="d" class="zk-cal__cell" :class="{ 'is-out': monthOf(d).month !== monthOf(anchor).month, 'is-today': d === today }"
        role="gridcell" tabindex="0" :aria-label="`${dayNum(d)}, ${monthItems(d).length} réunion(s)`"
        @click="emit('slot', { date: d, time: '09:00' })" @keydown.enter.self="emit('slot', { date: d, time: '09:00' })"
      >
        <span class="zk-cal__num">{{ dayNum(d) }}</span>
        <button
          v-for="m in monthItems(d).slice(0, 3)" :key="m.id" type="button" class="zk-cal__chip" :class="{ 'is-cancelled': m.cancelledAt }"
          :aria-label="evLabel(m)" @click.stop="emit('open', m)"
        >
          {{ timeLabel(m) }} {{ m.title ?? 'Réunion' }}
        </button>
        <button v-if="monthItems(d).length > 3" type="button" class="zk-cal__more" @click.stop="openDay(d)">+{{ monthItems(d).length - 3 }} de plus</button>
      </div>
    </div>

    <p class="zk-cal__tz">Heures affichées dans le fuseau de {{ cityOf(tz) }}. Cliquez sur un créneau libre pour planifier.</p>
  </div>
</template>

<style scoped lang="scss">
.zk-cal {
  --zk-line: rgba(var(--v-theme-on-surface), 0.08);
  --zk-accent: rgb(var(--v-theme-primary));
  &__bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; padding: 8px 10px; border-radius: var(--zk-radius); background: rgb(var(--v-theme-surface)); border: 1px solid var(--zk-line); }
  &__nav { display: flex; align-items: center; gap: 6px; min-width: 0; }
  &__title { margin: 0 0 0 10px; font: 650 1rem/1.2 var(--zk-font-display); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__tz { margin: 10px 0 0; font-size: 0.75rem; color: rgba(var(--v-theme-on-surface), 0.55); }
  &__seg {
    display: inline-flex; padding: 3px; border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), 0.06);
    button { height: 28px; padding: 0 16px; border-radius: var(--zk-radius); font-size: 0.84rem; font-weight: 600; color: rgba(var(--v-theme-on-surface), 0.65); transition: background-color 140ms var(--zk-ease), color 140ms var(--zk-ease);
      &.on { background: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-on-primary)); } }
  }

  // Semaine : cadre défilant, en-têtes et colonne des heures figés
  &__week {
    display: grid;
    grid-template-columns: 56px repeat(7, minmax(112px, 1fr));
    grid-template-rows: auto 1fr;
    border: 1px solid var(--zk-line);
    border-radius: var(--zk-radius);
    background: rgb(var(--v-theme-surface));
    overflow: auto;
    max-height: min(640px, calc(100dvh - 300px));
    min-height: 360px;
    overscroll-behavior: contain;
  }
  &__corner { position: sticky; top: 0; left: 0; z-index: 4; background: rgb(var(--v-theme-surface)); border-bottom: 1px solid var(--zk-line); }
  &__dh {
    position: sticky; top: 0; z-index: 3; background: rgb(var(--v-theme-surface));
    display: grid; justify-items: center; gap: 2px; padding: 8px 0 8px; border-bottom: 1px solid var(--zk-line); border-left: 1px solid var(--zk-line);
    span { font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.06em; color: rgba(var(--v-theme-on-surface), 0.55); }
    strong { display: grid; place-items: center; min-width: 30px; height: 30px; padding: 0 6px; border-radius: var(--zk-radius); font-size: 1rem; font-weight: 600; }
    &.is-today { background: rgb(var(--v-theme-surface)); span { color: var(--zk-accent); font-weight: 700; } strong { background: var(--zk-accent); color: rgb(var(--v-theme-on-primary)); } }
  }
  &__gutter { position: sticky; left: 0; z-index: 2; background: rgb(var(--v-theme-surface)); }
  &__hour { font-size: 0.68rem; color: rgba(var(--v-theme-on-surface), 0.5); text-align: right; padding: 0 8px; transform: translateY(-7px); font-variant-numeric: tabular-nums; }
  &__col {
    position: relative; border-left: 1px solid var(--zk-line); cursor: pointer;
    &.is-today { background: rgba(var(--v-theme-primary), 0.045); }
    &:hover { background: rgba(var(--v-theme-primary), 0.025); &.is-today { background: rgba(var(--v-theme-primary), 0.06); } }
  }
  &__line { position: absolute; left: 0; right: 0; border-top: 1px solid var(--zk-line); pointer-events: none; }
  &__ev {
    position: absolute; overflow: hidden; text-align: left; border: 0; border-radius: 8px; padding: 4px 8px; cursor: pointer;
    background: rgba(var(--v-theme-primary), 0.14); color: rgb(var(--v-theme-on-surface)); border-left: 3px solid var(--zk-accent);
    display: flex; flex-direction: column; gap: 1px; font: inherit; font-size: 0.74rem; line-height: 1.25; z-index: 1;
    transition: box-shadow 140ms var(--zk-ease);
    &:hover { box-shadow: var(--zk-shadow-2); z-index: 2; }
    &.is-mine { background: rgba(var(--v-theme-primary), 0.16); }
    &.is-other { background: rgba(var(--v-theme-info), 0.14); border-left-color: rgb(var(--v-theme-info)); }
    // Créneau court : titre et heure sur une seule ligne, pour rester lisibles.
    &.is-short { flex-direction: row; align-items: center; gap: 6px; padding-top: 0; padding-bottom: 0; .zk-cal__evt { order: -1; } }
    &.is-cancelled { opacity: 0.55; text-decoration: line-through; background: rgba(var(--v-theme-error), 0.1); border-left-color: rgb(var(--v-theme-error)); }
    &:focus-visible { outline: 2px solid var(--zk-accent); outline-offset: 1px; }
  }
  &__evt { font-size: 0.68rem; color: rgba(var(--v-theme-on-surface), 0.62); font-variant-numeric: tabular-nums; white-space: nowrap; }
  &__evn { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__now { position: absolute; left: 0; right: 0; height: 2px; background: rgb(var(--v-theme-error)); z-index: 2; pointer-events: none;
    &::before { content: ''; position: absolute; left: -4px; top: -3px; width: 8px; height: 8px; border-radius: 50%; background: rgb(var(--v-theme-error)); }
  }

  // Mois
  &__month {
    display: grid; grid-template-columns: repeat(7, minmax(0, 1fr));
    border: 1px solid var(--zk-line); border-radius: var(--zk-radius); overflow: hidden; background: rgb(var(--v-theme-surface));
  }
  &__wh { padding: 8px; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; text-align: center; color: rgba(var(--v-theme-on-surface), 0.55); border-bottom: 1px solid var(--zk-line); }
  &__cell {
    min-height: 104px; padding: 6px; border-right: 1px solid var(--zk-line); border-bottom: 1px solid var(--zk-line);
    display: flex; flex-direction: column; gap: 3px; cursor: pointer; min-width: 0;
    &:nth-child(7n) { border-right: 0; }
    &:hover { background: rgba(var(--v-theme-on-surface), 0.03); }
    &:focus-visible { outline: 2px solid var(--zk-accent); outline-offset: -2px; }
    &.is-out { opacity: 0.45; }
    &.is-today { background: rgba(var(--v-theme-primary), 0.045); .zk-cal__num { background: var(--zk-accent); color: rgb(var(--v-theme-on-primary)); } }
  }
  &__num { align-self: flex-start; display: grid; place-items: center; min-width: 24px; height: 24px; border-radius: var(--zk-radius); font-size: 0.8rem; font-weight: 600; padding: 0 4px; }
  &__chip {
    text-align: left; border: 0; border-radius: 6px; padding: 2px 6px; font: inherit; font-size: 0.72rem; cursor: pointer; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis; background: rgba(var(--v-theme-primary), 0.14); color: rgb(var(--v-theme-on-surface));
    &.is-cancelled { opacity: 0.55; text-decoration: line-through; }
    &:focus-visible { outline: 2px solid var(--zk-accent); }
  }
  &__more { align-self: flex-start; font-size: 0.7rem; font-weight: 600; color: rgb(var(--v-theme-primary)); padding: 1px 4px; border-radius: 4px; &:hover { background: rgba(var(--v-theme-primary), 0.1); } }

  @media (max-width: 720px) {
    &__month &__cell { min-height: 64px; padding: 4px; }
    &__month &__chip { font-size: 0; padding: 0; height: 6px; border-radius: 3px; }
    &__month &__more { display: none; }
  }
}
</style>
