// Renvoi du code de vérification (délai de 60 s entre deux envois, 5 par heure).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event, { allowUnverified: true })
  if (user.emailVerified) return { ok: true, alreadyVerified: true }
  const r = await issueVerificationCode(user)
  if (!r.sent && r.retryAfter) {
    setResponseHeader(event, 'Retry-After', r.retryAfter)
    throw createError({ statusCode: 429, message: 'Patientez avant de demander un nouveau code.', data: { retryAfter: r.retryAfter } })
  }
  if (!r.sent) throw createError({ statusCode: 502, message: 'L\'e-mail n\'a pas pu être envoyé. Réessayez dans un instant.' })
  return { ok: true, retryAfter: r.retryAfter }
})
