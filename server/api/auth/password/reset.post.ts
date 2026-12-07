import { z } from 'zod'

const Body = z.object({
  token: z.string().min(20).max(100),
  password: z.string().max(PASSWORD_MAX),
})

/**
 * Nouveau mot de passe à partir du lien reçu par e-mail.
 * Jeton à usage unique (30 min) ; toutes les sessions sont fermées, les autres liens invalidés,
 * une confirmation est envoyée et l'utilisateur est connecté sur cet appareil.
 */
export default defineEventHandler(async (event) => {
  const body = await parseBody(event, Body)
  const db = useDb()
  const [r] = await db`
    SELECT pr.id, u.id AS user_id, u.email, u.display_name
      FROM password_resets pr JOIN users u ON u.id = pr.user_id
     WHERE pr.token_hash = ${hashToken(body.token)} AND pr.used_at IS NULL AND pr.expires_at > now()`
  if (!r) throw createError({ statusCode: 400, message: 'Ce lien n\'est plus valable. Demandez-en un nouveau.', data: { field: 'token', message: 'Ce lien n\'est plus valable. Demandez-en un nouveau.' } })

  const report = await evaluatePassword(body.password, r.display_name, r.email)
  const problem = passwordProblem(report)
  if (problem) throw createError({ statusCode: 400, message: problem, data: { field: 'password', message: problem } })
  const leaks = await pwnedCount(body.password)
  if (leaks) {
    const message = `Ce mot de passe figure dans des fuites de données publiques (${leaks.toLocaleString('fr-FR')} fois). Choisissez-en un autre.`
    throw createError({ statusCode: 400, message, data: { field: 'password', message } })
  }

  const hash = await hashPassword(body.password)
  const ip = clientIp(event)
  await db.begin(async (tx) => {
    const used = await tx`UPDATE password_resets SET used_at = now() WHERE id = ${r.id} AND used_at IS NULL RETURNING id`
    if (!used.length) throw createError({ statusCode: 400, message: 'Ce lien a déjà été utilisé.' })
    await tx`UPDATE password_resets SET used_at = now() WHERE user_id = ${r.user_id} AND used_at IS NULL`
    // La réception du lien prouve la possession de l'adresse : elle est considérée comme vérifiée.
    await tx`UPDATE users SET password_hash = ${hash}, password_changed_at = now(), email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${r.user_id}`
    await tx`UPDATE sessions SET revoked_at = now() WHERE user_id = ${r.user_id} AND revoked_at IS NULL`
    await audit(tx, { actorId: r.user_id, action: 'password.reset', meta: { ip } })
  })
  await createSession(event, r.user_id, true)
  await touchDevice(event, r.user_id)
  runAfterResponse(event, sendMail(r.email, mails.passwordChanged(r.display_name, { when: frenchDate(), ip: ip ?? 'inconnue' }, links(event, r.email).forgot), { userId: r.user_id, template: 'password_changed' }))
  return { ok: true, displayName: r.display_name as string, email: r.email as string }
})
