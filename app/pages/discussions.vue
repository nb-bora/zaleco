<script setup lang="ts">
import { mdiMagnify, mdiSquareEditOutline, mdiChatOutline, mdiAlertCircleOutline, mdiAccountGroup } from '@mdi/js'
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
const activeId = computed(() => (route.params.id as string | undefined) ?? null)

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return convs.list.value
  return convs.list.value.filter(c => convs.titleOf(c).toLowerCase().includes(q) || c.members.some(m => m.displayName.toLowerCase().includes(q)))
})

function preview(c: ConversationSummary) {
  if (!c.last) return 'Aucun message pour l\'instant'
  const mine = c.last.senderId === session.user.value?.id
  if (mine) return `Vous : ${c.last.body}`
  if (c.kind === 'group') {
    const who = c.members.find(m => m.id === c.last!.senderId)?.displayName.split(/\s+/)[0]
    return who ? `${who} : ${c.last.body}` : c.last.body
  }
  return c.last.body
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
        <h1 class="text-h5">Discussions</h1>
        <v-tooltip text="Nouvelle discussion">
          <template #activator="{ props }">
            <v-btn v-bind="props" :icon="mdiSquareEditOutline" variant="tonal" color="primary" size="small" aria-label="Nouvelle discussion" @click="newDialog = true" />
          </template>
        </v-tooltip>
      </div>
      <div class="px-4 pb-3">
        <v-text-field v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher" density="compact" variant="solo-filled" flat clearable hide-details rounded="lg" />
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
        <p v-else-if="!filtered.length" class="text-center zk-muted py-8">Aucun résultat pour « {{ search }} »</p>

        <nav v-else class="zk-chat__items">
          <NuxtLink
            v-for="c in filtered" :key="c.id" :to="`/discussions/${c.id}`"
            class="zk-conv" :class="{ 'is-active': c.id === activeId, 'is-unread': convs.unread(c) > 0 }"
            :aria-current="c.id === activeId ? 'page' : undefined"
          >
            <UserAvatar v-if="c.kind === 'direct'" :id="convs.peerOf(c)?.id" :name="convs.titleOf(c)" :size="46" />
            <v-avatar v-else size="46" color="secondary" variant="tonal" class="zk-conv__group"><v-icon :icon="mdiAccountGroup" /></v-avatar>
            <div class="zk-conv__body">
              <div class="zk-conv__row">
                <span class="zk-conv__title">{{ convs.titleOf(c) }}</span>
                <span class="zk-conv__time zk-tabular">{{ formatListDate(c.last?.at ?? c.updatedAt) }}</span>
              </div>
              <div class="zk-conv__row">
                <span class="zk-conv__preview">{{ preview(c) }}</span>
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
    padding: 20px 16px 14px 20px;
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
  border-radius: 14px;
  text-decoration: none;
  color: inherit;
  transition: background-color 140ms var(--zk-ease);
  &:hover { background: rgba(var(--v-theme-on-surface), 0.04); }
  &.is-active { background: rgba(var(--v-theme-primary), 0.11); }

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
  }
  &__badge {
    flex: none;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 10px;
    font-size: 0.7rem;
    font-weight: 700;
    display: grid;
    place-items: center;
    color: rgb(var(--v-theme-on-primary));
    background: rgb(var(--v-theme-primary));
  }
  &.is-unread &__preview { color: rgba(var(--v-theme-on-surface), 0.85); font-weight: 500; }
  &.is-unread &__time { color: rgb(var(--v-theme-primary)); font-weight: 600; }
}
</style>
