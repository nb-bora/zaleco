// État « en direct » d'une réunion : enregistrement en cours et salles de groupe, interrogé toutes les 4 s
// (même principe que les messages : pas de WebSocket sur l'hébergement serverless).
export interface LiveBreakoutRoom { id: string, name: string, position: number, count: number, members?: { id: string, name: string }[] }
export interface LiveBreakouts {
  status: 'none' | 'draft' | 'open' | 'closing'
  selfSelect: boolean
  message: { text: string, at: string } | null
  closingAt: string | null
  mine: string | null
  rooms: LiveBreakoutRoom[]
}
export interface WaitingPerson { id: string, name: string, requestedAt: string }
export interface CallSettings { locked: boolean, waitingRoom: boolean, allowScreen: boolean, allowChat: boolean, coHosts: string[] }
export interface PollOption { position: number, label: string, votes: number }
export interface PollState { id: string, question: string, status: 'open' | 'closed', total: number, myVote: number | null, options: PollOption[] }
export interface QuestionState { id: string, body: string, authorId: string, authorName: string, votes: number, voted: boolean, answered: boolean, mine: boolean, createdAt: string }
export interface LiveState {
  host: boolean
  recording: { id: string, startedAt: string } | null
  breakouts: LiveBreakouts
  settings: CallSettings
  /** Demandes d'entrée en attente (organisateur uniquement). */
  waiting: WaitingPerson[]
  /** Sondage le plus récent (ouvert ou clôturé). */
  poll: PollState | null
  /** Questions visibles, non répondues d'abord, par nombre de votes. */
  questions: QuestionState[]
}

export function useCallLive(orgId: string, callId: () => string | undefined) {
  const live = ref<LiveState | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = true
  let inflight = false

  async function refresh() {
    const id = callId()
    if (!id || inflight) return
    inflight = true
    try { live.value = await api<LiveState>(`/api/orgs/${orgId}/calls/${id}/live`) } catch { /* coupure réseau : on garde le dernier état */ } finally { inflight = false }
  }

  function loop() {
    if (stopped) return
    timer = setTimeout(async () => { await refresh(); loop() }, document.visibilityState === 'visible' ? 4000 : 12000)
  }

  function start() { if (!stopped) return; stopped = false; void refresh(); loop() }
  function stop() { stopped = true; clearTimeout(timer) }
  onBeforeUnmount(stop)

  return { live, refresh, start, stop }
}
