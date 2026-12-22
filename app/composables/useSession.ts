export interface Me { id: string, email: string, displayName: string, emailVerified: boolean, timezone: string, sharePresence?: boolean, shareReceipts?: boolean, avatarUrl?: string | null }
export interface Org { id: string, name: string, kind: 'personal' | 'team', role: 'owner' | 'admin' | 'member', memberCount: number }

const ORG_KEY = 'zk-org'

export function useSession() {
  const user = useState<Me | null>('zk-user', () => null)
  const orgs = useState<Org[]>('zk-orgs', () => [])
  const orgId = useState<string | null>('zk-org-id', () => null)
  const loaded = useState('zk-session-loaded', () => false)

  const currentOrg = computed(() => orgs.value.find(o => o.id === orgId.value) ?? orgs.value[0] ?? null)
  const canManage = computed(() => currentOrg.value?.role === 'owner' || currentOrg.value?.role === 'admin')

  async function refresh() {
    try {
      const me = await $fetch<{ user: Me, orgs: Org[] }>('/api/auth/me', { retry: 0 })
      user.value = me.user
      orgs.value = me.orgs
      const saved = import.meta.client ? localStorage.getItem(ORG_KEY) : null
      if (!orgs.value.some(o => o.id === orgId.value))
        orgId.value = orgs.value.find(o => o.id === saved)?.id ?? orgs.value[0]?.id ?? null
    } catch (e) {
      if (statusOf(e) === 401) clear()
      else throw e
    } finally {
      loaded.value = true
    }
  }

  function selectOrg(id: string) {
    orgId.value = id
    if (import.meta.client) localStorage.setItem(ORG_KEY, id)
  }

  function clear() {
    user.value = null
    orgs.value = []
  }

  async function logout() {
    await $fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    clear()
    await navigateTo('/connexion')
  }

  return { user, orgs, orgId, loaded, currentOrg, canManage, refresh, selectOrg, clear, logout }
}
