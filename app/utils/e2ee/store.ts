// Stockage local des clés de chiffrement : IndexedDB, une base par utilisateur.
// Tout ce qui est écrit (compte Olm, sessions, messages déchiffrés) est chiffré en AES-GCM avec une clé
// « non exportable » : un script de la page peut l'utiliser mais ne peut pas la lire ni l'emporter.
// Limite assumée : cela ne protège pas contre quelqu'un qui contrôle déjà la page (XSS) ou l'ordinateur ouvert.
import type { E2eeStore, Persisted } from './engine'

const KV = 'kv'
const PLAIN = 'plain'

function open(userId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(`zaleko-e2ee-${userId}`, 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(KV)
      req.result.createObjectStore(PLAIN)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function tx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction(store, mode).objectStore(store))
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)))
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

export async function openBrowserStore(userId: string): Promise<E2eeStore> {
  const db = await open(userId)
  let key = await tx<CryptoKey | undefined>(db, KV, 'readonly', s => s.get('wrap'))
  if (!key) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await tx(db, KV, 'readwrite', s => s.put(key, 'wrap'))
  }
  const k = key
  const seal = async (text: string) => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(text))
    return `${b64(iv)}.${b64(ct)}`
  }
  const unseal = async (blob: string) => {
    const [iv, ct] = blob.split('.')
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv!) }, k, unb64(ct!)))
  }
  return {
    async load() {
      const blob = await tx<string | undefined>(db, KV, 'readonly', s => s.get('state'))
      if (!blob) return null
      try { return JSON.parse(await unseal(blob)) as Persisted } catch { return null }
    },
    async save(state) {
      const blob = await seal(JSON.stringify(state)) // chiffrer AVANT d'ouvrir la transaction (elle se fermerait pendant l'attente)
      await tx(db, KV, 'readwrite', s => s.put(blob, 'state'))
    },
    async getPlain(key2) {
      const blob = await tx<string | undefined>(db, PLAIN, 'readonly', s => s.get(key2))
      if (!blob) return undefined
      try { return await unseal(blob) } catch { return undefined }
    },
    async putPlain(key2, text) {
      const blob = await seal(text)
      await tx(db, PLAIN, 'readwrite', s => s.put(blob, key2))
    },
  }
}
