<script setup lang="ts">
// Sondages (choix unique) et questions-réponses pendant la réunion. Les données viennent du flux « en direct » (4 s).
import { mdiThumbUpOutline, mdiThumbUp, mdiCheckCircleOutline, mdiEyeOffOutline, mdiSend, mdiPoll } from '@mdi/js'
import type { PollState, QuestionState } from '~/composables/useCallLive'

const props = defineProps<{ orgId: string, callId: string, host: boolean, poll: PollState | null, questions: QuestionState[] }>()
const emit = defineEmits<{ refresh: [] }>()

const error = ref<string | null>(null)
const busy = ref(false)
async function run(fn: () => Promise<unknown>) {
  error.value = null
  busy.value = true
  try { await fn(); emit('refresh') } catch (e) { error.value = errorMessage(e) } finally { busy.value = false }
}
const base = computed(() => `/api/orgs/${props.orgId}/calls/${props.callId}`)

// ---------------------------------------------------------------- sondage (organisateur)
const pollQuestion = ref('')
const pollOptions = ref(['', ''])
const canLaunch = computed(() => pollQuestion.value.trim() && pollOptions.value.filter(o => o.trim()).length >= 2)
function addOption() { if (pollOptions.value.length < 6) pollOptions.value.push('') }
function launch() {
  const options = pollOptions.value.map(o => o.trim()).filter(Boolean)
  return run(async () => {
    await api(`${base.value}/polls`, { method: 'POST', body: { question: pollQuestion.value.trim(), options } })
    pollQuestion.value = ''
    pollOptions.value = ['', '']
  })
}
const vote = (pos: number) => run(() => api(`${base.value}/polls/${props.poll!.id}/vote`, { method: 'POST', body: { position: pos } }))
const closePoll = () => run(() => api(`${base.value}/polls/${props.poll!.id}/close`, { method: 'POST' }))
const pct = (votes: number, total: number) => (total ? Math.round((votes / total) * 100) : 0)

// ---------------------------------------------------------------- questions
const draft = ref('')
function ask() {
  const text = draft.value.trim()
  if (!text) return
  void run(async () => { await api(`${base.value}/questions`, { method: 'POST', body: { body: text } }); draft.value = '' })
}
const toggleVote = (q: QuestionState) => run(() => api(`${base.value}/questions/${q.id}/vote`, { method: 'POST', body: { on: !q.voted } }))
const toggleAnswered = (q: QuestionState) => run(() => api(`${base.value}/questions/${q.id}/answer`, { method: 'POST', body: { answered: !q.answered } }))
const hide = (q: QuestionState) => run(() => api(`${base.value}/questions/${q.id}/hide`, { method: 'POST' }))
const canHide = (q: QuestionState) => props.host || q.mine
</script>

