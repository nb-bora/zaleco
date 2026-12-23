<script setup lang="ts">
import {
  mdiChatOutline, mdiChat, mdiCogOutline, mdiCog, mdiHomeOutline, mdiHome,
  mdiWeatherNight, mdiWhiteBalanceSunny, mdiLogout, mdiCheck, mdiUnfoldMoreHorizontal,
  mdiWifiOff, mdiPlus, mdiAccountGroupOutline, mdiShieldLockOutline, mdiCheckDecagram, mdiVideoOutline, mdiVideo, mdiDoorOpen,
  mdiMagnify, mdiFolderOutline, mdiFolder,
} from '@mdi/js'
import { useDisplay, useTheme } from 'vuetify'

const session = useSession()
const convs = useConversations()
const theme = useTheme()
const { mobile } = useDisplay()
const online = useOnline()
const route = useRoute()
const palette = useCommandPalette()
const isMac = ref(false)
onMounted(() => { isMac.value = /Mac|iPhone|iPad/.test(navigator.platform) })

// Seuls les modules réellement implémentés apparaissent dans la navigation.
const nav = computed(() => [
  { to: '/', label: 'Accueil', icon: mdiHomeOutline, active: mdiHome, exact: true, badge: 0 },
  { to: '/discussions', label: 'Discussions', icon: mdiChatOutline, active: mdiChat, exact: false, badge: convs.totalUnread.value },
  { to: '/reunions', label: 'Réunions', icon: mdiVideoOutline, active: mdiVideo, exact: false, badge: 0 },
  { to: '/fichiers', label: 'Fichiers', icon: mdiFolderOutline, active: mdiFolder, exact: false, badge: 0 },
  { to: '/ressources', label: 'Salles', icon: mdiDoorOpen, active: mdiDoorOpen, exact: false, badge: 0 },
  { to: '/parametres', label: 'Paramètres', icon: mdiCogOutline, active: mdiCog, exact: false, badge: 0 },
])
// Téléphone : cinq entrées au plus tiennent dans la barre du bas ; Paramètres reste accessible par la photo de profil.
const bottomNav = computed(() => nav.value.filter(i => i.to !== '/parametres'))
const isActive = (item: { to: string, exact: boolean }) => (item.exact ? route.path === item.to : route.path.startsWith(item.to))

const isDark = computed(() => theme.global.current.value.dark)
function toggleTheme() {
  const next = isDark.value ? 'zalekoLight' : 'zalekoDark'
  theme.global.name.value = next
  localStorage.setItem('zk-theme', next)
}

// Masquer la barre du bas dans un fil de discussion ouvert sur mobile (place pour le clavier).
const inThread = computed(() => /^\/discussions\/[^/]+/.test(route.path))

const newOrgDialog = ref(false)

function switchOrg(id: string) {
  if (id === session.currentOrg.value?.id) return
  session.selectOrg(id)
  convs.refresh()
  if (route.path.startsWith('/discussions/')) navigateTo('/discussions')
}

function skipToMain() {
  const el = document.getElementById('zk-main')
  el?.focus({ preventScroll: true })
  el?.scrollIntoView({ block: 'start' })
}

// Liste des conversations : rafraîchie régulièrement pour les badges non lus.
onMounted(() => {
  convs.refresh()
  useE2ee().warmUp() // enregistre l'appareil de chiffrement (silencieux si le navigateur ne le permet pas)
})
usePolling(() => convs.refresh(), 8000)
</script>

