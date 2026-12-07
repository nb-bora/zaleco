import { z } from 'zod'

const Body = z.object({ email: z.string().max(254).transform(normalizeEmail) })

/**
 * Mot de passe oublié. Réponse identique et immédiate que le compte existe ou non
 * (pas d'énumération) ; l'e-mail est préparé et envoyé après la réponse.
 * Limites : 3 demandes / heure / compte, 10 / heure / IP.
 */
export default defineEventHandler(async (event) => {
  const { email } = await parseBody(event, Body)
  const ip = clientIp(event)
  runAfterResponse(event, (async () => {
    const db = useDb()
    const [u] = await db`SELECT id, display_name FROM users WHERE email = ${email}`
    const [{ by_ip }] = await db`SELECT count(*)::int AS by_ip FROM password_resets WHERE ip = ${ip} AND created_at > now() - interval '1 hour'` as unknown as [{ by_ip: number }]
    if (!u || by_ip >= 10) return
    const [{ by_user }] = await db`SELECT count(*)::int AS by_user FROM password_resets WHERE user_id = ${u.id} AND created_at > now() - interval '1 hour'` as unknown as [{ by_user: number }]
    if (by_user >= 3) return
    const token = await createPasswordReset(u.id, ip)
    await audit(db, { actorId: u.id, action: 'password.reset_requested', meta: { ip } })
    await sendMail(email, mails.passwordReset(u.display_name, links(event).reset(token), ip ?? 'inconnue'), { userId: u.id, template: 'password_reset' })
  })())
  return { ok: true }
})
