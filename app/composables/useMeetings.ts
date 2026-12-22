// Lancer ou rejoindre une réunion depuis n'importe quelle page.
export interface MeetingSummary { id: string, code: string, title: string | null, conversationId: string | null, creatorName: string, conversationTitle: string | null, createdAt: string }

export function useMeetings() {
  const session = useSession()
  const starting = ref(false)
  const error = ref<string | null>(null)

  /** Crée (ou retrouve, si la discussion a déjà un appel en cours) puis ouvre la salle d'attente. */
  async function start(opts: { conversationId?: string, title?: string, audioOnly?: boolean } = {}) {
    const orgId = session.currentOrg.value?.id
    if (!orgId || starting.value) return
    starting.value = true
    error.value = null
    try {
      const { audioOnly, ...body } = opts
      const c = await api<{ code: string }>(`/api/orgs/${orgId}/calls`, { method: 'POST', body })
      // Appel vocal : la salle d'attente n'ouvre pas la caméra (on peut l'allumer ensuite).
      await navigateTo({ path: `/appel/${orgId}/${c.code}`, query: audioOnly ? { audio: '1' } : {} })
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      starting.value = false
    }
  }

  /** Accepte un code (« abc-defg-hij »), ou un lien complet copié depuis une invitation. */
  async function joinWith(input: string) {
    const raw = input.trim().toLowerCase()
    const link = /\/appel\/([0-9a-f-]{36})\/([a-z]{3}-[a-z]{4}-[a-z]{3})/.exec(raw)
    const code = link?.[2] ?? /^[a-z]{3}-?[a-z]{4}-?[a-z]{3}$/.exec(raw)?.[0]
    if (!code) { error.value = 'Saisissez un code du type abc-defg-hij, ou collez le lien de la réunion.'; return }
    const orgId = link?.[1] ?? session.currentOrg.value?.id
    if (!orgId) return
    error.value = null
    const norm = code.includes('-') ? code : `${code.slice(0, 3)}-${code.slice(3, 7)}-${code.slice(7)}`
    await navigateTo(`/appel/${orgId}/${norm}`)
  }

  async function active() {
    const orgId = session.currentOrg.value?.id
    if (!orgId) return [] as MeetingSummary[]
    try { return await api<MeetingSummary[]>(`/api/orgs/${orgId}/calls`) } catch { return [] }
  }

  return { start, joinWith, active, starting, error }
}