<template>
  <!-- Lien d'évitement : premier élément atteint au clavier, il saute la navigation pour aller au contenu. -->
  <a href="#zk-main" class="zk-skip" @click.prevent="skipToMain">Aller au contenu</a>

  <!-- Rail latéral (ordinateur, tablette) -->
  <v-navigation-drawer v-if="!mobile" permanent :width="84" class="zk-rail" border="0">
    <div class="zk-rail__inner">
      <NuxtLink to="/" class="zk-rail__logo" aria-label="Accueil ZALEKO">
        <AppLogo :size="40" />
      </NuxtLink>
      <nav class="zk-rail__nav" aria-label="Navigation principale">
        <NuxtLink
          v-for="item in nav" :key="item.to" :to="item.to"
          class="zk-rail__item" :class="{ 'is-active': isActive(item) }"
          :aria-current="isActive(item) ? 'page' : undefined"
        >
          <span class="zk-rail__pill">
            <v-badge :model-value="item.badge > 0" :content="item.badge > 99 ? '99+' : item.badge" color="secondary" floating>
              <v-icon :icon="isActive(item) ? item.active : item.icon" size="22" />
            </v-badge>
          </span>
          <span class="zk-rail__label">{{ item.label }}</span>
        </NuxtLink>
      </nav>
      <v-spacer />
      <v-tooltip :text="isDark ? 'Thème clair' : 'Thème sombre'" location="end">
        <template #activator="{ props }">
          <v-btn v-bind="props" :icon="isDark ? mdiWhiteBalanceSunny : mdiWeatherNight" variant="text" size="small" class="mb-2" :aria-label="isDark ? 'Activer le thème clair' : 'Activer le thème sombre'" @click="toggleTheme" />
        </template>
      </v-tooltip>
    </div>
  </v-navigation-drawer>

  <!-- Barre supérieure -->
  <v-app-bar v-if="!(mobile && inThread)" flat height="64" class="zk-topbar">
    <div class="zk-topbar__inner">
      <AppLogo v-if="mobile" :size="32" class="mr-2" />

      <!-- Sélecteur d'organisation -->
      <v-menu location="bottom start" :offset="[8, 0]" :close-on-content-click="true" content-class="zk-orgmenu-layer">
        <template #activator="{ props }">
          <button v-bind="props" class="zk-org" type="button" aria-label="Changer d'organisation">
            <span class="zk-org__badge">{{ initials(session.currentOrg.value?.name ?? '?') }}</span>
            <span class="zk-org__text">
              <span class="zk-org__name">{{ session.currentOrg.value?.name }}</span>
              <span class="zk-org__meta">{{ session.currentOrg.value?.kind === 'personal' ? 'Espace personnel · ' : '' }}{{ session.currentOrg.value?.memberCount }} membre{{ (session.currentOrg.value?.memberCount ?? 0) > 1 ? 's' : '' }}</span>
            </span>
            <v-icon :icon="mdiUnfoldMoreHorizontal" size="18" class="zk-subtle" />
          </button>
        </template>
        <div class="zk-orgmenu" role="menu">
          <div class="zk-eyebrow zk-orgmenu__label">Organisations</div>
          <button
            v-for="o in session.orgs.value" :key="o.id" type="button" role="menuitemradio"
            :aria-checked="o.id === session.currentOrg.value?.id" class="zk-orgmenu__item" :class="{ 'is-active': o.id === session.currentOrg.value?.id }"
            @click="switchOrg(o.id)"
          >
            <span class="zk-org__badge">{{ initials(o.name) }}</span>
            <span class="zk-orgmenu__text">
              <span class="zk-orgmenu__title">{{ o.name }}</span>
              <span class="zk-orgmenu__sub">{{ o.kind === 'personal' ? 'Espace personnel' : `${o.memberCount} membre${o.memberCount > 1 ? 's' : ''}` }}</span>
            </span>
            <v-icon v-if="o.id === session.currentOrg.value?.id" :icon="mdiCheck" color="primary" size="18" />
          </button>
          <div class="zk-orgmenu__sep" />
          <button type="button" role="menuitem" class="zk-orgmenu__item" @click="newOrgDialog = true">
            <span class="zk-orgmenu__icon"><v-icon :icon="mdiPlus" size="20" /></span>
            <span class="zk-orgmenu__title">Créer une organisation</span>
          </button>
          <NuxtLink to="/parametres?onglet=organisation" role="menuitem" class="zk-orgmenu__item">
            <span class="zk-orgmenu__icon"><v-icon :icon="mdiAccountGroupOutline" size="20" /></span>
            <span class="zk-orgmenu__title">Gérer les membres</span>
          </NuxtLink>
        </div>
      </v-menu>

      <!-- Recherche et commandes (Ctrl/⌘ K) -->
      <div class="zk-topbar__center">
        <button v-if="!mobile" type="button" class="zk-search" aria-label="Rechercher ou aller à… (Ctrl K)" aria-haspopup="dialog" data-test="search-trigger" @click="palette.show()">
          <v-icon :icon="mdiMagnify" size="18" />
          <span class="zk-search__text">Rechercher ou aller à…</span>
          <span class="zk-search__keys"><kbd class="zk-kbd">{{ isMac ? '⌘' : 'Ctrl' }}</kbd><kbd class="zk-kbd">K</kbd></span>
        </button>
      </div>

      <v-btn v-if="mobile" :icon="mdiMagnify" variant="text" size="small" aria-label="Rechercher ou aller à…" @click="palette.show()" />

      <v-chip v-if="!online" color="warning" variant="tonal" size="small" :prepend-icon="mdiWifiOff" class="mr-3">Hors ligne</v-chip>

      <v-btn v-if="mobile" :icon="isDark ? mdiWhiteBalanceSunny : mdiWeatherNight" variant="text" size="small" :aria-label="isDark ? 'Activer le thème clair' : 'Activer le thème sombre'" @click="toggleTheme" />

      <!-- Menu du profil -->
      <v-menu location="bottom end" :offset="[8, 0]">
        <template #activator="{ props }">
          <button v-bind="props" type="button" class="zk-profile" aria-label="Menu du profil">
            <UserAvatar :id="session.user.value?.id" :name="session.user.value?.displayName ?? '?'" :src="session.user.value?.avatarUrl" :size="36" />
          </button>
        </template>
        <div class="zk-orgmenu zk-usermenu" role="menu">
          <div class="zk-usermenu__head">
            <UserAvatar :id="session.user.value?.id" :name="session.user.value?.displayName ?? '?'" :src="session.user.value?.avatarUrl" :size="48" />
            <div class="zk-orgmenu__text">
              <span class="zk-usermenu__name">
                {{ session.user.value?.displayName }}
                <v-icon v-if="session.user.value?.emailVerified" :icon="mdiCheckDecagram" size="15" color="success" aria-label="Adresse vérifiée" />
              </span>
              <span class="zk-orgmenu__sub text-truncate">{{ session.user.value?.email }}</span>
            </div>
          </div>
          <div class="zk-orgmenu__sep" />
          <NuxtLink to="/parametres" role="menuitem" class="zk-orgmenu__item">
            <span class="zk-orgmenu__icon"><v-icon :icon="mdiCogOutline" size="20" /></span>
            <span class="zk-orgmenu__title">Paramètres</span>
          </NuxtLink>
          <NuxtLink to="/parametres?onglet=securite" role="menuitem" class="zk-orgmenu__item">
            <span class="zk-orgmenu__icon"><v-icon :icon="mdiShieldLockOutline" size="20" /></span>
            <span class="zk-orgmenu__title">Appareils et sécurité</span>
          </NuxtLink>
          <div class="zk-orgmenu__sep" />
          <button type="button" role="menuitem" class="zk-orgmenu__item zk-orgmenu__item--danger" @click="session.logout()">
            <span class="zk-orgmenu__icon"><v-icon :icon="mdiLogout" size="20" /></span>
            <span class="zk-orgmenu__title">Se déconnecter</span>
          </button>
        </div>
      </v-menu>
    </div>
  </v-app-bar>

  <v-main id="zk-main" tabindex="-1" class="zk-main">
    <v-alert v-if="!online" type="warning" density="compact" class="zk-offline" :icon="mdiWifiOff" rounded="0">
      Connexion perdue. Vos messages en attente partiront dès le retour du réseau.
    </v-alert>
    <slot />
  </v-main>

  <!-- Navigation basse (mobile) -->
  <v-bottom-navigation v-if="mobile && !inThread" grow :height="64" color="primary" class="zk-bottom" border="t" elevation="0">
    <v-btn v-for="item in bottomNav" :key="item.to" :to="item.to" :exact="item.exact" :value="item.to" :aria-label="item.label">
      <v-badge :model-value="item.badge > 0" :content="item.badge > 99 ? '99+' : item.badge" color="secondary" floating>
        <v-icon :icon="isActive(item) ? item.active : item.icon" />
      </v-badge>
      <span>{{ item.label }}</span>
    </v-btn>
  </v-bottom-navigation>

  <NewOrgDialog v-model="newOrgDialog" />
  <CommandPalette />
  <DriveUploadTray />
