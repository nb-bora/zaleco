<script setup lang="ts">
import { mdiSend, mdiPaperclip, mdiEmoticonOutline, mdiMicrophone, mdiClose, mdiDeleteOutline, mdiAlertCircleOutline, mdiRefresh } from '@mdi/js'

const emit = defineEmits<{ send: [payload: { body: string, attachments: Att[] }] }>()
const props = defineProps<{ disabled?: boolean, placeholder?: string, uploadBase?: string, encrypt?: boolean }>()

const MAX = 8000
const text = ref('')
const area = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const emojiOpen = ref(false)
const remaining = computed(() => MAX - text.value.length)

// ---------------------------------------------------------------- pièces jointes en préparation
interface Pending {
  key: string, name: string, size: number, kind: 'image' | 'audio' | 'file', preview: string | null
  progress: number, status: 'uploading' | 'done' | 'error', error?: string, att?: Att, file: Blob
  meta: Omit<UploadOptions, 'onProgress' | 'signal' | 'name'>, abort: AbortController
}
const pending = ref<Pending[]>([])
const uploading = computed(() => pending.value.some(p => p.status === 'uploading'))
const ready = computed(() => pending.value.filter(p => p.status === 'done').map(p => p.att!))
const canSend = computed(() => (text.value.trim().length > 0 || ready.value.length > 0) && remaining.value >= 0 && !uploading.value)
const notice = ref<string | null>(null)

function describe(e: unknown) {
  const err = e as { statusCode?: number, data?: { data?: { message?: string }, message?: string } }
  if (err.statusCode === 0) return 'Réseau indisponible.'
  return err.data?.data?.message ?? err.data?.message ?? 'Envoi impossible.'
}

async function runUpload(p: Pending) {
  p.status = 'uploading'
  p.error = undefined
  p.progress = 0
  p.abort = new AbortController()
  try {
    p.att = await uploadAttachment(props.uploadBase!, p.file, { ...p.meta, name: p.name, signal: p.abort.signal, encrypt: props.encrypt, onProgress: r => (p.progress = r) })
    p.status = 'done'
  } catch (e) {
    if ((e as { aborted?: boolean }).aborted) return
    p.status = 'error'
    p.error = describe(e)
  }
}

async function addFiles(files: Iterable<File | Blob>, meta: Pending['meta'] & { name?: string } = {}) {
  if (!props.uploadBase) return
  notice.value = null
  for (const f of files) {
    if (pending.value.length >= MAX_PER_MESSAGE) { notice.value = `${MAX_PER_MESSAGE} pièces jointes au plus par message.`; break }
    const name = (f as File).name || meta.name || 'fichier'
    if (f.size > MAX_ATTACHMENT_BYTES) { notice.value = `« ${name} » dépasse ${MAX_ATTACHMENT_BYTES / 1024 / 1024} Mo.`; continue }
    if (!f.size) { notice.value = `« ${name} » est vide.`; continue }
    const isImage = f.type.startsWith('image/')
    const dims = isImage ? await imageSize(f) : null
    const p = reactive<Pending>({
      key: uuidv4(), name, size: f.size, kind: f.type.startsWith('audio/') ? 'audio' : isImage ? 'image' : 'file',
      preview: isImage ? URL.createObjectURL(f) : null, progress: 0, status: 'uploading', file: f,
      meta: { ...(dims ?? {}), durationMs: meta.durationMs, waveform: meta.waveform }, abort: new AbortController(),
    })
    pending.value.push(p)
    runUpload(p)
  }
}

function removePending(p: Pending) {
  p.abort.abort()
  if (p.preview) URL.revokeObjectURL(p.preview)
  pending.value = pending.value.filter(x => x !== p)
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length) addFiles(Array.from(input.files))
  input.value = ''
}

// Coller une capture d'écran ou un fichier copié.
function onPaste(e: ClipboardEvent) {
  const files = Array.from(e.clipboardData?.files ?? [])
  if (!files.length) return
  e.preventDefault()
  addFiles(files)
}

// ---------------------------------------------------------------- message vocal
const voice = useVoiceRecorder()
async function startVoice() {
  notice.value = null
  if (!props.uploadBase) return
  if (!(await voice.start())) notice.value = voice.error.value
}
async function sendVoice() {
  const r = await voice.stop()
  if (!r) { notice.value = 'Message vocal trop court.'; return }
  const ext = r.blob.type.includes('ogg') ? 'ogg' : r.blob.type.includes('mp4') ? 'm4a' : 'webm'
  const file = new File([r.blob], `vocal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`, { type: r.blob.type })
  const p = reactive<Pending>({
    key: uuidv4(), name: file.name, size: file.size, kind: 'audio', preview: null, progress: 0, status: 'uploading', file,
    meta: { durationMs: r.durationMs, waveform: r.waveform }, abort: new AbortController(),
  })
  pending.value.push(p)
  await runUpload(p)
  if (p.status === 'done') send() // un vocal part tout de suite, comme dans les messageries mobiles
}

