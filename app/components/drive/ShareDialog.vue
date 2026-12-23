<script setup lang="ts">
import { mdiClose, mdiDomain, mdiAccountGroupOutline, mdiAccountPlusOutline, mdiLockOutline } from '@mdi/js'

// Accès à un fichier ou à un dossier. Rien n'est envoyé avant « Enregistrer ».
const props = defineProps<{ modelValue: boolean, base: string, orgId: string, item: DriveItem | null }>()
const emit = defineEmits<{ 'update:modelValue': [v: boolean], 'saved': [] }>()

type Access = Pick<DriveShare, 'type' | 'id' | 'name' | 'email' | 'avatarUrl' | 'role'>
const list = ref<Access[]>([])
const inherited = ref<DriveShare[]>([])
const people = ref<{ id: string, displayName: string, email: string, avatarUrl: string | null }[]>([])
const groups = ref<{ id: string, name: string, memberCount: number }[]>([])
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const add = ref<string | null>(null)
const typed = ref('')
const ROLES = [{ value: 'viewer', title: 'Peut consulter' }, { value: 'editor', title: 'Peut modifier' }]
const keyOf = (a: { type: string, id: string | null }) => `${a.type}:${a.id ?? ''}`

watch(() => props.modelValue, async (v) => {
  if (!v || !props.item) return
  loading.value = true; error.value = ''; add.value = null; list.value = []; inherited.value = []
  try {
    const [d, p, g] = await Promise.all([
      api<DriveDetail>(`${props.base}/items/${props.item.id}`),
      api<typeof people.value>(`/api/orgs/${props.orgId}/members`),
      api<typeof groups.value>(`/api/orgs/${props.orgId}/groups`),
    ])
    list.value = (d.shares ?? []).filter(s => !s.inheritedFrom).map(({ inheritedFrom: _, ...s }) => s)
    inherited.value = (d.shares ?? []).filter(s => s.inheritedFrom)
    people.value = p; groups.value = g
  } catch (e) { error.value = errorMessage(e) } finally { loading.value = false }
})

const options = computed(() => {
  const taken = new Set(list.value.map(keyOf))
  return [
    { value: 'everyone:', title: 'Toute l\'organisation', sub: 'Tous les membres, actuels et futurs' },
    ...groups.value.map(g => ({ value: `group:${g.id}`, title: g.name, sub: `Groupe · ${g.memberCount} membre${g.memberCount > 1 ? 's' : ''}` })),
    ...people.value.filter(p => p.id !== props.item?.owner.id).map(p => ({ value: `user:${p.id}`, title: p.displayName, sub: p.email })),
  ].filter(o => !taken.has(o.value))
})
watch(add, (v) => {
  const o = options.value.find(x => x.value === v)
  if (!v || !o) return
  const [type, id] = v.split(':') as ['user' | 'group' | 'everyone', string]
  list.value.push({ type, id: id || null, name: o.title, email: type === 'user' ? o.sub : null, avatarUrl: people.value.find(p => p.id === id)?.avatarUrl ?? null, role: 'viewer' })
  // Champ vidé, prêt pour la personne suivante (le composant y recopie sinon le nom choisi).
  setTimeout(() => { add.value = null; typed.value = '' })
})
const remove = (a: Access) => { list.value = list.value.filter(x => x !== a) }