</template>

<style scoped lang="scss">
.zk-rail {
  background: rgb(var(--v-theme-background)) !important;
  border-right: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)) !important;

  &__inner {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 12px 0;
  }
  &__logo {
    display: grid;
    place-items: center;
    height: 40px;
    margin: 0 0 24px;
    border-radius: var(--zk-radius);
  }
  &__nav {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    align-items: center;
  }
  &__item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    width: 72px;
    padding: 4px 0;
    text-decoration: none;
    color: rgba(var(--v-theme-on-surface), 0.68);
    border-radius: var(--zk-radius);
    &:hover .zk-rail__pill { background: rgba(var(--v-theme-on-surface), 0.06); }
    &.is-active {
      color: rgb(var(--v-theme-on-surface));
      .zk-rail__pill {
        background: rgba(var(--v-theme-primary), 0.14);
        color: rgb(var(--v-theme-primary));
      }
      .zk-rail__label { font-weight: 600; }
    }
  }
  &__pill {
    width: 52px;
    height: 32px;
    display: grid;
    place-items: center;
    border-radius: var(--zk-radius);
    transition: background-color 160ms var(--zk-ease);
  }
  &__label {
    font-size: 0.7rem;
    letter-spacing: 0.01em;
  }
}

.zk-topbar {
  background: rgba(var(--v-theme-background), 0.86) !important;
  backdrop-filter: saturate(160%) blur(12px);
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  &__inner {
    display: flex;
    align-items: center;
    width: 100%;
    padding: 0 16px 0 20px;
    gap: 4px;
    min-width: 0;
    @media (max-width: 959px) { padding: 0 8px 0 12px; }
  }
  &__center { flex: 1 1 auto; display: flex; justify-content: center; min-width: 0; padding: 0 16px; }
}

