import { z } from 'zod'

const Body = z.object({ code: z.string().transform(s => s.replace(/\D/g, '')).pipe(z.string().length(6, 'Le code comporte 6 chiffres.')) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event, { allowUnverified: true })
  if (user.emailVerified) return { ok: true }
  const { code } = await parseBody(event, Body)
  const r = await checkVerificationCode(user.id, code)
  if (!r.ok) {
    const message = r.reason === 'expired'
      ? 'Ce code a expiré. Demandez-en un nouveau.'
      : r.reason === 'locked'
        ? 'Trop d\'essais avec ce code. Demandez-en un nouveau.'
        : `Code incorrect. Il vous reste ${r.left} essai${(r.left ?? 0) > 1 ? 's' : ''}.`
    throw createError({ statusCode: 400, message, data: { field: 'code', message, reason: r.reason } })
  }
  await audit(useDb(), { actorId: user.id, action: 'user.email_verified' })
  runAfterResponse(event, sendMail(user.email, mails.welcome(user.displayName, links(event).home), { userId: user.id, template: 'welcome' }))
  return { ok: true }
})
