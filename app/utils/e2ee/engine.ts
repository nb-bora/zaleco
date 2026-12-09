// Moteur de chiffrement de bout en bout (Olm, un appareil = un compte Olm).
// Aucune dépendance à Nuxt ni au navigateur : le serveur HTTP et le stockage sont injectés,
// ce qui permet de le tester sous Node (tests/e2ee.test.mjs) avec deux « appareils » face à face.
//
// Modèle : chaque message est chiffré séparément pour CHAQUE appareil des participants (y compris les autres
// appareils de l'expéditeur). Le serveur ne stocke que du chiffré ; il distribue les clés publiques (confiance au
// premier usage : l'empreinte affichée dans l'interface permet de le vérifier).

export interface DeviceInfo { userId: string, deviceId: string, identityKey: string, signingKey: string }
export interface ClaimedKey { deviceId: string, identityKey: string, signingKey: string, key: { id: string, key: string, signature: string } }
export interface Envelope { v: 1, sender: string, ct: Record<string, { t: 0 | 1, b: string }> }

export interface E2eeBackend {
  registerDevice(body: { identityKey: string, signingKey: string, selfSignature: string, oneTimeKeys: { id: string, key: string, signature: string }[] }): Promise<{ deviceId: string }>
  deviceStatus(deviceId: string): Promise<{ remaining: number } | null>
  uploadKeys(deviceId: string, keys: { id: string, key: string, signature: string }[]): Promise<{ remaining: number }>
  conversationDevices(convId: string): Promise<DeviceInfo[]>
  claimKey(deviceId: string): Promise<ClaimedKey>
}

export interface Persisted {
  deviceId: string
  userId: string
  account: string
  sessions: Record<string, { identityKey: string, pickle: string }>
}
export interface E2eeStore {
  load(): Promise<Persisted | null>
  save(state: Persisted): Promise<void>
  getPlain(key: string): Promise<string | undefined>
  putPlain(key: string, text: string): Promise<void>
}

