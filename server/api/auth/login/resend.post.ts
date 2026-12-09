// Renvoie le code de connexion de l'épreuve en cours (après expiration du précédent, 3 envois au plus).
export default defineEventHandler(async (event) => {
  return { ok: true, ...(await resendLoginCode(event, clientIp(event))) }
})
