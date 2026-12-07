import { createHash } from 'node:crypto'

/**
 * Mot de passe présent dans des fuites publiques ? (Have I Been Pwned, API « range », gratuite, sans clé).
 * k-anonymat : seuls les 5 premiers caractères de l'empreinte SHA-1 quittent le serveur ;
 * le mot de passe et son empreinte complète ne sont jamais transmis. Remplissage (Add-Padding)
 * pour masquer la taille de la réponse. En cas d'indisponibilité : on n'empêche pas l'inscription (fail-open).
 * Désactivable avec NUXT_PWNED_CHECK=false.
 */
export async function pwnedCount(password: string): Promise<number | null> {
  if (String(useRuntimeConfig().pwnedCheck) === 'false') return null
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase()
  const prefix = sha1.slice(0, 5)
  const suffix = sha1.slice(5)
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'zaleko-password-check' },
      signal: AbortSignal.timeout(2000),
    })
    if (!res.ok) return null
    for (const line of (await res.text()).split('\n')) {
      const [hash, count] = line.trim().split(':')
      if (hash === suffix) return Number(count) || 0
    }
    return 0
  } catch {
    return null
  }
}