export type E2eeErrorCode = 'NO_PEER_DEVICE' | 'NO_ONE_TIME_KEY' | 'BAD_KEY_SIGNATURE' | 'KEY_MISMATCH'
export class E2eeError extends Error {
  code: E2eeErrorCode
  constructor(code: E2eeErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

const PICKLE_KEY = 'zaleko-pickle' // la confidentialité au repos est assurée par le stockage (AES-GCM, clé non exportable)
const TARGET_ONE_TIME_KEYS = 50
const REFILL_BELOW = 20

// Signatures : préfixes de domaine, pour qu'une signature ne serve jamais dans un autre contexte.
export const deviceSignedText = (identityKey: string) => `zaleko-device:${identityKey}`
export const keySignedText = (key: string) => `zaleko-otk:${key}`

// Interface minimale d'Olm (le paquet fournit ses propres types, on évite de dépendre de leur forme exacte).
type OlmLib = any

export class E2eeEngine {
  private account: any
  private state!: Persisted
  private queue: Promise<unknown> = Promise.resolve()
  private known = new Map<string, DeviceInfo>()
  private olm: OlmLib
  private backend: E2eeBackend
  private store: E2eeStore
  private userId: string

  private constructor(olm: OlmLib, backend: E2eeBackend, store: E2eeStore, userId: string) {
    this.olm = olm
    this.backend = backend
    this.store = store
    this.userId = userId
  }

  static async create(olm: OlmLib, backend: E2eeBackend, store: E2eeStore, userId: string) {
    const e = new E2eeEngine(olm, backend, store, userId)
    await e.ensureDevice()
    return e
  }

  /** Les opérations Olm modifient l'état du ratchet : on les exécute une par une. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => {})
    return run
  }

  get deviceId() { return this.state.deviceId }

  /** Empreinte de la clé de signature de cet appareil, à comparer de vive voix avec l'interlocuteur. */
  get fingerprint() { return formatFingerprint(this.identity().ed25519) }

  private identity(): { curve25519: string, ed25519: string } { return JSON.parse(this.account.identity_keys()) }

  private async ensureDevice() {
    const saved = await this.store.load()
    if (saved && saved.userId === this.userId) {
      this.state = saved
      this.account = new this.olm.Account()
      this.account.unpickle(PICKLE_KEY, saved.account)
      const status = await this.backend.deviceStatus(saved.deviceId)
      if (status) {
        if (status.remaining < REFILL_BELOW) await this.topUp()
        return
      }
      // L'appareil a été révoqué côté serveur : on repart d'un compte neuf (l'ancien historique reste lisible via le cache).
      this.account.free()
    }
    const account = new this.olm.Account()
    account.create()
    account.generate_one_time_keys(TARGET_ONE_TIME_KEYS)
    this.account = account
    const id = this.identity()
    const reg = await this.backend.registerDevice({
      identityKey: id.curve25519,
      signingKey: id.ed25519,
      selfSignature: account.sign(deviceSignedText(id.curve25519)),
      oneTimeKeys: this.signedUnpublished(),
    })
    account.mark_keys_as_published()
    this.state = { deviceId: reg.deviceId, userId: this.userId, account: '', sessions: {} }
    await this.persist()
  }

  private signedUnpublished() {
    const raw = JSON.parse(this.account.one_time_keys()).curve25519 as Record<string, string>
    return Object.entries(raw).map(([id, key]) => ({ id, key, signature: this.account.sign(keySignedText(key)) }))
  }

  private async topUp() {
    this.account.generate_one_time_keys(TARGET_ONE_TIME_KEYS)
    await this.backend.uploadKeys(this.state.deviceId, this.signedUnpublished())
    this.account.mark_keys_as_published()
    await this.persist()
  }

  private async persist() {
    this.state.account = this.account.pickle(PICKLE_KEY)
    await this.store.save(this.state)
  }

  private async devicesOf(convId: string): Promise<DeviceInfo[]> {
    const list = await this.backend.conversationDevices(convId)
    for (const d of list) this.known.set(d.deviceId, d)
    return list
  }

  private verifyKey(signingKey: string, text: string, signature: string) {
    const u = new this.olm.Utility()
    try { u.ed25519_verify(signingKey, text, signature) } catch { throw new E2eeError('BAD_KEY_SIGNATURE', 'Clé de l\'interlocuteur invalide : la signature ne correspond pas.') } finally { u.free() }
  }

  private async outboundSession(d: DeviceInfo) {
    const s = new this.olm.Session()
    const stored = this.state.sessions[d.deviceId]
    if (stored) {
      if (stored.identityKey !== d.identityKey) { s.free(); throw new E2eeError('KEY_MISMATCH', 'La clé de l\'appareil a changé : envoi bloqué par précaution.') }
      s.unpickle(PICKLE_KEY, stored.pickle)
      return s
    }
    const claimed = await this.backend.claimKey(d.deviceId)
    if (claimed.identityKey !== d.identityKey || claimed.signingKey !== d.signingKey) { s.free(); throw new E2eeError('KEY_MISMATCH', 'Clés incohérentes pour cet appareil.') }
    try { this.verifyKey(d.signingKey, keySignedText(claimed.key.key), claimed.key.signature) } catch (e) { s.free(); throw e }
    s.create_outbound(this.account, d.identityKey, claimed.key.key)
    return s
  }

  /** Chiffre un message pour tous les appareils de la conversation, sauf celui-ci. */
  encrypt(convId: string, clientMsgId: string, text: string): Promise<Envelope> {
    return this.serial(async () => {
      const devices = (await this.devicesOf(convId)).filter(d => d.deviceId !== this.state.deviceId)
      if (!devices.some(d => d.userId !== this.userId)) throw new E2eeError('NO_PEER_DEVICE', 'Votre interlocuteur n\'a pas encore d\'appareil de chiffrement.')
      const plaintext = JSON.stringify({ v: 1, convId, body: text })
      const ct: Envelope['ct'] = {}
      for (const d of devices) {
        const s = await this.outboundSession(d)
        try {
          const enc = s.encrypt(plaintext)
          ct[d.deviceId] = { t: enc.type, b: enc.body }
          this.state.sessions[d.deviceId] = { identityKey: d.identityKey, pickle: s.pickle(PICKLE_KEY) }
        } finally { s.free() }
      }
      await this.persist()
      await this.store.putPlain(`${convId}:${clientMsgId}`, text) // nos propres messages restent lisibles ici
      return { v: 1, sender: this.state.deviceId, ct }
    })
  }

  /** Déchiffre un message reçu ; null si illisible sur cet appareil (envoyé avant son activation, session perdue…). */
  decrypt(convId: string, msg: { clientMsgId: string, envelope: Envelope }): Promise<string | null> {
    return this.serial(async () => {
      const key = `${convId}:${msg.clientMsgId}`
      const cached = await this.store.getPlain(key)
      if (cached !== undefined) return cached
      const entry = msg.envelope.ct[this.state.deviceId]
      if (!entry) return null
      let sender = this.known.get(msg.envelope.sender)
      if (!sender) { await this.devicesOf(convId); sender = this.known.get(msg.envelope.sender) }
      if (!sender) return null

      let text: string | null = null
      let s: any = null
      try {
        s = this.openSession(sender, entry)
        if (!s) return null
        text = this.finish(s, entry, convId)
        if (text !== null) {
          this.state.sessions[sender.deviceId] = { identityKey: sender.identityKey, pickle: s.pickle(PICKLE_KEY) }
          await this.persist()
          await this.store.putPlain(key, text)
        }
      } catch {
        text = null
      } finally { s?.free() }
      return text
    })
  }

  /**
   * Session à utiliser pour un message reçu. Un message d'ouverture (type 0) est renvoyé par Olm tant que
   * l'interlocuteur n'a pas répondu : on réutilise alors la session déjà ouverte avec ce même message.
   */
  private openSession(sender: DeviceInfo, entry: { t: 0 | 1, b: string }): any | null {
    const stored = this.state.sessions[sender.deviceId]
    const sameDevice = !!stored && stored.identityKey === sender.identityKey
    if (entry.t === 1) {
      if (!sameDevice) return null
      const s = new this.olm.Session()
      s.unpickle(PICKLE_KEY, stored!.pickle)
      return s
    }
    if (sameDevice) {
      const s = new this.olm.Session()
      s.unpickle(PICKLE_KEY, stored!.pickle)
      if (s.matches_inbound(entry.b)) return s
      s.free()
    }
    const s = new this.olm.Session()
    s.create_inbound_from(this.account, sender.identityKey, entry.b)
    this.account.remove_one_time_keys(s)
    return s
  }

  private finish(s: any, entry: { t: 0 | 1, b: string }, convId: string): string | null {
    const plain = JSON.parse(s.decrypt(entry.t, entry.b)) as { v: number, convId: string, body: string }
    // Le message est lié à sa conversation : un chiffré recopié ailleurs par le serveur est refusé.
    return plain.v === 1 && plain.convId === convId && typeof plain.body === 'string' ? plain.body : null
  }

  /** Empreinte d'un appareil connu (pour l'afficher à côté de celle de l'interlocuteur). */
  async peerFingerprints(convId: string): Promise<{ userId: string, deviceId: string, fingerprint: string }[]> {
    return (await this.devicesOf(convId)).filter(d => d.userId !== this.userId).map(d => ({ userId: d.userId, deviceId: d.deviceId, fingerprint: formatFingerprint(d.signingKey) }))
  }
}

export function formatFingerprint(key: string) {
  return key.replace(/[^A-Za-z0-9]/g, '').match(/.{1,4}/g)?.join(' ') ?? key
}