// ---------------------------------------------------------------- envoi
function autosize() {
  const el = area.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`
}

function send() {
  if (!canSend.value) return
  emit('send', { body: text.value.trim(), attachments: ready.value })
  pending.value.forEach(p => p.preview && URL.revokeObjectURL(p.preview))
  pending.value = []
  text.value = ''
  notice.value = null
  nextTick(autosize)
  area.value?.focus()
}

function insertEmoji(e: string) {
  const el = area.value
  if (!el) { text.value += e; return }
  const a = el.selectionStart ?? text.value.length
  const b = el.selectionEnd ?? a
  text.value = text.value.slice(0, a) + e + text.value.slice(b)
  nextTick(() => { el.focus(); el.setSelectionRange(a + e.length, a + e.length); autosize() })
}

// Entrée : envoyer. Maj+Entrée : nouvelle ligne. Pas d'envoi pendant une composition IME.
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    send()
  }
}

onBeforeUnmount(() => pending.value.forEach(p => p.preview && URL.revokeObjectURL(p.preview)))
defineExpose({
  focus: () => area.value?.focus(),
  addFiles,
  getText: () => text.value,
  /** Remplace le texte saisi (modification d'un message, restauration d'un brouillon). */
  setText: (t: string) => { text.value = t; nextTick(() => { autosize(); area.value?.focus(); area.value?.setSelectionRange(t.length, t.length) }) },
})
</script>

<template>
  <div class="zk-composer-wrap">
    <!-- Pièces jointes en préparation -->
    <div v-if="pending.length || notice" class="zk-tray">
      <p v-if="notice" class="zk-tray__notice" role="alert"><v-icon :icon="mdiAlertCircleOutline" size="16" /> {{ notice }}</p>
      <ul v-if="pending.length">
        <li v-for="p in pending" :key="p.key" :class="{ 'is-error': p.status === 'error' }">
          <img v-if="p.preview" :src="p.preview" alt="">
          <span v-else class="zk-tray__icon"><v-icon :icon="p.kind === 'audio' ? mdiMicrophone : fileIcon(p.name)" size="22" /></span>
          <span class="zk-tray__text">
            <span class="zk-tray__name">{{ p.name }}</span>
            <span class="zk-tray__sub">{{ p.status === 'error' ? p.error : p.status === 'uploading' ? `Envoi… ${Math.round(p.progress * 100)} %` : formatSize(p.size) }}</span>
          </span>
          <button v-if="p.status === 'error'" type="button" class="zk-tray__x" aria-label="Réessayer" @click="runUpload(p)"><v-icon :icon="mdiRefresh" size="16" /></button>
          <button type="button" class="zk-tray__x" :aria-label="`Retirer ${p.name}`" @click="removePending(p)"><v-icon :icon="mdiClose" size="16" /></button>
          <span v-if="p.status === 'uploading'" class="zk-tray__bar" :style="{ width: `${p.progress * 100}%` }" />
        </li>
      </ul>
    </div>

    <!-- Enregistrement vocal en cours -->
    <div v-if="voice.recording.value" class="zk-composer zk-composer--rec" role="status" aria-label="Enregistrement en cours">
      <v-btn :icon="mdiDeleteOutline" variant="text" color="error" aria-label="Annuler l'enregistrement" @click="voice.cancel()" />
      <div class="zk-rec">
        <span class="zk-rec__dot" :style="{ transform: `scale(${1 + voice.level.value * 0.8})` }" />
        <span class="zk-tabular">{{ formatDuration(voice.elapsed.value) }}</span>
        <span class="zk-rec__hint">Enregistrement… (5 min max)</span>
      </div>
      <v-btn :icon="mdiSend" color="primary" size="44" rounded="lg" aria-label="Envoyer le message vocal" @click="sendVoice" />
    </div>

    <form v-else class="zk-composer" @submit.prevent="send">
      <input id="zk-composer-file" ref="fileInput" type="file" multiple hidden aria-label="Joindre un fichier ou une image" @change="onPick">
      <v-btn :icon="mdiPaperclip" variant="text" size="40" class="zk-composer__tool" aria-label="Joindre un fichier ou une image" :disabled="disabled || !uploadBase" @click="fileInput?.click()" />
      <v-menu v-model="emojiOpen" location="top start" :close-on-content-click="false" offset="8">
        <template #activator="{ props: m }">
          <v-btn v-bind="m" :icon="mdiEmoticonOutline" variant="text" size="40" class="zk-composer__tool" aria-label="Insérer un emoji" />
        </template>
        <ChatEmojiPicker @pick="insertEmoji" />
      </v-menu>
      <div class="zk-composer__field">
        <textarea
          ref="area" v-model="text" rows="1" :maxlength="MAX + 500" :placeholder="placeholder ?? 'Écrire un message'"
          aria-label="Message" enterkeyhint="send" @input="autosize" @keydown="onKey" @paste="onPaste"
        />
        <span v-if="remaining < 500" class="zk-composer__count zk-tabular" :class="{ 'is-over': remaining < 0 }">{{ remaining }}</span>
      </div>
      <v-btn
        v-if="canSend || uploading || !voice.supported || !uploadBase" type="submit" :icon="mdiSend" color="primary" :disabled="!canSend || disabled"
        class="zk-composer__send" aria-label="Envoyer" size="44" rounded="lg"
      />
      <v-btn v-else :icon="mdiMicrophone" color="primary" variant="tonal" size="44" rounded="lg" class="zk-composer__send" aria-label="Enregistrer un message vocal" :disabled="disabled" @click="startVoice" />
    </form>
  </div>
</template>

<style scoped lang="scss">
.zk-composer-wrap { background: rgb(var(--v-theme-surface)); border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
.zk-tray {
  padding: 10px 16px 0;
  ul { list-style: none; margin: 0; padding: 0; display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
  li {
    position: relative; flex: none; display: flex; align-items: center; gap: 8px; max-width: 240px; padding: 6px 6px 6px 6px;
    border-radius: var(--zk-radius); background: rgba(var(--v-theme-on-surface), 0.06); overflow: hidden;
    &.is-error { background: rgba(var(--v-theme-error), 0.1); outline: 1px solid rgba(var(--v-theme-error), 0.4); }
    img { width: 40px; height: 40px; object-fit: cover; border-radius: 8px; }
  }
  &__icon { width: 40px; height: 40px; display: grid; place-items: center; border-radius: 8px; background: rgba(var(--v-theme-primary), 0.12); color: rgb(var(--v-theme-primary)); }
  &__text { display: flex; flex-direction: column; min-width: 0; }
  &__name { font-size: 0.8rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__sub { font-size: 0.7rem; opacity: 0.7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  &__x { flex: none; width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--zk-radius); &:hover { background: rgba(var(--v-theme-on-surface), 0.12); } }
  &__bar { position: absolute; left: 0; bottom: 0; height: 3px; background: rgb(var(--v-theme-primary)); transition: width 120ms linear; }
  &__notice { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; font-size: 0.78rem; color: rgb(var(--v-theme-error)); }
}
.zk-rec {
  flex: 1; display: flex; align-items: center; gap: 10px; padding: 0 8px;
  &__dot { width: 12px; height: 12px; border-radius: 50%; background: rgb(var(--v-theme-error)); transition: transform 80ms linear; }
  &__hint { font-size: 0.75rem; opacity: 0.6; @media (max-width: 599px) { display: none; } }
}
.zk-composer {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
  gap: 6px;
  &__tool { flex: none; color: rgba(var(--v-theme-on-surface), 0.65); }

  &__field {
    position: relative;
    flex: 1;
    display: flex;
    background: rgba(var(--v-theme-on-surface), 0.06);
    border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
    border-radius: var(--zk-radius);
    transition: border-color 140ms var(--zk-ease), background-color 140ms var(--zk-ease);
    &:focus-within {
      border-color: rgba(var(--v-theme-primary), 0.55);
      background: rgb(var(--v-theme-surface));
    }
  }

  textarea {
    flex: 1;
    resize: none;
    border: 0;
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.95rem;
    line-height: 1.45;
    padding: 11px 18px;
    max-height: 180px;
    &::placeholder { color: rgba(var(--v-theme-on-surface), 0.45); }
  }
  textarea:focus-visible { outline: none; }

  &__count {
    position: absolute;
    right: 14px;
    top: -20px;
    font-size: 0.7rem;
    color: rgba(var(--v-theme-on-surface), 0.5);
    &.is-over { color: rgb(var(--v-theme-error)); font-weight: 600; }
  }
  &__send { flex: none; }
}
</style>