async function save() {
  saving.value = true; error.value = ''
  try {
    await api(`${props.base}/items/${props.item!.id}/shares`, { method: 'PUT', body: { shares: list.value.map(a => ({ type: a.type, ...(a.id ? { id: a.id } : {}), role: a.role })) } })
    emit('saved'); emit('update:modelValue', false)
  } catch (e) { error.value = errorMessage(e) } finally { saving.value = false }
}
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="560" scrollable @update:model-value="emit('update:modelValue', $event)">
    <v-card v-if="item" rounded="lg" data-test="share-dialog">
      <div class="zk-sh__head">
        <DriveItemIcon :item="item" :size="26" />
        <h2 class="zk-sh__title">Partager « {{ item.name }} »</h2>
        <v-btn :icon="mdiClose" variant="text" size="small" aria-label="Fermer" @click="emit('update:modelValue', false)" />
      </div>
      <v-card-text class="zk-sh__body">
        <v-autocomplete v-model="add" v-model:search="typed" :items="options" item-title="title" item-value="value" :loading="loading" :disabled="loading" placeholder="Ajouter une personne, un groupe…" aria-label="Ajouter une personne ou un groupe" :prepend-inner-icon="mdiAccountPlusOutline" variant="outlined" density="comfortable" hide-details no-data-text="Personne d'autre à ajouter" data-test="share-add">
          <template #item="{ props: p, item: o }"><v-list-item v-bind="p" :subtitle="o.raw.sub" /></template>
        </v-autocomplete>
        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mt-3">{{ error }}</v-alert>

        <h3 class="zk-eyebrow mt-5 mb-1">Accès</h3>
        <ul class="zk-sh__list">
          <li class="zk-sh__row">
            <UserAvatar :id="item.owner.id" :name="item.owner.name" :src="item.owner.avatarUrl" :size="36" />
            <span class="zk-sh__who"><strong>{{ item.owner.name }}</strong></span>
            <span class="zk-sh__fixed">Propriétaire</span>
          </li>
          <li v-for="a in list" :key="keyOf(a)" class="zk-sh__row">
            <UserAvatar v-if="a.type === 'user'" :id="a.id!" :name="a.name" :src="a.avatarUrl" :size="36" />
            <span v-else class="zk-sh__ico"><v-icon :icon="a.type === 'group' ? mdiAccountGroupOutline : mdiDomain" size="20" /></span>
            <span class="zk-sh__who"><strong>{{ a.name }}</strong><small>{{ a.type === 'user' ? a.email : a.type === 'group' ? 'Groupe' : 'Tous les membres, actuels et futurs' }}</small></span>
            <v-select v-model="a.role" :items="ROLES" variant="plain" density="compact" hide-details class="zk-sh__role" :aria-label="`Droit de ${a.name}`" />
            <v-btn :icon="mdiClose" size="x-small" variant="text" :aria-label="`Retirer l'accès de ${a.name}`" @click="remove(a)" />
          </li>
        </ul>
        <p v-if="!loading && !list.length && !inherited.length" class="zk-sh__none"><v-icon :icon="mdiLockOutline" size="18" />Privé : personne d'autre n'y a accès.</p>
        <template v-if="inherited.length">
          <h3 class="zk-eyebrow mt-5 mb-1">Hérités d'un dossier parent</h3>
          <ul class="zk-sh__list">
            <li v-for="(a, i) in inherited" :key="i" class="zk-sh__row">
              <UserAvatar v-if="a.type === 'user'" :id="a.id!" :name="a.name" :src="a.avatarUrl" :size="36" />
              <span v-else class="zk-sh__ico"><v-icon :icon="a.type === 'group' ? mdiAccountGroupOutline : mdiDomain" size="20" /></span>
              <span class="zk-sh__who"><strong>{{ a.name }}</strong><small>Par le dossier « {{ a.inheritedFrom }} »</small></span>
              <span class="zk-sh__fixed">{{ a.role === 'editor' ? 'Peut modifier' : 'Peut consulter' }}</span>
            </li>
          </ul>
        </template>
        <p v-if="item.kind === 'folder'" class="zk-sh__hint">Ces accès valent pour tout le contenu du dossier.</p>
      </v-card-text>
      <v-card-actions class="px-6 pb-5">
        <v-spacer />
        <v-btn variant="text" @click="emit('update:modelValue', false)">Annuler</v-btn>
        <v-btn color="primary" variant="flat" :loading="saving" :disabled="loading" data-test="share-save" @click="save">Enregistrer</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped lang="scss">
.zk-sh {
  &__head { display: flex; align-items: center; gap: 12px; padding: 18px 16px 8px 24px; }
  &__title { flex: 1; min-width: 0; font-size: 1.12rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__body { padding: 12px 24px 8px !important; }
  &__list { list-style: none; margin: 0; padding: 0; }
  &__row { display: flex; align-items: center; gap: 12px; min-height: 56px; }
  &__ico { width: 36px; height: 36px; flex: none; display: grid; place-items: center; border-radius: 50%; color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), .1); }
  &__who { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; strong { font-weight: 500; font-size: .92rem; } small { font-size: .78rem; color: rgba(var(--v-theme-on-surface), .62); } strong, small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
  &__role { flex: none; width: 148px; :deep(.v-select__selection-text) { font-size: .86rem; } }
  &__fixed { font-size: .84rem; color: rgba(var(--v-theme-on-surface), .62); }
  @media (max-width: 519px) { &__row { flex-wrap: wrap; row-gap: 0; padding: 6px 0; } &__who { flex-basis: calc(100% - 100px); } &__role { order: 3; flex: 0 0 160px; margin-left: 48px; } &__fixed { order: 3; margin-left: 48px; } }
  &__none, &__hint { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; font-size: .86rem; color: rgba(var(--v-theme-on-surface), .62); }
}
</style>
