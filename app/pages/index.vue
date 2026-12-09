<script setup lang="ts">
import {
  mdiArrowRight, mdiChatPlusOutline, mdiAccountPlusOutline, mdiChatOutline,
  mdiCheckCircleOutline, mdiProgressClock, mdiVideoPlusOutline, mdiVideoOutline, mdiKeyboardOutline, mdiInformationOutline, mdiAlertCircleOutline,
} from '@mdi/js'

useHead({ title: 'Accueil · ZALEKO' })

const session = useSession()
const convs = useConversations()
const meetings = useMeetings()
const joinCode = ref('')
const live = ref<MeetingSummary[]>([])
onMounted(async () => { live.value = await meetings.active() })

const greeting = computed(() => {
  const h = new Date().getHours()
  return h < 5 ? 'Bonne nuit' : h < 18 ? 'Bonjour' : 'Bonsoir'
})
const firstName = computed(() => session.user.value?.displayName.split(/\s+/)[0] ?? '')
const recent = computed(() => convs.list.value.slice(0, 5))
const unreadConvs = computed(() => convs.list.value.filter(c => convs.unread(c) > 0).length)

// Transparence : ce qui fonctionne aujourd'hui, ce qui ne l'est pas encore.
const status = [
  { ok: true, text: 'Discussions privées et de groupe' },
  { ok: true, text: 'Envoi fiable : nouvel essai sans doublon, ordre garanti' },
  { ok: true, text: 'Isolation des organisations (RLS PostgreSQL)' },
  { ok: true, text: 'Gestion des appareils connectés' },
  { ok: false, text: 'Chiffrement de bout en bout (prototype validé, non intégré)' },
  { ok: true, text: 'Réunions vidéo (aperçu) : micro, caméra, partage d\'écran, main levée, réactions' },
  { ok: false, text: 'Réunions : planification, enregistrement, salles de groupe' },
  { ok: false, text: 'Fichiers, notifications, application mobile' },
]
</script>

