import type { NitroFetchOptions } from 'nitropack'

/** Message d'erreur lisible, en français, quelle que soit l'origine (validation, serveur, réseau). */
export function errorMessage(e: unknown): string {
  const err = e as { data?: { data?: { message?: string }, statusMessage?: string, message?: string }, statusMessage?: string, statusCode?: number }
  const code = err?.statusCode ?? 0
  if (code && code < 500) {
    if (err?.data?.data?.message) return err.data.data.message // détail de validation
    if (err?.data?.message) return err.data.message
    if (err?.data?.statusMessage) return err.data.statusMessage
  }
  if (err?.statusCode && err.statusCode >= 500) return 'Le serveur a rencontré un problème. Réessayez dans un instant.'
  if (import.meta.client && !navigator.onLine) return 'Vous êtes hors ligne.'
  return 'Connexion au serveur impossible. Vérifiez votre réseau.'
}

/** Code applicatif de l'erreur (ex. ALREADY_PENDING, DISPOSABLE_DOMAIN), quand le serveur en fournit un. */
export function codeOf(e: unknown): string | undefined {
  return (e as { data?: { data?: { code?: string } } })?.data?.data?.code
}

export function statusOf(e: unknown): number | undefined {
  return (e as { statusCode?: number })?.statusCode
}

/** Appel API : cookie de session envoyé automatiquement (même origine) ; 401 => retour à la connexion. */
export async function api<T>(url: string, opts: NitroFetchOptions<string> = {}): Promise<T> {
  try {
    return await $fetch<T>(url, { retry: 0, timeout: 20_000, ...opts } as any) as T
  } catch (e) {
    const code = (e as { data?: { data?: { code?: string } } })?.data?.data?.code
    if (statusOf(e) === 403 && code === 'EMAIL_UNVERIFIED') await navigateTo('/verification')
    if (statusOf(e) === 401 && !url.startsWith('/api/auth/login')) {
      useSession().clear()
      const route = useRoute()
      if (route.meta.public !== true) await navigateTo({ path: '/connexion', query: { suite: route.fullPath } })
    }
    throw e
  }
}
