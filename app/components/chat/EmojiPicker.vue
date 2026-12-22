<script setup lang="ts">
import { mdiClockOutline, mdiEmoticonOutline, mdiHandWaveOutline, mdiPaw, mdiFoodOutline, mdiSoccer, mdiCarOutline, mdiLightbulbOutline, mdiHeartOutline } from '@mdi/js'

const emit = defineEmits<{ pick: [emoji: string] }>()

const SETS: { id: string, label: string, icon: string, items: string }[] = [
  { id: 'smileys', label: 'Visages', icon: mdiEmoticonOutline, items: '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 ☺️ 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🤐 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😔 😪 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖' },
  { id: 'gestes', label: 'Gestes', icon: mdiHandWaveOutline, items: '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 💪 👏 🙌 👐 🤲 ✍️ 💅 🤳 🙋 🙆 🙅 🤦 🤷 🙇 💁 🧏' },
  { id: 'coeurs', label: 'Cœurs', icon: mdiHeartOutline, items: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💋 💯 💢 💥 💫 💦 💨 🔥 ⭐ 🌟 ✨ ⚡ 🎉 🎊 🎈 🎁 🏆 🥇' },
  { id: 'nature', label: 'Nature', icon: mdiPaw, items: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🦅 🦆 🦉 🐺 🐴 🦄 🐝 🦋 🐌 🐞 🐢 🐍 🐙 🐠 🐬 🐳 🦈 🐘 🦒 🦓 🌳 🌴 🌵 🌿 🍀 🌸 🌹 🌻 🌞 🌙 ⛅ 🌧️ ⛈️ 🌈 ❄️ 🌊' },
  { id: 'nourriture', label: 'Nourriture', icon: mdiFoodOutline, items: '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥑 🍅 🥕 🌽 🌶️ 🥔 🍠 🍞 🥐 🧀 🥚 🍳 🥞 🥓 🍗 🍖 🌭 🍔 🍟 🍕 🌮 🌯 🥗 🍝 🍜 🍲 🍛 🍣 🍤 🍚 🍰 🎂 🍩 🍪 🍫 🍬 ☕ 🍵 🥤 🍺 🍷 🥂' },
  { id: 'activites', label: 'Activités', icon: mdiSoccer, items: '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🥊 🏋️ 🚴 🏊 🧘 🎮 🎯 🎲 🎭 🎨 🎬 🎤 🎧 🎸 🥁 🎹 🎺 🎻 📚 ✏️ 💻 📱 📷 🎥 📞' },
  { id: 'voyage', label: 'Voyage', icon: mdiCarOutline, items: '🚗 🚕 🚌 🚎 🏎️ 🚓 🚑 🚒 🚚 🏍️ 🚲 🛵 ✈️ 🚀 🚁 ⛵ 🚢 🚂 🏠 🏢 🏥 🏫 🏪 ⛪ 🕌 🌍 🌅 🌃 🗺️ 🧭 ⏰ 📍' },
  { id: 'objets', label: 'Objets', icon: mdiLightbulbOutline, items: '💡 🔦 📌 📎 ✂️ 🔒 🔑 🔔 📣 💬 💭 🗓️ 📅 📝 📁 📊 📈 📉 💰 💳 🧾 📦 🛒 🔧 🔨 ⚙️ 🧰 💊 🩺 ✅ ❌ ⚠️ ❓ ❗ ➕ ➖ ✔️ 🔴 🟢 🔵 🟡' },
]
const RECENT_KEY = 'zk-emoji-recent'

const recent = ref<string[]>([])
const active = ref('smileys')
onMounted(() => { try { recent.value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') } catch { recent.value = [] } })

const tabs = computed(() => [
  ...(recent.value.length ? [{ id: 'recent', label: 'Récents', icon: mdiClockOutline, items: '' }] : []),
  ...SETS,
])
const shown = computed(() => (active.value === 'recent' ? recent.value : SETS.find(s => s.id === active.value)!.items.split(' ')))

function pick(e: string) {
  recent.value = [e, ...recent.value.filter(x => x !== e)].slice(0, 24)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent.value)) } catch { /* stockage indisponible */ }
  emit('pick', e)
}
</script>

<template>
  <div class="zk-emoji" role="dialog" aria-label="Choisir un emoji">
    <div class="zk-emoji__tabs" role="tablist">
      <button
        v-for="t in tabs" :key="t.id" type="button" role="tab" :aria-selected="active === t.id" :title="t.label" :aria-label="t.label"
        :class="{ 'is-on': active === t.id }" @click="active = t.id"
      >
        <v-icon :icon="t.icon" size="20" />
      </button>
    </div>
    <div class="zk-emoji__grid" role="listbox">
      <button v-for="e in shown" :key="e" type="button" role="option" :aria-label="e" @click="pick(e)">{{ e }}</button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.zk-emoji {
  width: 328px;
  max-width: calc(100vw - 24px);
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--zk-radius);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.18);
  overflow: hidden;

  &__tabs {
    display: flex;
    gap: 2px;
    padding: 6px;
    border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    button {
      flex: 1;
      height: 34px;
      border-radius: var(--zk-radius);
      color: rgba(var(--v-theme-on-surface), 0.55);
      &:hover { background: rgba(var(--v-theme-on-surface), 0.06); }
      &.is-on { color: rgb(var(--v-theme-primary)); background: rgba(var(--v-theme-primary), 0.1); }
    }
  }
  &__grid {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 2px;
    padding: 8px;
    height: 236px;
    overflow-y: auto;
    button {
      aspect-ratio: 1;
      font-size: 1.4rem;
      line-height: 1;
      border-radius: 8px;
      &:hover, &:focus-visible { background: rgba(var(--v-theme-on-surface), 0.08); }
    }
  }
}
</style>
