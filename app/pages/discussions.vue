<script setup lang="ts">
import { mdiMagnify, mdiSquareEditOutline, mdiChatOutline, mdiAlertCircleOutline, mdiAccountGroup, mdiLockOutline, mdiMagnifyRemoveOutline, mdiClose, mdiStarOutline } from '@mdi/js'
import { foldText } from '../../shared/utils/search'
import { thresholdState } from '../../shared/utils/receipts'
import { useDisplay } from 'vuetify'
import type { ConversationSummary } from '~/composables/useConversations'

useHead({ title: 'Discussions · ZALEKO' })

const route = useRoute()
const router = useRouter()
const session = useSession()
const convs = useConversations()
const { mobile } = useDisplay()

const search = ref('')
const newDialog = ref(false)
const starredDialog = ref(false)
const activeId = computed(() => (route.params.id as string | undefined) ?? null)

type Filter = 'all' | 'unread' | 'group'
const filter = ref<Filter>('all')
const unreadCount = computed(() => convs.list.value.filter(c => convs.unread(c) > 0).length)
const groupCount = computed(() => convs.list.value.filter(c => c.kind === 'group').length)
const filters = computed<{ value: Filter, label: string, count?: number }[]>(() => [
  { value: 'all', label: 'Toutes' },
  { value: 'unread', label: 'Non lues', count: unreadCount.value },
  { value: 'group', label: 'Groupes', count: groupCount.value },
])

const filtered = computed(() => {
  // Sans accents ni casse ; cherche dans le nom, les membres et le dernier message (jamais dans un message chiffré).
  const q = foldText(search.value.trim())
  return convs.list.value.filter((c) => {
    if (filter.value === 'unread' && !convs.unread(c)) return false
    if (filter.value === 'group' && c.kind !== 'group') return false
    if (!q) return true
    const last = c.last && !c.last.encrypted && !c.last.deleted ? c.last.body : ''
    return foldText(`${convs.titleOf(c)} ${c.members.map(m => m.displayName).join(' ')} ${last}`).includes(q)
  })
})

/** Coches du dernier message quand c'est moi qui l'ai écrit (remis / lu par tous les autres). */
function myLastState(c: ConversationSummary) {
  const l = c.last
  if (!l || l.deleted || l.senderId !== session.user.value?.id) return null
  return thresholdState(l.seq ?? c.lastSeq, c.peersDelivered ?? 0, c.peersRead ?? null)
}

function preview(c: ConversationSummary) {
  if (!c.last) return "Aucun message pour l'instant"
  // Un message chiffré n'est lisible que dans la conversation ouverte : la liste n'affiche pas de texte déchiffré.
  const text = c.last.deleted ? 'Message supprimé' : c.last.encrypted ? 'Message chiffré' : (c.last.body || attachmentLabel(c.last.attachment))
  const mine = c.last.senderId === session.user.value?.id
  if (mine) return `Vous : ${text}`
  if (c.kind === 'group') {
    const who = c.members.find(m => m.id === c.last!.senderId)?.displayName.split(/\s+/)[0]
    return who ? `${who} : ${text}` : text
  }
  return text
}

// Ouverture directe du dialogue depuis l'accueil (?nouveau=1).
watch(() => route.query.nouveau, (v) => {
  if (v) {
    newDialog.value = true
    router.replace({ query: { ...route.query, nouveau: undefined } })
  }
}, { immediate: true })
</script>

