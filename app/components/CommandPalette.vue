<script setup lang="ts">
// Palette de commandes (Ctrl/⌘ K, ou « / ») : aller à une page, lancer une action, retrouver une discussion,
// une personne, une réunion ou une salle — au clavier, sans quitter la page.
import {
  mdiMagnify, mdiHomeOutline, mdiChatOutline, mdiVideoOutline, mdiDoorOpen, mdiCogOutline, mdiCalendarMonthOutline,
  mdiVideoPlusOutline, mdiCalendarPlus, mdiChatPlusOutline, mdiAccountPlusOutline, mdiWeatherNight, mdiWhiteBalanceSunny,
  mdiLogout, mdiAccountGroupOutline, mdiAccountOutline, mdiShieldLockOutline, mdiCalendarClock, mdiDomain, mdiLoginVariant,
  mdiKeyboardReturn, mdiArrowUp, mdiArrowDown, mdiFolderOutline,
} from '@mdi/js'
import { useTheme } from 'vuetify'
import { matchScore, meetingCodeIn } from '../../shared/utils/search'

interface Item {
  id: string
  group: 'Actions' | 'Pages' | 'Discussions' | 'Personnes' | 'Réunions' | 'Salles'
  label: string
  sub?: string
  keywords?: string
  icon: string
  tone?: 'primary' | 'secondary' | 'success' | 'neutral'
  run: () => unknown
}

const { open } = useCommandPalette()
const session = useSession()
const convs = useConversations()
const meetings = useMeetings()
const theme = useTheme()
const query = ref('')
const active = ref(0)
const input = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()
const orgId = computed(() => session.currentOrg.value?.id)

// Données chargées à l'ouverture (une fois par organisation et par ouverture : elles changent peu en quelques secondes).
const people = ref<{ id: string, displayName: string, email: string }[]>([])
const upcoming = ref<{ id: string, code: string, title: string | null, scheduledAt: string, durationMin: number | null }[]>([])
const rooms = ref<{ id: string, name: string, buildingCode: string, floorName: string, capacity: number }[]>([])
async function loadData() {
  const id = orgId.value
  if (!id) return
  const [p, m, r] = await Promise.all([
    api<typeof people.value>(`/api/orgs/${id}/members`).catch(() => []),
    api<typeof upcoming.value>(`/api/orgs/${id}/meetings`, { query: { scope: 'upcoming', limit: 30 } }).catch(() => []),
    api<typeof rooms.value>(`/api/orgs/${id}/resources`).catch(() => []),
  ])
  if (orgId.value !== id) return
  people.value = p.filter(x => x.id !== session.user.value?.id)
  upcoming.value = m
  rooms.value = r
}

