import type { E2eeBackend, E2eeEngine, Envelope } from '~/utils/e2ee/engine'

/**
 * Chiffrement de bout en bout (navigateur uniquement). Le moteur est créé une fois par utilisateur et par onglet :
 * il charge Olm (WebAssembly), ouvre le stockage local chiffré et enregistre l'appareil auprès du serveur au besoin.
 */
let current: { userId: string, promise: Promise<E2eeEngine> } | null = null

export function useE2ee() {
  const session = useSession()
  const state = useState<'idle' | 'starting' | 'ready' | 'error'>('zk-e2ee-state', () => 'idle')
  const fingerprint = useState<string | null>('zk-e2ee-fp', () => null)

  function backend(): E2eeBackend {
    return {
      registerDevice: body => api('/api/e2ee/devices', { method: 'POST', body }),
      deviceStatus: id => api<{ remaining: number }>(`/api/e2ee/devices/${id}`).catch(e => (statusOf(e) === 404 ? null : Promise.reject(e))),
      uploadKeys: (id, oneTimeKeys) => api(`/api/e2ee/devices/${id}/keys`, { method: 'POST', body: { oneTimeKeys } }),
      conversationDevices: convId => api(`/api/orgs/${session.currentOrg.value?.id}/conversations/${convId}/devices`),
      claimKey: deviceId => api('/api/e2ee/keys/claim', { method: 'POST', body: { deviceId } }),
    }
  }

  /** Moteur prêt à l'emploi (lève une erreur si le navigateur ne le permet pas). */
  function engine(): Promise<E2eeEngine> {
    const userId = session.user.value?.id
    if (!import.meta.client || !userId) return Promise.reject(new Error('E2EE indisponible'))
    if (current?.userId === userId) return current.promise
    state.value = 'starting'
    const promise = (async () => {
      if (!window.indexedDB || !crypto?.subtle) throw new Error('Ce navigateur ne permet pas le chiffrement de bout en bout.')
      const [{ default: Olm }, wasm, { E2eeEngine }, { openBrowserStore }] = await Promise.all([
        import('@matrix-org/olm'),
        import('@matrix-org/olm/olm.wasm?url'),
        import('~/utils/e2ee/engine'),
        import('~/utils/e2ee/store'),
      ])
      // olm.js lit cette variable globale (comme dans les clients Matrix) ; absente, init() échoue dans un bundle Vite.
      ;(globalThis as { OLM_OPTIONS?: object }).OLM_OPTIONS ??= {}
      await Olm.init({ locateFile: () => wasm.default })
      const e = await E2eeEngine.create(Olm, backend(), await openBrowserStore(userId), userId)
      fingerprint.value = e.fingerprint
      state.value = 'ready'
      return e
    })()
    current = { userId, promise }
    promise.catch(() => {
      state.value = 'error'
      if (current?.promise === promise) current = null
    })
    return promise
  }

  /** Au démarrage de l'application : prépare l'appareil sans jamais gêner l'utilisateur. */
  function warmUp() {
    engine().catch(() => {})
  }

  async function encrypt(convId: string, clientMsgId: string, text: string): Promise<Envelope> {
    return (await engine()).encrypt(convId, clientMsgId, text)
  }

  async function decrypt(convId: string, m: { clientMsgId: string, ciphertext: Envelope }): Promise<string | null> {
    try {
      return await (await engine()).decrypt(convId, { clientMsgId: m.clientMsgId, envelope: m.ciphertext })
    } catch {
      return null
    }
  }

  async function peerFingerprints(convId: string) {
    return (await engine()).peerFingerprints(convId)
  }

  return { state, fingerprint, engine, warmUp, encrypt, decrypt, peerFingerprints }
}
