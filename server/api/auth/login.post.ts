import { z } from 'zod'

const Body = z.object({
  email: z.string().max(254).transform(normalizeEmail),
  password: z.string().min(1, 'Saisissez votre mot de passe').max(PASSWORD_MAX),
  remember: z.boolean().default(true),
})

/**
 * Connexion.
 * - message identique que le compte existe ou non, et même coût de calcul (pas d'énumération) ;
 * - limitation par compte (échecs consécutifs, remise à zéro après réussite) et par IP, avec Retry-After ;
 * - nouveau jeton à chaque connexion ; hachage mis à niveau si ses paramètres sont dépassés.
 */
export default defineEventHandler(async (event) => {
  const body = await parseBody(event, Body)
  const ip = clientIp(event)
  await assertLoginAllowed(event, body.email, ip)

  const db = useDb()
  const [u] = await db`SELECT id, password_hash, display_name, email_verified_at FROM users WHERE email = ${body.email}`
  const ok = await verifyPassword(body.password, u?.password_hash ?? (await getDummyHash()))
  await recordAttempt('login', body.email, ip, Boolean(u && ok))

  if (!u || !ok) throw createError({ statusCode: 401, message: 'Adresse e-mail ou mot de passe incorrect.' })

  if (needsRehash(u.password_hash))
    await db`UPDATE users SET password_hash = ${await hashPassword(body.password)} WHERE id = ${u.id}`

  const sessionId = await createSession(event, u.id, body.remember)
  await audit(db, { actorId: u.id, action: 'session.login', target: sessionId, meta: { ip, remember: body.remember } })

  // Alerte de sécurité si l'appareil est inconnu (comme Google, Microsoft, WhatsApp Web).
  const newDevice = await touchDevice(event, u.id)
  if (newDevice && u.email_verified_at) {
    const l = links(event, body.email)
    const device = describeDevice(getHeader(event, 'user-agent') ?? null)
    runAfterResponse(event, sendMail(body.email, mails.newLogin(u.display_name, { device, ip: ip ?? 'inconnue', when: frenchDate() }, l.security, l.forgot), { userId: u.id, template: 'new_login' }))
  }
  return { ok: true, displayName: u.display_name as string, emailVerified: !!u.email_verified_at }
})
