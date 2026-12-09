import { z } from 'zod'

const Body = z.object({ code: z.string().transform(s => s.replace(/\D/g, '')).pipe(z.string().length(6, 'Le code comporte 6 chiffres.')) })

/**
 * Seconde étape de la connexion : valide le code reçu par e-mail et OUVRE la session.
 * L'épreuve est liée au navigateur par un cookie httpOnly ; 5 essais par code, usage unique, 2 minutes.
 */
export default defineEventHandler(async (event) => {
  const { code } = await parseBody(event, Body)
  const ip = clientIp(event)
  const r = await checkLoginCode(event, code)
  if (!r.ok) {
    const message = r.reason === 'wrong'
      ? `Code incorrect. Il vous reste ${r.left} essai${(r.left ?? 0) > 1 ? 's' : ''}.`
      : r.reason === 'expired'
        ? 'Ce code a expiré. Demandez-en un nouveau.'
      : r.reason === 'locked'
        ? 'Trop d\'essais avec ce code. Recommencez la connexion avec votre mot de passe.'
        : 'Ce code a expiré ou la connexion n\'est plus en cours. Recommencez avec votre mot de passe.'
    throw createError({ statusCode: r.reason === 'wrong' ? 400 : 410, message, data: { field: 'code', message, reason: r.reason } })
  }
  const db = useDb()
  const { user } = r
  // Le code reçu par e-mail prouve aussi que l'adresse est la bonne : plus besoin de la vérification séparée.
  let verified = user.verified
  if (!verified) {
    await db`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${user.id}`
    verified = true
    runAfterResponse(event, sendMail(user.email, mails.welcome(user.displayName, links(event).home), { userId: user.id, template: 'welcome' }))
  }
  const sessionId = await createSession(event, user.id, r.remember)
  await audit(db, { actorId: user.id, action: 'session.login', target: sessionId, meta: { ip, remember: r.remember, otp: true } })
  await afterSignIn(event, { ...user, verified: user.verified }, ip)
  return { ok: true, displayName: user.displayName, emailVerified: verified }
})