<template>
  <div class="zk-chat" :class="{ 'zk-chat--thread-open': !!activeId }">
    <!-- Liste des conversations -->
    <aside v-show="!mobile || !activeId" class="zk-chat__list" aria-label="Conversations">
      <div class="zk-chat__list-head">
        <div>
          <h1 class="text-h5">Discussions</h1>
          <p class="zk-chat__sub">{{ unreadCount ? `${unreadCount} conversation${unreadCount > 1 ? 's' : ''} non lue${unreadCount > 1 ? 's' : ''}` : 'Tout est à jour' }}</p>
        </div>
        <div class="d-flex ga-2">
          <v-tooltip text="Messages favoris">
            <template #activator="{ props }">
              <v-btn v-bind="props" :icon="mdiStarOutline" variant="text" size="small" aria-label="Messages favoris" @click="starredDialog = true" />
            </template>
          </v-tooltip>
          <v-tooltip text="Nouvelle discussion">
            <template #activator="{ props }">
              <v-btn v-bind="props" :icon="mdiSquareEditOutline" variant="tonal" color="primary" size="small" aria-label="Nouvelle discussion" @click="newDialog = true" />
            </template>
          </v-tooltip>
        </div>
      </div>
      <div class="zk-chat__search">
        <label class="zk-chat__field">
          <v-icon :icon="mdiMagnify" size="18" />
          <input v-model="search" type="search" placeholder="Rechercher une discussion…" aria-label="Rechercher une discussion" autocomplete="off" @keydown.esc="search = ''">
          <button v-if="search" type="button" aria-label="Effacer la recherche" @click.prevent="search = ''"><v-icon :icon="mdiClose" size="16" /></button>
        </label>
      </div>
      <div class="zk-chat__filters" role="tablist" aria-label="Filtrer les discussions">
        <button v-for="f in filters" :key="f.value" type="button" role="tab" class="zk-pill" :class="{ 'is-active': filter === f.value }" :aria-selected="filter === f.value" @click="filter = f.value">
          {{ f.label }}<span v-if="f.count" class="zk-pill__n">{{ f.count }}</span>
        </button>
      </div>

      <div class="zk-chat__list-body">
        <template v-if="convs.status.value === 'loading' || convs.status.value === 'idle'">
          <v-skeleton-loader v-for="i in 6" :key="i" type="list-item-avatar-two-line" class="bg-transparent" />
        </template>
        <EmptyState v-else-if="convs.status.value === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible" :text="convs.error.value ?? undefined">
          <v-btn variant="tonal" @click="convs.refresh()">Réessayer</v-btn>
        </EmptyState>
        <EmptyState v-else-if="!convs.list.value.length" :icon="mdiChatOutline" title="Aucune discussion" text="Écrivez à un membre ou créez un groupe.">
          <v-btn color="primary" @click="newDialog = true">Nouvelle discussion</v-btn>
        </EmptyState>
        <EmptyState v-else-if="!filtered.length" :icon="mdiMagnifyRemoveOutline" :title="search ? 'Aucun résultat' : filter === 'unread' ? 'Rien à lire' : 'Aucun groupe'" :text="search ? `Aucune discussion ne correspond à « ${search} ».` : filter === 'unread' ? 'Toutes vos discussions sont à jour.' : 'Créez un groupe pour échanger à plusieurs.'">
          <v-btn v-if="search || filter !== 'all'" variant="tonal" @click="search = ''; filter = 'all'">Tout afficher</v-btn>
        </EmptyState>

        <nav v-else class="zk-chat__items">
          <NuxtLink
            v-for="c in filtered" :key="c.id" :to="`/discussions/${c.id}`"
            class="zk-conv" :class="{ 'is-active': c.id === activeId, 'is-unread': convs.unread(c) > 0 }"
            :aria-current="c.id === activeId ? 'page' : undefined"
          >
            <span v-if="c.kind === 'direct'" class="zk-pres">
              <UserAvatar :id="convs.peerOf(c)?.id" :name="convs.titleOf(c)" :size="46" />
              <i v-if="convs.peerOf(c)?.online" class="zk-pres__dot" role="img" aria-label="En ligne" />
            </span>
            <v-avatar v-else size="46" color="secondary" variant="tonal" class="zk-conv__group"><v-icon :icon="mdiAccountGroup" /></v-avatar>
            <div class="zk-conv__body">
              <div class="zk-conv__row">
                <span class="zk-conv__title">{{ convs.titleOf(c) }}<v-icon v-if="c.e2ee" :icon="mdiLockOutline" size="13" class="zk-conv__lock" aria-label="Chiffrée de bout en bout" /></span>
                <span class="zk-conv__time zk-tabular">{{ formatListDate(c.last?.at ?? c.updatedAt) }}</span>
              </div>
              <div class="zk-conv__row">
                <span class="zk-conv__preview">
                  <ReceiptTicks v-if="myLastState(c)" :state="myLastState(c)!" :size="14" class="mr-1" />
                  <v-icon v-if="c.last?.encrypted" :icon="mdiLockOutline" size="12" class="mr-1" />{{ preview(c) }}
                </span>
                <span v-if="convs.unread(c)" class="zk-conv__badge" :aria-label="`${convs.unread(c)} non lus`">{{ convs.unread(c) > 99 ? '99+' : convs.unread(c) }}</span>
              </div>
            </div>
          </NuxtLink>
        </nav>
      </div>
    </aside>

    <!-- Fil ouvert (page enfant) -->
    <section v-show="!mobile || activeId" class="zk-chat__thread">
      <NuxtPage :page-key="(r) => String(r.params.id ?? 'liste')" />
    </section>

    <NewConversationDialog v-model="newDialog" />
    <ChatStarredDialog v-model="starredDialog" />
  </div>
