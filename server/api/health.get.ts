// Sonde de santé : utilisée par le test de fumée après déploiement (CI/CD) et par la supervision.
// Ne révèle rien : 200 {ok:true} si l'application joint la base avec le rôle applicatif, 503 sinon.
export default defineEventHandler(async (event) => {
  try {
    await useDb()`SELECT 1`
    return { ok: true }
  }
  catch {
    setResponseStatus(event, 503)
    return { ok: false }
  }
})