.zk-search {
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(440px, 100%);
  height: 40px;
  padding: 0 8px 0 14px;
  border-radius: var(--zk-radius);
  color: rgba(var(--v-theme-on-surface), 0.6);
  background: rgba(var(--v-theme-on-surface), 0.045);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  text-align: left;
  transition: background-color 140ms var(--zk-ease), border-color 140ms var(--zk-ease), box-shadow 140ms var(--zk-ease);
  &:hover { background: rgb(var(--v-theme-surface)); border-color: rgba(var(--v-border-color), 0.24); box-shadow: var(--zk-shadow-1); }
  &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 2px; }
  &__text { flex: 1 1 auto; font-size: 0.88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__keys { display: inline-flex; gap: 3px; }
}

.zk-org {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px 6px 6px;
  border-radius: var(--zk-radius);
  max-width: 320px;
  min-width: 0;
  flex: 0 1 auto;
  text-align: left;
  transition: background-color 160ms var(--zk-ease);
  &:hover { background: rgba(var(--v-theme-on-surface), 0.05); }
  &__badge {
    flex: none;
    width: 34px;
    height: 34px;
    border-radius: var(--zk-radius);
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 0.8rem;
    color: rgb(var(--v-theme-on-secondary));
    background: rgb(var(--v-theme-secondary));
    &--sm { width: 28px; height: 28px; border-radius: 8px; font-size: 0.7rem; }
  }
  &__text { display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
  &__name { font-weight: 600; font-size: 0.92rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__meta { font-size: 0.72rem; color: rgba(var(--v-theme-on-surface), 0.55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
}

.zk-orgmenu {
  width: min(320px, calc(100vw - 24px));
  padding: 8px;
  border-radius: var(--zk-radius);
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  box-shadow: var(--zk-shadow-2);
  &__label { padding: 8px 10px 6px; }
  &__sep { height: 1px; margin: 8px 6px; background: rgba(var(--v-border-color), var(--v-border-opacity)); }
  &__item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--zk-radius);
    text-align: left;
    text-decoration: none;
    color: inherit;
    transition: background-color 140ms var(--zk-ease);
    &:hover { background: rgba(var(--v-theme-on-surface), 0.06); }
    &.is-active { background: rgba(var(--v-theme-primary), 0.09); }
  }
  &__text { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; line-height: 1.25; }
  &__title { flex: 1 1 auto; min-width: 0; font-size: 0.92rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  &__sub { font-size: 0.75rem; color: rgba(var(--v-theme-on-surface), 0.58); }
  &__icon {
    flex: none;
    width: 34px;
    height: 34px;
    border-radius: var(--zk-radius);
    display: grid;
    place-items: center;
    color: rgba(var(--v-theme-on-surface), 0.72);
    background: rgba(var(--v-theme-on-surface), 0.06);
  }
}

.zk-usermenu {
  width: min(300px, calc(100vw - 24px));
  &__head { display: flex; align-items: center; gap: 12px; padding: 10px 10px 4px; }
  &__name { display: flex; align-items: center; gap: 5px; font-size: 0.98rem; font-weight: 650; }
}
.zk-orgmenu__item--danger {
  color: rgb(var(--v-theme-error));
  .zk-orgmenu__icon { color: rgb(var(--v-theme-error)); background: rgba(var(--v-theme-error), 0.1); }
  &:hover { background: rgba(var(--v-theme-error), 0.08); }
}

.zk-profile {
  border-radius: 50%;
  transition: box-shadow 140ms var(--zk-ease);
  &:hover { box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.18); }
  margin-left: 6px;
}

.zk-main {
  min-height: 100dvh;
  &:focus { outline: none; }
}

.zk-skip {
  position: fixed;
  top: 8px;
  left: 8px;
  z-index: 3000;
  padding: 10px 16px;
  border-radius: var(--zk-radius);
  font-weight: 600;
  font-size: 0.9rem;
  text-decoration: none;
  color: rgb(var(--v-theme-on-primary));
  background: rgb(var(--v-theme-primary));
  box-shadow: var(--zk-shadow-2);
  transform: translateY(-160%);
  transition: transform 140ms var(--zk-ease);
  &:focus { transform: none; }
}

.zk-offline {
  position: sticky;
  top: 64px;
  z-index: 5;
}

.zk-bottom {
  background: rgb(var(--v-theme-surface)) !important;
  padding-bottom: env(safe-area-inset-bottom);
  :deep(.v-btn) { min-width: 0; padding: 0 2px; font-size: 0.7rem; letter-spacing: 0; }
}
</style>
