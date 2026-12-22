<script setup lang="ts">
import { mdiWeatherNight, mdiWhiteBalanceSunny, mdiWifiOff } from '@mdi/js'
import { useTheme } from 'vuetify'

const theme = useTheme()
const online = useOnline()
const isDark = computed(() => theme.global.current.value.dark)
function toggleTheme() {
  const next = isDark.value ? 'zalekoLight' : 'zalekoDark'
  theme.global.name.value = next
  localStorage.setItem('zk-theme', next)
}
const year = new Date().getFullYear()
</script>

<template>
  <v-main class="zk-auth">
    <section class="zk-auth__main">
      <header class="zk-auth__bar">
        <NuxtLink to="/connexion" class="zk-auth__brand" aria-label="ZALEKO — accueil de connexion">
          <AppLogo :size="34" wordmark />
        </NuxtLink>
        <v-btn
          :icon="isDark ? mdiWhiteBalanceSunny : mdiWeatherNight" variant="text" size="small"
          :aria-label="isDark ? 'Activer le thème clair' : 'Activer le thème sombre'" @click="toggleTheme"
        />
      </header>

      <div class="zk-auth__center">
        <div class="zk-auth__form">
          <Transition name="zk-fade">
            <div v-if="!online" class="zk-auth__offline" role="status">
              <v-icon :icon="mdiWifiOff" size="18" />
              Vous êtes hors ligne. La connexion reprendra dès le retour du réseau.
            </div>
          </Transition>
          <slot />
        </div>
      </div>

      <footer class="zk-auth__foot">
        <span>© {{ year }} ZALEKO</span>
        <span aria-hidden="true">·</span>
        <span>Conçu au Cameroun</span>
      </footer>
    </section>

    <aside class="zk-auth__aside">
      <AuthShowcase />
    </aside>
  </v-main>
</template>

<style scoped lang="scss">
.zk-auth {
  min-height: 100dvh;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
  background: rgb(var(--v-theme-background));

  &__main {
    display: flex;
    flex-direction: column;
    min-height: 100dvh;
    padding: 20px clamp(20px, 4vw, 48px);
  }
  &__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 44px;
  }
  &__brand {
    color: inherit;
    text-decoration: none;
    border-radius: var(--zk-radius);
  }
  &__center {
    flex: 1;
    display: grid;
    place-items: center;
    padding: 40px 0;
  }
  &__form {
    width: 100%;
    max-width: 392px;
  }
  &__offline {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 10px 14px;
    margin-bottom: 24px;
    border-radius: var(--zk-radius);
    font-size: 0.85rem;
    color: rgb(var(--v-theme-warning));
    background: rgba(var(--v-theme-warning), 0.1);
  }
  &__foot {
    display: flex;
    gap: 8px;
    justify-content: center;
    font-size: 0.78rem;
    color: rgba(var(--v-theme-on-surface), 0.5);
  }
  &__aside {
    padding: 12px 12px 12px 0;
    height: 100dvh;
    position: sticky;
    top: 0;
  }

  @media (max-width: 1023px) {
    grid-template-columns: minmax(0, 1fr);
    &__aside { display: none; }
    &__center { place-items: start center; padding-top: clamp(32px, 9vh, 96px); }
  }
}

.zk-fade-enter-active, .zk-fade-leave-active { transition: opacity 180ms var(--zk-ease); }
.zk-fade-enter-from, .zk-fade-leave-to { opacity: 0; }
</style>
