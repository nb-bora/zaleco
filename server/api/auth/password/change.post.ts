import { z } from 'zod'

const Body = z.object({
  current: z.string().min(1, 'Saisissez votre mot de passe actuel.').max(PASSWORD_MAX),
  password: z.string().max(PASSWORD_MAX),
})

// Changement de mot de passe depuis les paramètres : mot de passe actuel exigé,
// autres sessions fermées, e-mail de confirmation.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)
  const db = useDb()
  const [u] = await db`SELECT password_hash FROM users WHERE id = ${user.id}`
  if (!(await verifyPassword(body.current, u!.password_hash)))
    throw createError({ statusCode: 400, message: 'Mot de passe actuel incorrect.', data: { field: 'current', message: 'Mot de passe actuel incorrect.' } })
  if (body.current === body.password)
    throw createError({ statusCode: 400, message: 'Choisissez un mot de passe différent de l\'actuel.', data: { field: 'password', message: 'Choisissez un mot de passe différent de l\'actuel.' } })

  const problem = passwordProblem(await evaluatePassword(body.password, user.displayName, user.email))
  if (problem) throw createError({ statusCode: 400, message: problem, data: { field: 'password', message: problem } })
  const leaks = await pwnedCount(body.password)
  if (leaks) {
    const message = `Ce mot de passe figure dans des fuites de données publiques (${leaks.toLocaleString('fr-FR')} fois). Choisissez-en un autre.`
    throw createError({ statusCode: 400, message, data: { field: 'password', message } })
  }

  const ip = clientIp(event)
  const hash = await hashPassword(body.password)
  const closed = await db.begin(async (tx) => {
    await tx`UPDATE users SET password_hash = ${hash}, password_changed_at = now() WHERE id = ${user.id}`
    const r = await tx`UPDATE sessions SET revoked_at = now() WHERE user_id = ${user.id} AND id <> ${user.sessionId} AND revoked_at IS NULL RETURNING id`
    await audit(tx, { actorId: user.id, action: 'password.change', meta: { ip, closedSessions: r.length } })
    return r.length
  })
  runAfterResponse(event, sendMail(user.email, mails.passwordChanged(user.displayName, { when: frenchDate(), ip: ip ?? 'inconnue' }, links(event, user.email).forgot), { userId: user.id, template: 'password_changed' }))
  return { ok: true, closedSessions: closed }
})
