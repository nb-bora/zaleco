<script setup lang="ts">
import { mdiAccountGroup, mdiCheck, mdiCheckAll, mdiClockOutline, mdiShieldCheckOutline, mdiSignalCellular2, mdiDevices } from '@mdi/js'

// Aperçu illustratif de l'interface réelle (pas de chiffres, ni de témoignages, ni de logos inventés).
const points = [
  { icon: mdiSignalCellular2, title: 'Fiable sur réseau faible', text: 'Un envoi interrompu repart seul, sans doublon.' },
  { icon: mdiShieldCheckOutline, title: 'Organisations isolées', text: 'Chaque espace est cloisonné dans la base de données.' },
  { icon: mdiDevices, title: 'Vos appareils sous contrôle', text: 'Déconnectez un téléphone perdu en un geste.' },
]
</script>

<template>
  <div class="zk-show">
    <div class="zk-show__glow" />
    <div class="zk-show__weave" />

    <div class="zk-show__inner">
      <div class="zk-show__copy">
        <h2 class="zk-show__title">Toute votre équipe,<br>au même endroit.</h2>
        <p class="zk-show__lead">Discussions privées et de groupe, pensées pour les réseaux du quotidien.</p>
      </div>

      <!-- Fenêtre d'application miniature -->
      <div class="zk-mock" aria-hidden="true">
        <div class="zk-mock__head">
          <span class="zk-mock__avatar"><v-icon :icon="mdiAccountGroup" size="16" /></span>
          <div>
            <div class="zk-mock__name">Lancement Yaoundé</div>
            <div class="zk-mock__sub">vous, Bello, Chantal</div>
          </div>
        </div>
        <div class="zk-mock__body">
          <div class="zk-mock__msg zk-mock__msg--in" style="--d: 0.3s">
            <span class="zk-mock__who" style="--c: #8BC9A9">Chantal</span>
            La salle est confirmée pour jeudi.
            <span class="zk-mock__time">09:12</span>
          </div>
          <div class="zk-mock__msg zk-mock__msg--in" style="--d: 0.9s">
            <span class="zk-mock__who" style="--c: #F3C27A">Bello</span>
            Je m'occupe du matériel 👍
            <span class="zk-mock__time">09:14</span>
          </div>
          <div class="zk-mock__msg zk-mock__msg--out" style="--d: 1.6s">
            Parfait, je prépare la présentation.
            <span class="zk-mock__time">
              09:15
              <span class="zk-mock__state">
                <span class="is-pending"><v-icon :icon="mdiClockOutline" size="12" /></span>
                <span class="is-sent"><v-icon :icon="mdiCheck" size="12" /></span>
              </span>
            </span>
          </div>
        </div>
        <div class="zk-mock__toast" style="--d: 2.4s">
          <v-icon :icon="mdiCheckAll" size="14" />
          Réseau revenu — message envoyé une seule fois
        </div>
      </div>

      <ul class="zk-show__points">
        <li v-for="p in points" :key="p.title">
          <span class="zk-show__icon"><v-icon :icon="p.icon" size="18" /></span>
          <span><strong>{{ p.title }}</strong><br>{{ p.text }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-show {
  position: relative;
  height: 100%;
  overflow: hidden;
  border-radius: var(--zk-radius);
  color: #fff;
  background: linear-gradient(155deg, #0D7A57 0%, #0A5A41 45%, #063A2B 100%);
  isolation: isolate;

  &__glow {
    position: absolute;
    inset: -20%;
    z-index: -1;
    background:
      radial-gradient(40% 35% at 85% 10%, rgba(232, 163, 61, 0.38), transparent 70%),
      radial-gradient(35% 30% at 0% 100%, rgba(196, 83, 43, 0.32), transparent 70%);
    animation: zk-drift 18s ease-in-out infinite alternate;
  }
  // Tissage géométrique discret, estompé vers le bas.
  &__weave {
    position: absolute;
    inset: 0;
    z-index: -1;
    opacity: 0.08;
    background-image:
      linear-gradient(45deg, #fff 1px, transparent 1px),
      linear-gradient(-45deg, #fff 1px, transparent 1px);
    background-size: 26px 26px;
    mask-image: radial-gradient(120% 80% at 70% 0%, #000 20%, transparent 75%);
  }

  &__inner {
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: clamp(28px, 5vh, 48px);
    padding: clamp(32px, 5vw, 64px);
    max-width: 560px;
    margin: 0 auto;
  }
  &__title {
    font-size: clamp(1.9rem, 2.6vw, 2.6rem);
    font-weight: 700;
    line-height: 1.12;
    letter-spacing: -0.025em;
  }
  &__lead {
    margin: 14px 0 0;
    font-size: 1.02rem;
    line-height: 1.5;
    color: rgba(255, 255, 255, 0.78);
    max-width: 420px;
  }
  &__points {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 16px;
    li {
      display: flex;
      gap: 14px;
      font-size: 0.9rem;
      line-height: 1.45;
      color: rgba(255, 255, 255, 0.72);
      strong { color: #fff; font-weight: 600; }
    }
  }
  &__icon {
    flex: none;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    border-radius: var(--zk-radius);
    background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.16);
  }
}

.zk-mock {
  position: relative;
  border-radius: var(--zk-radius);
  background: rgba(8, 30, 23, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 30px 60px -20px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(10px);
  overflow: hidden;

  &__head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  &__avatar {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: #F3C27A;
    background: rgba(232, 163, 61, 0.18);
  }
  &__name { font-weight: 600; font-size: 0.86rem; }
  &__sub { font-size: 0.72rem; color: rgba(255, 255, 255, 0.55); }

  &__body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px 16px 56px;
    min-height: 200px;
  }
  &__msg {
    max-width: 78%;
    padding: 7px 11px 6px;
    border-radius: var(--zk-radius);
    font-size: 0.84rem;
    line-height: 1.4;
    opacity: 0;
    animation: zk-in 420ms var(--zk-ease) var(--d) forwards;
    &--in {
      align-self: flex-start;
      background: rgba(255, 255, 255, 0.1);
      border-bottom-left-radius: 5px;
    }
    &--out {
      align-self: flex-end;
      background: #E8A33D;
      color: #2A1A04;
      border-bottom-right-radius: 5px;
    }
  }
  &__who {
    display: block;
    font-size: 0.7rem;
    font-weight: 600;
    color: var(--c);
  }
  &__time {
    float: right;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin: 5px 0 -3px 10px;
    font-size: 0.65rem;
    opacity: 0.7;
  }
  // « Envoi… » puis « Envoyé » : l'histoire de la fiabilité, en une seconde.
  &__state {
    position: relative;
    display: inline-grid;
    width: 12px;
    span { grid-area: 1 / 1; display: inline-flex; }
    .is-pending { animation: zk-out 200ms linear calc(var(--d) + 1.1s) forwards; }
    .is-sent { opacity: 0; animation: zk-pop 260ms var(--zk-ease) calc(var(--d) + 1.2s) forwards; }
  }
  &__toast {
    position: absolute;
    left: 50%;
    bottom: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: var(--zk-radius);
    font-size: 0.72rem;
    white-space: nowrap;
    color: #DFF5EA;
    background: rgba(4, 22, 16, 0.85);
    border: 1px solid rgba(139, 201, 169, 0.35);
    opacity: 0;
    transform: translate(-50%, 6px);
    animation: zk-toast 3.2s var(--zk-ease) var(--d) forwards;
  }
}

@keyframes zk-in { from { opacity: 0; transform: translateY(8px) scale(0.98); } to { opacity: 1; transform: none; } }
@keyframes zk-out { to { opacity: 0; } }
@keyframes zk-pop { from { opacity: 0; transform: scale(0.6); } to { opacity: 1; transform: none; } }
@keyframes zk-toast {
  0% { opacity: 0; transform: translate(-50%, 6px); }
  12%, 80% { opacity: 1; transform: translate(-50%, 0); }
  100% { opacity: 0; transform: translate(-50%, 6px); }
}
@keyframes zk-drift { to { transform: translate3d(-4%, 3%, 0) rotate(4deg); } }

@media (prefers-reduced-motion: reduce) {
  .zk-mock__msg, .zk-mock__state .is-sent { opacity: 1; animation: none; }
  .zk-mock__state .is-pending { display: none; }
  .zk-mock__toast { display: none; }
  .zk-show__glow { animation: none; }
}
</style>
