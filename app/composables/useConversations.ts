export interface Member { id: string, displayName: string, online?: boolean, lastSeenAt?: string | null }
export interface ConversationSummary {
  id: string
  kind: 'direct' | 'group'
  title: string | null
  e2ee?: boolean
  lastSeq: number
  lastReadSeq: number
  updatedAt: string
  members: Member[]
  /** Dernier message remis à tous les autres / lu par tous les autres (lecture : null si masquée). */
  peersDelivered?: number
  peersRead?: number | null
  last: { body: string, senderId: string, at: string, seq?: number, encrypted?: boolean, deleted?: boolean, attachment?: 'image' | 'audio' | 'file' | null } | null
}

/** Liste des conversations de l'organisation courante (état partagé entre les pages). */
export function useConversations() {
  const session = useSession()
  const list = useState<ConversationSummary[]>('zk-convs', () => [])
  const forOrg = useState<string | null>('zk-convs-org', () => null)
  const status = useState<'idle' | 'loading' | 'ready' | 'error'>('zk-convs-status', () => 'idle')
  const error = useState<string | null>('zk-convs-error', () => null)

  async function refresh() {
    const orgId = session.currentOrg.value?.id
    if (!orgId) return
    if (forOrg.value !== orgId) {
      list.value = []
      status.value = 'loading'
    }
    try {
      const data = await api<ConversationSummary[]>(`/api/orgs/${orgId}/conversations`)
      if (session.currentOrg.value?.id !== orgId) return // l'utilisateur a changé d'organisation entre-temps
      list.value = data
      forOrg.value = orgId
      status.value = 'ready'
      error.value = null
    } catch (e) {
      error.value = errorMessage(e)
      if (status.value !== 'ready') status.value = 'error'
    }
  }

  function titleOf(c: ConversationSummary) {
    if (c.kind === 'group') return c.title ?? 'Groupe'
    const other = c.members.find(m => m.id !== session.user.value?.id)
    return other?.displayName ?? 'Conversation'
  }

  function peerOf(c: ConversationSummary) {
    return c.kind === 'direct' ? c.members.find(m => m.id !== session.user.value?.id) ?? null : null
  }

  function unread(c: ConversationSummary) {
    return Math.max(0, c.lastSeq - c.lastReadSeq)
  }

  const totalUnread = computed(() => list.value.reduce((n, c) => n + unread(c), 0))

  function markReadLocally(id: string, seq: number) {
    const c = list.value.find(x => x.id === id)
    if (!c || seq <= c.lastReadSeq) return
    c.lastReadSeq = seq
    if (seq > c.lastSeq) c.lastSeq = seq
  }

  return { list, status, error, refresh, titleOf, peerOf, unread, totalUnread, markReadLocally }
}