</template>

<style scoped lang="scss">
.zk-chat {
  display: grid;
  grid-template-columns: 360px minmax(0, 1fr);
  height: calc(100dvh - 64px);
  @media (max-width: 1279px) { grid-template-columns: 320px minmax(0, 1fr); }
  @media (max-width: 959px) {
    grid-template-columns: minmax(0, 1fr);
    height: calc(100dvh - 64px - 64px);
    &--thread-open { height: 100dvh; }
  }

  &__list {
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    background: rgb(var(--v-theme-surface));
  }
  &__list-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 22px 16px 14px 20px;
  }
  &__sub { margin: 2px 0 0; font-size: 0.78rem; color: rgba(var(--v-theme-on-surface), 0.55); }
  &__search { padding: 0 16px 10px; }
  &__field {
    display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 10px 0 12px; border-radius: var(--zk-radius); cursor: text;
    background: rgb(var(--v-theme-background)); border: 1px solid rgba(var(--v-border-color), 0.14); color: rgba(var(--v-theme-on-surface), 0.55);
    transition: border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease);
    &:focus-within { border-color: rgb(var(--v-theme-primary)); box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.14); background: rgb(var(--v-theme-surface)); }
    input { flex: 1 1 auto; min-width: 0; border: 0; outline: 0; background: transparent; color: rgb(var(--v-theme-on-surface)); font: inherit; font-size: 0.9rem; &::placeholder { color: rgba(var(--v-theme-on-surface), 0.45); } &::-webkit-search-cancel-button { display: none; } }
    button { display: grid; place-items: center; width: 24px; height: 24px; border-radius: var(--zk-radius); &:hover { background: rgba(var(--v-theme-on-surface), 0.08); } }
  }
  &__filters {
    display: flex;
    gap: 6px;
    padding: 0 16px 12px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  &__list-body {
    flex: 1;
    overflow-y: auto;
    padding: 0 8px 16px;
  }
  &__items {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  &__thread {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
}

.zk-conv {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  border-radius: var(--zk-radius);
  text-decoration: none;
  color: inherit;
  transition: background-color 140ms var(--zk-ease);
  position: relative;
  &:hover { background: rgba(var(--v-theme-on-surface), 0.045); }
  &.is-active {
    background: rgba(var(--v-theme-primary), 0.1);
    &::before {
      content: '';
      position: absolute;
      left: -8px;
      top: 14px;
      bottom: 14px;
      width: 3px;
      border-radius: 0 3px 3px 0;
      background: rgb(var(--v-theme-primary));
    }
  }
  &__lock { margin-left: 6px; vertical-align: -1px; color: rgb(var(--v-theme-success)); }

  &__body { flex: 1; min-width: 0; }
  &__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  &__title {
    font-weight: 600;
    font-size: 0.94rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  &__time {
    flex: none;
    font-size: 0.72rem;
    color: rgba(var(--v-theme-on-surface), 0.5);
  }
  &__preview {
    font-size: 0.85rem;
    color: rgba(var(--v-theme-on-surface), 0.6);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-top: 2px;
    min-width: 0;
  }
  &__badge {
    flex: none;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: var(--zk-radius);
    font-size: 0.7rem;
    font-weight: 700;
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-on-primary));
    background: rgb(var(--v-theme-primary));
  }
  &.is-unread &__title { font-weight: 700; }
  &.is-unread &__preview { color: rgba(var(--v-theme-on-surface), 0.85); font-weight: 500; }
  &.is-unread &__time { color: rgb(var(--v-theme-primary)); font-weight: 600; }
}
.zk-pill {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--zk-radius);
  font-size: 0.8rem;
  font-weight: 550;
  color: rgba(var(--v-theme-on-surface), 0.7);
  background: rgba(var(--v-theme-on-surface), 0.05);
  transition: background-color 140ms var(--zk-ease), color 140ms var(--zk-ease);
  &:hover { background: rgba(var(--v-theme-on-surface), 0.09); }
  &.is-active { color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.13); }
  &__n {
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: var(--zk-radius);
    display: grid;
    place-items: center;
    font-size: 0.68rem;
    font-weight: 700;
    color: rgb(var(--v-theme-on-primary));
    background: rgb(var(--v-theme-primary));
  }
}
</style>