<template>
  <div class="zk-act">
    <v-alert v-if="error" type="error" variant="tonal" density="compact" role="alert" closable @click:close="error = null">{{ error }}</v-alert>

    <!-- Sondage -->
    <section class="zk-act__block" aria-labelledby="poll-title">
      <h3 id="poll-title" class="zk-act__title"><v-icon :icon="mdiPoll" size="18" /> Sondage</h3>

      <template v-if="poll">
        <p class="zk-act__q">{{ poll.question }}</p>
        <p class="zk-act__meta">{{ poll.status === 'open' ? 'En cours' : 'Clôturé' }} · {{ poll.total }} vote{{ poll.total > 1 ? 's' : '' }}</p>
        <ul class="zk-act__options" role="list">
          <li v-for="o in poll.options" :key="o.position">
            <button
              type="button"
              class="zk-opt"
              :class="{ 'is-mine': poll.myVote === o.position }"
              :disabled="poll.status !== 'open' || busy"
              :aria-pressed="poll.myVote === o.position"
              @click="vote(o.position)"
            >
              <span class="zk-opt__bar" :style="{ width: `${pct(o.votes, poll.total)}%` }" aria-hidden="true" />
              <span class="zk-opt__label">{{ o.label }}</span>
              <span class="zk-opt__n zk-tabular">{{ pct(o.votes, poll.total) }}% · {{ o.votes }}</span>
            </button>
          </li>
        </ul>
        <v-btn v-if="host && poll.status === 'open'" size="small" variant="tonal" :loading="busy" class="mt-2" @click="closePoll">Clôturer le sondage</v-btn>
      </template>

      <form v-if="host && (!poll || poll.status === 'closed')" class="zk-act__form" @submit.prevent="launch">
        <v-text-field v-model="pollQuestion" label="Question" maxlength="200" density="compact" variant="outlined" hide-details class="mb-2" />
        <v-text-field v-for="(_, i) in pollOptions" :key="i" v-model="pollOptions[i]" :label="`Choix ${i + 1}`" maxlength="120" density="compact" variant="outlined" hide-details class="mb-2" />
        <div class="d-flex ga-2">
          <v-btn size="small" variant="text" :disabled="pollOptions.length >= 6" @click="addOption">Ajouter un choix</v-btn>
          <v-btn size="small" color="primary" type="submit" :disabled="!canLaunch || busy" :loading="busy">Lancer le sondage</v-btn>
        </div>
      </form>
      <p v-else-if="!poll" class="zk-act__empty">Aucun sondage pour l'instant.</p>
    </section>

    <!-- Questions -->
    <section class="zk-act__block" aria-labelledby="qa-title">
      <h3 id="qa-title" class="zk-act__title"><v-icon :icon="mdiCheckCircleOutline" size="18" /> Questions</h3>
      <form class="d-flex ga-2 mb-3" @submit.prevent="ask">
        <v-text-field v-model="draft" placeholder="Poser une question" maxlength="500" density="compact" variant="outlined" hide-details aria-label="Poser une question" />
        <v-btn icon variant="tonal" type="submit" :disabled="!draft.trim() || busy" aria-label="Envoyer la question"><v-icon :icon="mdiSend" /></v-btn>
      </form>
      <p v-if="!questions.length" class="zk-act__empty">Aucune question. Les participants peuvent en poser et voter pour les plus utiles.</p>
      <ul v-else class="zk-act__qs" role="list">
        <li v-for="q in questions" :key="q.id" :class="{ 'is-answered': q.answered }">
          <button type="button" class="zk-vote" :aria-pressed="q.voted" :aria-label="`${q.votes} vote${q.votes > 1 ? 's' : ''}, ${q.voted ? 'retirer mon vote' : 'voter'}`" :disabled="busy" @click="toggleVote(q)">
            <v-icon :icon="q.voted ? mdiThumbUp : mdiThumbUpOutline" size="18" />
            <span class="zk-tabular">{{ q.votes }}</span>
          </button>
          <div class="flex-1-1 min-w-0">
            <p class="zk-act__body">{{ q.body }}</p>
            <p class="zk-act__meta">{{ q.mine ? 'Vous' : q.authorName }}<template v-if="q.answered"> · Répondu</template></p>
            <div v-if="host || canHide(q)" class="d-flex ga-1 mt-1">
              <v-btn v-if="host" size="x-small" variant="text" :disabled="busy" @click="toggleAnswered(q)">{{ q.answered ? 'Remettre en attente' : 'Marquer répondu' }}</v-btn>
              <v-btn v-if="canHide(q)" size="x-small" variant="text" :prepend-icon="mdiEyeOffOutline" :disabled="busy" @click="hide(q)">Masquer</v-btn>
            </div>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped lang="scss">
.zk-act { display: grid; gap: 20px; padding: 4px 16px 16px; }
.zk-act__title { display: flex; align-items: center; gap: 6px; font-size: 0.95rem; font-weight: 600; margin: 0 0 8px; }
.zk-act__q { font-weight: 600; margin: 0 0 2px; }
.zk-act__meta { font-size: 0.8rem; opacity: 0.65; margin: 0; }
.zk-act__body { margin: 0; overflow-wrap: anywhere; }
.zk-act__empty { font-size: 0.85rem; opacity: 0.65; margin: 0; }
.zk-act__options { list-style: none; padding: 0; margin: 8px 0 0; display: grid; gap: 6px; }
.zk-opt {
  position: relative; overflow: hidden; width: 100%; display: flex; justify-content: space-between; gap: 8px;
  padding: 10px 12px; border-radius: var(--zk-radius); border: 1px solid rgba(var(--v-theme-on-surface), 0.2); background: transparent; color: inherit; text-align: left; cursor: pointer;
  &:disabled { cursor: default; }
  &.is-mine { border-color: rgb(var(--v-theme-primary)); }
  &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 2px; }
}
.zk-opt__bar { position: absolute; inset: 0 auto 0 0; background: rgba(var(--v-theme-primary), 0.18); transition: width .3s; pointer-events: none; }
.zk-opt__label, .zk-opt__n { position: relative; }
.zk-opt__n { font-size: 0.8rem; white-space: nowrap; }
.zk-act__form { margin-top: 8px; }
.zk-act__qs { list-style: none; padding: 0; margin: 0; display: grid; gap: 10px; li { display: flex; gap: 10px; align-items: flex-start; &.is-answered { opacity: .6; } } }
.zk-vote {
  display: inline-flex; flex-direction: column; align-items: center; gap: 2px; min-width: 44px; padding: 6px 4px; border-radius: var(--zk-radius);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.2); background: transparent; color: inherit; cursor: pointer;
  &[aria-pressed='true'] { border-color: rgb(var(--v-theme-primary)); color: rgb(var(--v-theme-primary)); }
  &:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 2px; }
  font-size: 0.8rem;
}
</style>
