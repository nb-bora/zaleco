// Logique d'interface commune à la connexion et à l'inscription.

// ---------------------------------------------------------------- comptes mémorisés sur cet appareil
// Comme le sélecteur de comptes des grands services : uniquement quand « Rester connecté » est coché,
// uniquement nom + e-mail (jamais de secret), effaçable par l'utilisateur.
export interface RememberedAccount { email: string, name: string, at: number }
const ACCOUNTS_KEY = 'zk-accounts'
const MAX_ACCOUNTS = 5

export function useRememberedAccounts() {
  const accounts = useState<RememberedAccount[]>('zk-remembered', () => {
    if (!import.meta.client) return []
    try {
      const raw = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? '[]')
      return Array.isArray(raw) ? raw.filter(a => typeof a?.email === 'string' && typeof a?.name === 'string').slice(0, MAX_ACCOUNTS) : []
    } catch {
      return []
    }
  })
  function persist() {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts.value))
  }
  function remember(email: string, name: string) {
    accounts.value = [{ email, name, at: Date.now() }, ...accounts.value.filter(a => a.email !== email)].slice(0, MAX_ACCOUNTS)
    persist()
  }
  function forget(email: string) {
    accounts.value = accounts.value.filter(a => a.email !== email)
    persist()
  }
  return { accounts, remember, forget }
}

// ---------------------------------------------------------------- e-mail
export const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/

const DOMAINS = [
  'gmail.com', 'yahoo.fr', 'yahoo.com', 'hotmail.com', 'hotmail.fr', 'outlook.com', 'outlook.fr',
  'live.fr', 'live.com', 'icloud.com', 'orange.fr', 'protonmail.com', 'proton.me', 'aol.com', 'gmx.fr',
]

function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1)
    }
  }
  return d[a.length]![b.length]!
}

/** « awa@gmial.com » → « awa@gmail.com » (fautes de frappe courantes sur les grands fournisseurs). */
export function suggestEmail(email: string): string | null {
  const v = normalizeEmail(email)
  const at = v.lastIndexOf('@')
  if (at < 1) return null
  const domain = v.slice(at + 1)
  if (!domain || DOMAINS.includes(domain)) return null
  let best: string | null = null
  let bestD = 3
  for (const d of DOMAINS) {
    const dist = distance(domain, d)
    if (dist > 0 && dist < bestD) { best = d; bestD = dist }
  }
  return best ? `${v.slice(0, at)}@${best}` : null
}

// ---------------------------------------------------------------- clavier
/** Verrouillage majuscule actif pendant la saisie (à brancher sur keydown/keyup du champ). */
export function useCapsLock() {
  const on = ref(false)
  const track = (e: KeyboardEvent) => { on.value = e.getModifierState?.('CapsLock') ?? false }
  return { capsLock: on, trackCapsLock: track }
}

// ---------------------------------------------------------------- limitation (HTTP 429)
export function retryAfterOf(e: unknown): number | null {
  const v = (e as { data?: { data?: { retryAfter?: number } } })?.data?.data?.retryAfter
  return typeof v === 'number' && v > 0 ? v : null
}

export function useCountdown() {
  const remaining = ref(0)
  let timer: ReturnType<typeof setInterval> | undefined
  function start(seconds: number) {
    clearInterval(timer)
    const end = Date.now() + seconds * 1000
    remaining.value = seconds
    timer = setInterval(() => {
      remaining.value = Math.max(0, Math.ceil((end - Date.now()) / 1000))
      if (!remaining.value) clearInterval(timer)
    }, 500)
  }
  onBeforeUnmount(() => clearInterval(timer))
  const label = computed(() => {
    const s = remaining.value
    return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`
  })
  return { remaining, label, start }
}

export function fieldOf(e: unknown): string | null {
  return (e as { data?: { data?: { field?: string } } })?.data?.data?.field ?? null
}

/** Destination après connexion : chemin interne uniquement (pas de redirection ouverte). */
export function safeNext(v: unknown) {
  return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v : '/'
}