<template>
  <div class="zk-home">
    <header class="zk-home__hero">
      <div>
        <div class="zk-eyebrow mb-2">{{ session.currentOrg.value?.name }}</div>
        <h1 class="zk-home__title">{{ greeting }}, {{ firstName }}</h1>
        <p class="zk-muted mt-2 mb-0">
          <template v-if="convs.totalUnread.value">
            {{ convs.totalUnread.value }} message{{ convs.totalUnread.value > 1 ? 's' : '' }} non lu{{ convs.totalUnread.value > 1 ? 's' : '' }}
            dans {{ unreadConvs }} discussion{{ unreadConvs > 1 ? 's' : '' }}.
          </template>
          <template v-else>Vous êtes à jour.</template>
        </p>
      </div>
      <div class="d-flex ga-2 flex-wrap">
        <v-btn color="primary" :prepend-icon="mdiVideoPlusOutline" :loading="meetings.starting.value" @click="meetings.start()">Nouvelle réunion</v-btn>
        <v-btn variant="tonal" :prepend-icon="mdiChatPlusOutline" to="/discussions?nouveau=1">Nouvelle discussion</v-btn>
        <v-btn v-if="session.canManage.value" variant="tonal" :prepend-icon="mdiAccountPlusOutline" to="/parametres?onglet=organisation">Ajouter un membre</v-btn>
      </div>
    </header>

    <section class="zk-panel zk-meet" aria-labelledby="meet-title">
      <div>
        <h2 id="meet-title" class="text-h6">Réunions</h2>
        <p class="zk-muted text-body-2 mb-0">Rejoignez avec un code ou un lien d'invitation.</p>
      </div>
      <form class="zk-meet__join" @submit.prevent="meetings.joinWith(joinCode)">
        <v-text-field v-model="joinCode" placeholder="abc-defg-hij" density="comfortable" hide-details :prepend-inner-icon="mdiKeyboardOutline" aria-label="Code de la réunion" autocapitalize="none" spellcheck="false" />
        <v-btn type="submit" variant="tonal" :disabled="!joinCode.trim()">Rejoindre</v-btn>
      </form>
      <p v-if="meetings.error.value" class="text-error text-body-2 mb-0 w-100" role="alert">{{ meetings.error.value }}</p>
      <ul v-if="live.length" class="zk-meet__live" aria-label="Réunions en cours">
        <li v-for="m in live" :key="m.id">
          <v-icon :icon="mdiVideoOutline" size="18" color="success" />
          <span class="flex-1-1 text-truncate">{{ m.title ?? m.conversationTitle ?? `Réunion de ${m.creatorName}` }}</span>
          <v-btn size="small" variant="tonal" color="primary" :to="`/appel/${session.currentOrg.value?.id}/${m.code}`">Rejoindre</v-btn>
        </li>
      </ul>
    </section>

    <div class="zk-home__grid">
      <!-- Discussions récentes -->
      <section class="zk-panel zk-home__recent" aria-labelledby="recent-title">
        <div class="zk-home__section-head">
          <h2 id="recent-title" class="text-h6">Discussions récentes</h2>
          <v-btn variant="text" size="small" :append-icon="mdiArrowRight" to="/discussions">Tout voir</v-btn>
        </div>

        <div v-if="convs.status.value === 'loading' || convs.status.value === 'idle'" class="pa-2">
          <v-skeleton-loader v-for="i in 3" :key="i" type="list-item-avatar-two-line" />
        </div>
        <EmptyState v-else-if="convs.status.value === 'error'" :icon="mdiAlertCircleOutline" tone="error" title="Chargement impossible" :text="convs.error.value ?? undefined">
          <v-btn variant="tonal" @click="convs.refresh()">Réessayer</v-btn>
        </EmptyState>
        <EmptyState v-else-if="!recent.length" :icon="mdiChatOutline" title="Aucune discussion" text="Lancez une conversation avec un membre de votre organisation.">
          <v-btn color="primary" variant="tonal" to="/discussions?nouveau=1">Commencer</v-btn>
        </EmptyState>
        <v-list v-else class="py-0" lines="two">
          <v-list-item v-for="c in recent" :key="c.id" :to="`/discussions/${c.id}`" class="zk-home__conv" rounded="lg">
            <template #prepend>
              <UserAvatar :id="convs.peerOf(c)?.id ?? c.id" :name="convs.titleOf(c)" :size="42" class="mr-3" />
            </template>
            <v-list-item-title class="font-weight-semibold">{{ convs.titleOf(c) }}</v-list-item-title>
            <v-list-item-subtitle>{{ c.last?.body ?? 'Aucun message' }}</v-list-item-subtitle>
            <template #append>
              <div class="d-flex flex-column align-end ga-1">
                <span class="text-caption zk-subtle zk-tabular">{{ formatListDate(c.last?.at ?? c.updatedAt) }}</span>
                <v-badge v-if="convs.unread(c)" :content="convs.unread(c)" color="primary" inline />
              </div>
            </template>
          </v-list-item>
        </v-list>
      </section>

      <!-- État de la plateforme -->
      <section class="zk-panel zk-home__status" aria-labelledby="status-title">
        <div class="zk-home__section-head">
          <h2 id="status-title" class="text-h6">Version 0.1</h2>
          <v-chip size="small" color="secondary" variant="tonal">Aperçu</v-chip>
        </div>
        <ul class="zk-home__status-list">
          <li v-for="s in status" :key="s.text" :class="{ 'is-pending': !s.ok }">
            <v-icon :icon="s.ok ? mdiCheckCircleOutline : mdiProgressClock" size="18" :color="s.ok ? 'success' : undefined" />
            <span>{{ s.text }}</span>
          </li>
        </ul>
        <v-alert :icon="mdiInformationOutline" density="compact" class="mt-4 text-body-2" color="info">
          Les messages sont chiffrés pendant le transport (HTTPS), mais pas encore de bout en bout : le serveur peut les lire.
        </v-alert>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-home {
  max-width: 1180px;
  margin: 0 auto;
  padding: clamp(20px, 4vw, 40px) clamp(16px, 4vw, 40px) 96px;

  &__hero {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    flex-wrap: wrap;
    margin-bottom: 32px;
  }
  &__title {
    font-size: clamp(1.75rem, 3vw, 2.4rem);
  }
  &__grid {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
    gap: 20px;
    align-items: start;
    @media (max-width: 959px) { grid-template-columns: minmax(0, 1fr); }
  }
  &__recent, &__status { padding: 20px; }
  &__section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }
  &__conv { margin: 2px 0; }
  &__status-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 10px;
    li {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      font-size: 0.9rem;
      line-height: 1.4;
      &.is-pending { color: rgba(var(--v-theme-on-surface), 0.55); }
    }
  }
}

.zk-meet {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px 32px;
  padding: 20px 24px;
  margin-bottom: 24px;
  &__join { display: flex; gap: 8px; flex: 1; min-width: 260px; max-width: 420px; }
  &__live { list-style: none; margin: 0; padding: 0; width: 100%; display: grid; gap: 8px; li { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(var(--v-theme-success), 0.08); } }
}
</style>