const isDark = computed(() => theme.global.current.value.dark)
function toggleTheme() {
  const next = isDark.value ? 'zalekoLight' : 'zalekoDark'
  theme.global.name.value = next
  localStorage.setItem('zk-theme', next)
}
async function writeTo(userId: string) {
  if (!orgId.value) return
  try {
    const c = await api<{ id: string }>(`/api/orgs/${orgId.value}/conversations`, { method: 'POST', body: { kind: 'direct', userId } })
    await convs.refresh()
    await navigateTo(`/discussions/${c.id}`)
  } catch { /* la page Discussions affichera l'erreur au besoin */ }
}
const whenOf = (iso: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

const base = computed<Item[]>(() => {
  const go = (to: string) => () => navigateTo(to)
  const items: Item[] = [
    { id: 'a-instant', group: 'Actions', label: 'Démarrer une réunion instantanée', keywords: 'visio appel video lancer maintenant', icon: mdiVideoPlusOutline, tone: 'primary', run: () => meetings.start() },
    { id: 'a-plan', group: 'Actions', label: 'Planifier une réunion', keywords: 'agenda calendrier rendez-vous programmer nouvelle', icon: mdiCalendarPlus, tone: 'primary', run: go('/reunions?planifier=1') },
    { id: 'a-chat', group: 'Actions', label: 'Nouvelle discussion', keywords: 'message écrire groupe conversation', icon: mdiChatPlusOutline, tone: 'primary', run: go('/discussions?nouveau=1') },
    { id: 'a-invite', group: 'Actions', label: 'Inviter des membres', keywords: 'ajouter collègue équipe organisation', icon: mdiAccountPlusOutline, tone: 'secondary', run: go('/parametres?onglet=organisation') },
    { id: 'a-theme', group: 'Actions', label: isDark.value ? 'Passer au thème clair' : 'Passer au thème sombre', keywords: 'apparence mode nuit jour couleur', icon: isDark.value ? mdiWhiteBalanceSunny : mdiWeatherNight, tone: 'neutral', run: toggleTheme },
    { id: 'p-home', group: 'Pages', label: 'Accueil', keywords: 'tableau de bord aujourd hui', icon: mdiHomeOutline, run: go('/') },
    { id: 'p-chats', group: 'Pages', label: 'Discussions', keywords: 'messages conversations chat', icon: mdiChatOutline, run: go('/discussions') },
    { id: 'p-meet', group: 'Pages', label: 'Réunions', sub: 'À venir', keywords: 'visio appels agenda', icon: mdiVideoOutline, run: go('/reunions') },
    { id: 'p-cal', group: 'Pages', label: 'Calendrier', sub: 'Réunions', keywords: 'agenda semaine mois planning', icon: mdiCalendarMonthOutline, run: go('/reunions?onglet=calendrier') },
    { id: 'p-files', group: 'Pages', label: 'Fichiers', keywords: 'documents dossiers word excel powerpoint pdf partage corbeille stockage envoyer', icon: mdiFolderOutline, run: go('/fichiers') },
    { id: 'p-rooms', group: 'Pages', label: 'Salles et ressources', keywords: 'bâtiments équipements réserver salle', icon: mdiDoorOpen, run: go('/ressources') },
    { id: 'p-profile', group: 'Pages', label: 'Mon profil', sub: 'Paramètres', keywords: 'nom photo fuseau compte', icon: mdiAccountOutline, run: go('/parametres?onglet=profil') },
    { id: 'p-agenda', group: 'Pages', label: 'Préférences d\'agenda', sub: 'Paramètres', keywords: 'lieu de travail statut absence groupes marge', icon: mdiCalendarClock, run: go('/parametres?onglet=agenda') },
    { id: 'p-sec', group: 'Pages', label: 'Appareils et sécurité', sub: 'Paramètres', keywords: 'mot de passe sessions déconnexion', icon: mdiShieldLockOutline, run: go('/parametres?onglet=securite') },
    { id: 'p-org', group: 'Pages', label: 'Organisation et membres', sub: 'Paramètres', keywords: 'équipe invitations rôles', icon: mdiAccountGroupOutline, run: go('/parametres?onglet=organisation') },
    { id: 'p-settings', group: 'Pages', label: 'Paramètres', icon: mdiCogOutline, run: go('/parametres') },
    { id: 'a-logout', group: 'Actions', label: 'Se déconnecter', keywords: 'quitter sortir', icon: mdiLogout, tone: 'neutral', run: () => session.logout() },
  ]
  for (const c of convs.list.value) {
    items.push({ id: `c-${c.id}`, group: 'Discussions', label: convs.titleOf(c), sub: c.kind === 'group' ? `Groupe · ${c.members.length} membres` : 'Discussion privée', keywords: c.members.map(m => m.displayName).join(' '), icon: c.kind === 'group' ? mdiAccountGroupOutline : mdiChatOutline, run: go(`/discussions/${c.id}`) })
  }
  for (const p of people.value) items.push({ id: `u-${p.id}`, group: 'Personnes', label: p.displayName, sub: `Écrire · ${p.email}`, keywords: p.email, icon: mdiAccountOutline, run: () => writeTo(p.id) })
  for (const m of upcoming.value) items.push({ id: `m-${m.id}`, group: 'Réunions', label: m.title ?? 'Réunion ZALEKO', sub: `${whenOf(m.scheduledAt)} · ${m.code}`, keywords: m.code, icon: mdiVideoOutline, tone: 'success', run: go(`/appel/${orgId.value}/${m.code}`) })
  for (const r of rooms.value) items.push({ id: `r-${r.id}`, group: 'Salles', label: r.name, sub: `${r.buildingCode} · ${r.floorName} · ${r.capacity} place${r.capacity > 1 ? 's' : ''}`, icon: mdiDomain, run: go(`/ressources?q=${encodeURIComponent(r.name)}`) })
  return items
})

const GROUP_ORDER: Item['group'][] = ['Actions', 'Pages', 'Discussions', 'Personnes', 'Réunions', 'Salles']
const LIMIT = 6
// Sans saisie : actions, pages et dernières discussions. Avec saisie : tout ce qui correspond, regroupé et trié.
const results = computed<Item[]>(() => {
  const q = query.value.trim()
  const code = meetingCodeIn(q)
  const joinItem: Item[] = code && orgId.value ? [{ id: 'join', group: 'Actions', label: `Rejoindre la réunion ${code}`, icon: mdiLoginVariant, tone: 'success', run: () => meetings.joinWith(code) }] : []
  if (!q) {
    return [
      ...base.value.filter(i => i.group === 'Actions' && i.id !== 'a-logout'),
      ...base.value.filter(i => i.group === 'Pages').slice(0, 5),
      ...base.value.filter(i => i.group === 'Discussions').slice(0, 4),
    ]
  }
  const scored = base.value.map(i => ({ i, s: matchScore(q, i.label, `${i.sub ?? ''} ${i.keywords ?? ''}`) })).filter(x => x.s > 0)
  const out: Item[] = [...joinItem]
  for (const g of GROUP_ORDER) out.push(...scored.filter(x => x.i.group === g).sort((a, b) => b.s - a.s).slice(0, LIMIT).map(x => x.i))
  return out
})
const groups = computed(() => {
  const list: { name: string, items: { item: Item, index: number }[] }[] = []
  results.value.forEach((item, index) => {
    const last = list[list.length - 1]
    if (last && last.name === item.group) last.items.push({ item, index })
    else list.push({ name: item.group, items: [{ item, index }] })
  })
  return list
})

watch(query, () => { active.value = 0 })
watch(open, async (v) => {
  if (!v) return
  query.value = ''
  active.value = 0
  void loadData()
  await nextTick()
  input.value?.focus()
})
function move(delta: number) {
  const n = results.value.length
  if (!n) return
  active.value = (active.value + delta + n) % n
  nextTick(() => listEl.value?.querySelector(`[data-index="${active.value}"]`)?.scrollIntoView({ block: 'nearest' }))
}
async function pick(i?: Item) {
  const item = i ?? results.value[active.value]
  if (!item) return
  open.value = false
  await item.run()
}

// Raccourcis globaux : Ctrl/⌘ K partout, « / » hors d'un champ de saisie.
function onKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open.value = !open.value; return }
  if (e.key === '/' && !open.value) {
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
    e.preventDefault(); open.value = true
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
const isMac = computed(() => import.meta.client && /Mac|iPhone|iPad/.test(navigator.platform))
const resultId = (i: number) => `zk-cmd-opt-${i}`
</script>

<template>
  <v-dialog v-model="open" max-width="640" class="zk-cmd-overlay" content-class="zk-cmd-layer" scrim="rgba(14,17,22,.45)" :transition="false">
    <div class="zk-cmd" role="dialog" aria-label="Palette de commandes" data-test="command-palette">
      <div class="zk-cmd__search">
        <v-icon :icon="mdiMagnify" size="20" class="zk-cmd__glass" />
        <input
          id="zk-cmd-input" ref="input" v-model="query" class="zk-cmd__input" type="text" aria-label="Rechercher dans ZALEKO" placeholder="Rechercher une page, une personne, une réunion… ou saisir un code"
          role="combobox" aria-expanded="true" aria-controls="zk-cmd-list" aria-autocomplete="list" :aria-activedescendant="results.length ? resultId(active) : undefined"
          autocomplete="off" spellcheck="false" data-test="command-input"
          @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="pick()" @keydown.esc.prevent="open = false"
        >
        <kbd class="zk-kbd">Échap</kbd>
      </div>
      <div id="zk-cmd-list" ref="listEl" class="zk-cmd__list" role="listbox" aria-label="Résultats">
        <template v-for="g in groups" :key="g.name">
          <div class="zk-cmd__group" role="presentation">{{ g.name }}</div>
          <button
            v-for="{ item, index } in g.items" :id="resultId(index)" :key="item.id" type="button" role="option" :aria-selected="index === active"
            class="zk-cmd__item" :class="{ 'is-active': index === active }" :data-index="index" tabindex="-1" data-test="command-item"
            @mousemove="active = index" @click="pick(item)"
          >
            <span class="zk-cmd__icon" :class="`is-${item.tone ?? 'neutral'}`"><v-icon :icon="item.icon" size="18" /></span>
            <span class="zk-cmd__text">
              <span class="zk-cmd__label">{{ item.label }}</span>
              <span v-if="item.sub" class="zk-cmd__sub">{{ item.sub }}</span>
            </span>
            <v-icon v-if="index === active" :icon="mdiKeyboardReturn" size="16" class="zk-cmd__enter" />
          </button>
        </template>
        <div v-if="!results.length" class="zk-cmd__empty">
          <strong>Aucun résultat pour « {{ query }} »</strong>
          <span>Essayez un nom, un titre de réunion ou un code du type abc-defg-hij.</span>
        </div>
      </div>
      <footer class="zk-cmd__foot">
        <span><kbd class="zk-kbd"><v-icon :icon="mdiArrowUp" size="12" /></kbd><kbd class="zk-kbd"><v-icon :icon="mdiArrowDown" size="12" /></kbd> naviguer</span>
        <span><kbd class="zk-kbd"><v-icon :icon="mdiKeyboardReturn" size="12" /></kbd> ouvrir</span>
        <span class="ml-auto"><kbd class="zk-kbd">{{ isMac ? '⌘' : 'Ctrl' }}</kbd><kbd class="zk-kbd">K</kbd> à tout moment</span>
      </footer>
    </div>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-cmd {
  display: flex; flex-direction: column; max-height: min(560px, 72vh); overflow: hidden;
  background: rgb(var(--v-theme-surface)); border: 1px solid rgba(var(--v-border-color), .14); border-radius: var(--zk-radius);
  box-shadow: 0 24px 64px -16px rgb(0 0 0 / 35%), 0 2px 8px rgb(0 0 0 / 8%);
  &__search { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__glass { color: rgba(var(--v-theme-on-surface), .5); }
  &__input {
    flex: 1 1 auto; min-width: 0; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: 1rem;
    &::placeholder { color: rgba(var(--v-theme-on-surface), .45); }
    &:focus-visible { outline: 0; }
  }
  &__list { flex: 1 1 auto; overflow-y: auto; padding: 6px 8px 8px; overscroll-behavior: contain; }
  &__group { padding: 10px 10px 4px; font-size: .7rem; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: rgba(var(--v-theme-on-surface), .5); }
  &__item {
    display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border-radius: var(--zk-radius); text-align: left; color: inherit; scroll-margin: 8px;
    &.is-active { background: rgba(var(--v-theme-primary), .09); }
  }
  &__icon {
    flex: none; width: 32px; height: 32px; display: grid; place-items: center; border-radius: var(--zk-radius);
    &.is-neutral { color: rgba(var(--v-theme-on-surface), .7); background: rgba(var(--v-theme-on-surface), .06); }
    &.is-primary { color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .12); }
    &.is-secondary { color: rgb(var(--v-theme-secondary-darken-1)); background: rgba(var(--v-theme-secondary), .16); }
    &.is-success { color: rgb(var(--v-theme-success)); background: rgba(var(--v-theme-success), .12); }
  }
  &__text { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; line-height: 1.25; }
  &__label { font-size: .92rem; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__sub { font-size: .76rem; color: rgba(var(--v-theme-on-surface), .55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__enter { color: rgba(var(--v-theme-on-surface), .45); }
  &__empty { display: flex; flex-direction: column; gap: 4px; padding: 28px 16px; text-align: center; font-size: .9rem; span { color: rgba(var(--v-theme-on-surface), .55); font-size: .82rem; } }
  &__foot {
    display: flex; align-items: center; gap: 16px; padding: 8px 14px; font-size: .74rem; color: rgba(var(--v-theme-on-surface), .55);
    border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); background: rgba(var(--v-theme-on-surface), .02);
    span { display: inline-flex; align-items: center; gap: 4px; }
    @media (max-width: 600px) { display: none; }
  }
}
:global(.zk-cmd-layer) { margin-top: 12vh !important; align-self: flex-start; }
:global(.zk-cmd-overlay .v-overlay__scrim) { backdrop-filter: blur(2px); }
</style>
