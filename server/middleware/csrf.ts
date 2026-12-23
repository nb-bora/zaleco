// Protection CSRF : toute requête modifiante vers /api doit venir de la même origine.
// Complète le cookie SameSite=Lax. Les navigateurs envoient toujours Origin sur POST/PATCH/DELETE.
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])

export default defineEventHandler((event) => {
  if (SAFE.has(event.method) || !event.path.startsWith('/api/')) return
  // Appel de serveur à serveur (éditeur de documents) : pas d'Origin ni de cookie. Cette route s'authentifie par jeton signé et ignore les sessions.
  if (event.path.split('?')[0] === '/api/office/callback') return
  const origin = getHeader(event, 'origin')
  if (!origin) throw createError({ statusCode: 403, message: 'Origine manquante' })
  let host: string
  try {
    host = new URL(origin).host
  } catch {
    throw createError({ statusCode: 403, message: 'Origine invalide' })
  }
  const allowed = useRuntimeConfig().public.origin as string
  const ok = allowed ? origin === allowed : host === getRequestHost(event, { xForwardedHost: true })
  if (!ok) throw createError({ statusCode: 403, message: 'Origine non autorisée' })
})
