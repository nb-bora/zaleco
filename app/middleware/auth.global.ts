// Garde de navigation : pages publiques (connexion, inscription) vs. application authentifiée.
export default defineNuxtRouteMiddleware(async (to) => {
  const session = useSession()
  if (!session.loaded.value) {
    try {
      await session.refresh()
    } catch {
      // Serveur injoignable : la page de connexion affichera l'erreur au moment d'essayer.
      session.loaded.value = false
      if (!to.meta.public) return navigateTo('/connexion')
      return
    }
  }
  const logged = Boolean(session.user.value)
  if (to.meta.public && logged) return navigateTo('/')
  if (!to.meta.public && !logged) return navigateTo({ path: '/connexion', query: to.fullPath !== '/' ? { suite: to.fullPath } : {} })
})
