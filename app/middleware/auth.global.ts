// Garde de navigation selon l'état du compte :
//  - pages publiques (connexion, inscription) : réservées aux visiteurs non connectés ;
//  - pages libres (mot de passe oublié, réinitialisation) : accessibles à tous ;
//  - /verification : compte connecté dont l'adresse n'est pas encore confirmée ;
//  - le reste de l'application : compte connecté ET adresse confirmée.
export default defineNuxtRouteMiddleware(async (to) => {
  const session = useSession()
  if (!session.loaded.value) {
    try {
      await session.refresh()
    } catch {
      session.loaded.value = false
      if (!to.meta.public && !to.meta.open) return navigateTo('/connexion')
      return
    }
  }
  if (to.meta.open) return
  const user = session.user.value
  const suite = to.fullPath !== '/' && !to.meta.public && !to.meta.verification ? { suite: to.fullPath } : {}

  if (!user) return to.meta.public ? undefined : navigateTo({ path: '/connexion', query: suite })
  if (!user.emailVerified) return to.meta.verification ? undefined : navigateTo({ path: '/verification', query: suite })
  if (to.meta.public || to.meta.verification) return navigateTo('/')
})
