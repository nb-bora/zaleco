<script setup lang="ts">
import { mdiAccountOutline, mdiAccountGroupOutline, mdiMagnify, mdiAccountPlusOutline, mdiClose, mdiChevronRight, mdiCheck, mdiLockOutline, mdiChatPlusOutline } from '@mdi/js'

interface OrgMember { id: string, displayName: string, email: string, role: string }

const open = defineModel<boolean>({ default: false })
const session = useSession()
const convs = useConversations()

const mode = ref<'direct' | 'group'>('direct')
const members = ref<OrgMember[]>([])
const loading = ref(false)
const loadError = ref<string | null>(null)
const search = ref('')
const selected = ref<string[]>([])
const title = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

const others = computed(() => members.value.filter(m => m.id !== session.user.value?.id))
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return q ? others.value.filter(m => m.displayName.toLowerCase().includes(q) || m.email.includes(q)) : others.value
})

async function load() {
  const orgId = session.currentOrg.value?.id
  if (!orgId) return
  loading.value = true
  loadError.value = null
  try {
    members.value = await api<OrgMember[]>(`/api/orgs/${orgId}/members`)
  } catch (e) {
    loadError.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

watch(open, (v) => {
  if (!v) return
  mode.value = 'direct'
  search.value = ''
  selected.value = []
  title.value = ''
  error.value = null
  load()
})

function toggle(id: string) {
  const i = selected.value.indexOf(id)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(id)
}

async function create(body: Record<string, unknown>) {
  const orgId = session.currentOrg.value?.id
  if (!orgId || busy.value) return
  busy.value = true
  error.value = null
  try {
    const { id } = await api<{ id: string }>(`/api/orgs/${orgId}/conversations`, { method: 'POST', body })
    await convs.refresh()
    open.value = false
    await navigateTo(`/discussions/${id}`)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

const selectedMembers = computed(() => selected.value.map(id => others.value.find(m => m.id === id)).filter((m): m is OrgMember => !!m))
const roleLabel = (r: string) => (r === 'owner' ? 'Propriétaire' : r === 'admin' ? 'Admin' : '')
const canCreateGroup = computed(() => title.value.trim().length > 0 && selected.value.length > 0)
</script>

<template>
  <v-dialog v-model="open" max-width="500" scrollable>
    <v-card class="zk-newconv" rounded="xl">
      <header class="zk-newconv__head">
        <span class="zk-newconv__badge" aria-hidden="true"><v-icon :icon="mdiChatPlusOutline" size="22" /></span>
        <div class="zk-newconv__titles">
          <h2 class="zk-newconv__title">Nouvelle discussion</h2>
          <p class="zk-newconv__sub">Avec les membres de « {{ session.currentOrg.value?.name }} »</p>
        </div>
        <v-btn :icon="mdiClose" variant="text" size="small" density="comfortable" aria-label="Fermer" @click="open = false" />
      </header>

      <div class="zk-newconv__tabs" role="tablist" aria-label="Type de discussion">
        <button type="button" role="tab" :aria-selected="mode === 'direct'" class="zk-newconv__tab" :class="{ 'is-on': mode === 'direct' }" @click="mode = 'direct'">
          <v-icon :icon="mdiAccountOutline" size="18" /> Message privé
        </button>
        <button type="button" role="tab" :aria-selected="mode === 'group'" class="zk-newconv__tab" :class="{ 'is-on': mode === 'group' }" @click="mode = 'group'">
          <v-icon :icon="mdiAccountGroupOutline" size="18" /> Groupe
        </button>
      </div>

      <div class="zk-newconv__fields">
        <v-text-field
          v-if="mode === 'group'" v-model="title" label="Nom du groupe" placeholder="Ex. Équipe produit" maxlength="80" counter
          variant="outlined" density="comfortable" hide-details="auto" autofocus
        />
        <v-text-field
          v-model="search" :prepend-inner-icon="mdiMagnify" placeholder="Rechercher par nom ou e-mail" variant="solo-filled" flat
          density="comfortable" hide-details clearable :autofocus="mode === 'direct'" class="zk-newconv__search" aria-label="Rechercher un membre"
        />
        <div v-if="mode === 'group' && selectedMembers.length" class="zk-newconv__chips">
          <v-chip
            v-for="m in selectedMembers" :key="m.id" size="small" color="primary" variant="tonal" closable
            @click:close="toggle(m.id)"
          >
            {{ m.displayName }}
          </v-chip>
        </div>
      </div>

      <v-card-text class="zk-newconv__list">
        <div v-if="loading" class="pa-2"><v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-two-line" /></div>
        <v-alert v-else-if="loadError" type="error" density="compact" variant="tonal" class="mx-2">{{ loadError }}</v-alert>
        <EmptyState v-else-if="!others.length" :icon="mdiAccountPlusOutline" title="Vous êtes seul ici" text="Invitez des collègues dans l'organisation pour pouvoir discuter avec eux.">
          <v-btn v-if="session.canManage.value" color="primary" variant="tonal" to="/parametres?onglet=organisation" @click="open = false">Inviter un membre</v-btn>
        </EmptyState>
        <p v-else-if="!filtered.length" class="text-center zk-muted py-8 mb-0">Aucun membre ne correspond à « {{ search }} ».</p>
        <template v-else>
          <p class="zk-newconv__label">{{ mode === 'direct' ? 'Choisissez une personne' : 'Ajoutez des membres' }} · {{ filtered.length }}</p>
          <ul class="zk-newconv__members" role="list">
            <li v-for="m in filtered" :key="m.id">
              <button
                type="button" class="zk-newconv__row" :class="{ 'is-selected': selected.includes(m.id) }" :disabled="busy"
                :aria-pressed="mode === 'group' ? selected.includes(m.id) : undefined"
                @click="mode === 'direct' ? create({ kind: 'direct', userId: m.id }) : toggle(m.id)"
              >
                <UserAvatar :id="m.id" :name="m.displayName" :size="40" />
                <span class="zk-newconv__who">
                  <span class="zk-newconv__name">
                    {{ m.displayName }}
                    <span v-if="roleLabel(m.role)" class="zk-newconv__role">{{ roleLabel(m.role) }}</span>
                  </span>
                  <span class="zk-newconv__mail">{{ m.email }}</span>
                </span>
                <span v-if="mode === 'group'" class="zk-newconv__check" :class="{ 'is-on': selected.includes(m.id) }" aria-hidden="true">
                  <v-icon v-if="selected.includes(m.id)" :icon="mdiCheck" size="16" />
                </span>
                <v-icon v-else :icon="mdiChevronRight" size="20" class="zk-newconv__go" />
              </button>
            </li>
          </ul>
        </template>
      </v-card-text>

      <v-alert v-if="error" type="error" density="compact" variant="tonal" class="mx-6 mb-2">{{ error }}</v-alert>

      <footer class="zk-newconv__foot">
        <p class="zk-newconv__note">
          <v-icon :icon="mdiLockOutline" size="14" />
          <span v-if="mode === 'direct'">Chiffré de bout en bout si vous et la personne êtes équipés.</span>
          <span v-else>Les groupes ne sont pas encore chiffrés de bout en bout.</span>
        </p>
        <v-spacer />
        <v-btn variant="text" @click="open = false">Annuler</v-btn>
        <v-btn
          v-if="mode === 'group'" color="primary" variant="flat" :loading="busy" :disabled="!canCreateGroup"
          @click="create({ kind: 'group', title, memberIds: selected })"
        >
          Créer{{ selected.length ? ` (${selected.length})` : '' }}
        </v-btn>
      </footer>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-newconv {
  &__head {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 22px 16px 8px 24px;
  }
  &__badge {
    flex: none;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: rgba(var(--v-theme-primary), 0.12);
    color: rgb(var(--v-theme-primary));
  }
  &__titles { flex: 1; min-width: 0; }
  &__title {
    margin: 0;
    font: 600 1.15rem/1.3 var(--zk-font-display);
    letter-spacing: -0.01em;
  }
  &__sub {
    margin: 2px 0 0;
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.62);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__tabs {
    display: flex;
    gap: 4px;
    margin: 14px 24px 0;
    padding: 4px;
    border-radius: 12px;
    background: rgba(var(--v-theme-on-surface), 0.06);
  }
  &__tab {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 38px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    font: 500 0.875rem/1 inherit;
    color: rgba(var(--v-theme-on-surface), 0.7);
    cursor: pointer;
    transition: background 0.2s var(--zk-ease), color 0.2s var(--zk-ease), box-shadow 0.2s var(--zk-ease);
    &:hover:not(.is-on) { color: rgb(var(--v-theme-on-surface)); }
    &.is-on {
      background: rgb(var(--v-theme-surface));
      color: rgb(var(--v-theme-primary));
      font-weight: 600;
      box-shadow: var(--zk-shadow-1);
    }
    &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 2px; }
  }

  &__fields {
    display: grid;
    gap: 12px;
    padding: 16px 24px 4px;
  }
  &__search :deep(.v-field) { border-radius: 12px; }
  &__chips { display: flex; flex-wrap: wrap; gap: 6px; }

  &__list {
    min-height: 200px;
    max-height: 44vh;
    padding: 4px 12px 8px;
  }
  &__label {
    margin: 8px 12px 6px;
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: rgba(var(--v-theme-on-surface), 0.5);
  }
  &__members { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  &__row {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border: 0;
    border-radius: 12px;
    background: transparent;
    text-align: left;
    color: inherit;
    font: inherit;
    cursor: pointer;
    transition: background 0.15s var(--zk-ease);
    &:hover:not(:disabled) { background: rgba(var(--v-theme-on-surface), 0.05); }
    &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: -2px; }
    &:disabled { opacity: 0.6; cursor: progress; }
    &.is-selected { background: rgba(var(--v-theme-primary), 0.09); }
  }
  &__who { flex: 1; min-width: 0; display: grid; }
  &__name {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.9375rem;
    font-weight: 500;
  }
  &__role {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.6875rem;
    font-weight: 600;
    background: rgba(var(--v-theme-primary), 0.12);
    color: rgb(var(--v-theme-primary));
  }
  &__mail {
    font-size: 0.8125rem;
    color: rgba(var(--v-theme-on-surface), 0.58);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &__go { color: rgba(var(--v-theme-on-surface), 0.35); transition: transform 0.15s var(--zk-ease), color 0.15s; }
  &__row:hover &__go { transform: translateX(2px); color: rgb(var(--v-theme-primary)); }
  &__check {
    flex: none;
    width: 22px;
    height: 22px;
    display: grid;
    place-items: center;
    border-radius: 7px;
    border: 2px solid rgba(var(--v-theme-on-surface), 0.28);
    transition: all 0.15s var(--zk-ease);
    &.is-on {
      border-color: rgb(var(--v-theme-primary));
      background: rgb(var(--v-theme-primary));
      color: rgb(var(--v-theme-on-primary));
    }
  }

  &__foot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 20px 16px 24px;
    border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  }
  &__note {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    max-width: 230px;
    font-size: 0.75rem;
    line-height: 1.3;
    color: rgba(var(--v-theme-on-surface), 0.55);
  }
}
</style>
