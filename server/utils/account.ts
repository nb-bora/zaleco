import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'

// ---------------------------------------------------------------- tâches après réponse
/** Exécute une tâche sans retarder la réponse (évite la mesure du temps pour deviner si un compte existe). */
export function runAfterResponse(event: H3Event, task: Promise<unknown>) {
  const p = task.catch(e => console.error('[zaleko] tâche différée en échec :', (e as Error).message))
  const wait = (event as unknown as { waitUntil?: (p: Promise<unknown>) => void }).waitUntil
  if (typeof wait === 'function') wait.call(event, p)
}

// ---------------------------------------------------------------- code de vérification d'e-mail
const CODE_TTL_MIN = 15
const CODE_MAX_ATTEMPTS = 5
const RESEND_COOLDOWN_S = 60
const MAX_CODES_PER_HOUR = 5

const codeHash = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest()

/** Émet un nouveau code (les précédents sont invalidés) et l'envoie. */
export async function issueVerificationCode(user: { id: string, email: string, displayName: string }) {
  const db = useDb()
  const [r] = await db`
    SELECT count(*)::int AS n,
           extract(epoch FROM max(created_at) + make_interval(secs => ${RESEND_COOLDOWN_S}) - now()) AS cooldown,
           extract(epoch FROM min(created_at) + interval '1 hour' - now()) AS hour_wait
      FROM email_codes WHERE user_id = ${user.id} AND purpose = 'verify_email' AND created_at > now() - interval '1 hour'`
  if (Number(r!.cooldown) > 0) return { sent: false, retryAfter: Math.ceil(Number(r!.cooldown)) }
  if (r!.n >= MAX_CODES_PER_HOUR) return { sent: false, retryAfter: Math.ceil(Number(r!.hour_wait)) }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await db.begin(async (tx) => {
    await tx`UPDATE email_codes SET consumed_at = now() WHERE user_id = ${user.id} AND purpose = 'verify_email' AND consumed_at IS NULL`
    await tx`INSERT INTO email_codes (user_id, purpose, code_hash, expires_at)
             VALUES (${user.id}, 'verify_email', ${codeHash(user.id, code)}, now() + make_interval(mins => ${CODE_TTL_MIN}))`
  })
  const ok = await sendMail(user.email, mails.verifyEmail(user.displayName, code), { userId: user.id, template: 'verify_email' })
  return { sent: ok, retryAfter: RESEND_COOLDOWN_S }
}

export async function checkVerificationCode(userId: string, code: string) {
  const db = useDb()
  const [c] = await db`
    SELECT id, code_hash, attempts, expires_at < now() AS expired FROM email_codes
     WHERE user_id = ${userId} AND purpose = 'verify_email' AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`
  if (!c || c.expired) return { ok: false as const, reason: 'expired' as const }
  if (c.attempts >= CODE_MAX_ATTEMPTS) return { ok: false as const, reason: 'locked' as const }
  await db`UPDATE email_codes SET attempts = attempts + 1 WHERE id = ${c.id}`
  const ok = timingSafeEqual(Buffer.from(c.code_hash), codeHash(userId, code))
  if (!ok) return { ok: false as const, reason: c.attempts + 1 >= CODE_MAX_ATTEMPTS ? 'locked' as const : 'wrong' as const, left: CODE_MAX_ATTEMPTS - c.attempts - 1 }
  await db.begin(async (tx) => {
    await tx`UPDATE email_codes SET consumed_at = now() WHERE id = ${c.id}`
    await tx`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${userId}`
  })
  return { ok: true as const }
}

/** Après ouverture d'une session : alerte de sécurité si l'appareil est inconnu (comme Google, Microsoft, WhatsApp Web). */
export async function afterSignIn(event: H3Event, user: { id: string, email: string, displayName: string, verified: boolean }, ip: string | null) {
  const newDevice = await touchDevice(event, user.id)
  if (newDevice && user.verified) {
    const l = links(event, user.email)
    const device = describeDevice(getHeader(event, 'user-agent') ?? null)
    runAfterResponse(event, sendMail(user.email, mails.newLogin(user.displayName, { device, ip: ip ?? 'inconnue', when: frenchDate() }, l.security, l.forgot), { userId: user.id, template: 'new_login' }))
  }
}

// ---------------------------------------------------------------- double authentification à la connexion (OTP e-mail)
export const LOGIN_COOKIE = 'zk_login'
const OTP_CODE_TTL_S = 120 // durée de validité d'un code
const OTP_CHALLENGE_TTL_MIN = 10 // la connexion en cours reste ouverte plus longtemps, pour permettre le renvoi
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_COOLDOWN_S = OTP_CODE_TTL_S // un nouveau code est proposé dès que le précédent a expiré
const OTP_MAX_SENDS = 3
const OTP_MAX_CHALLENGES_PER_HOUR = 8

const sha = (v: string) => createHash('sha256').update(v).digest()
const otpHash = (token: string, code: string) => sha(`${token}:${code}`)
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

/** « awa.ngono@gmail.com » → « a•••@gmail.com » : permet de reconnaître l'adresse sans la révéler à qui n'a que le mot de passe. */
export function maskEmail(email: string) {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}•••@${domain}`
}

function setChallengeCookie(event: H3Event, token: string) {
  setCookie(event, LOGIN_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/api/auth', maxAge: OTP_CHALLENGE_TTL_MIN * 60, secure: getRequestProtocol(event, { xForwardedProto: !!process.env.VERCEL }) === 'https' })
}
const clearChallengeCookie = (event: H3Event) => deleteCookie(event, LOGIN_COOKIE, { path: '/api/auth' })

function otpMail(event: H3Event, user: { displayName: string }, code: string, ip: string | null) {
  const device = describeDevice(getHeader(event, 'user-agent') ?? null)
  return mails.loginCode(user.displayName, code, { device, ip: ip ?? 'inconnue', when: frenchDate() }, links(event).forgot)
}

/**
 * Ouvre une épreuve de connexion APRÈS vérification du mot de passe et envoie le code.
 * Aucune session n'est créée ici. Les épreuves précédentes de l'utilisateur sont annulées.
 */
export async function startLoginChallenge(event: H3Event, user: { id: string, email: string, displayName: string }, remember: boolean, ip: string | null) {
  const db = useDb()
  const [{ n }] = await db`SELECT count(*)::int AS n FROM login_challenges WHERE user_id = ${user.id} AND created_at > now() - interval '1 hour'` as unknown as [{ n: number }]
  if (n >= OTP_MAX_CHALLENGES_PER_HOUR)
    throw createError({ statusCode: 429, message: 'Trop de tentatives de connexion. Réessayez dans un moment.', data: { retryAfter: 600 } })
  const token = randomBytes(32).toString('base64url')
  const code = newCode()
  await db.begin(async (tx) => {
    await tx`UPDATE login_challenges SET consumed_at = now() WHERE user_id = ${user.id} AND consumed_at IS NULL`
    await tx`INSERT INTO login_challenges (token_hash, user_id, code_hash, remember, ip, expires_at)
             VALUES (${sha(token)}, ${user.id}, ${otpHash(token, code)}, ${remember}, ${ip}, now() + make_interval(secs => ${OTP_CODE_TTL_S}))`
  })
  setChallengeCookie(event, token)
  const sent = await sendMail(user.email, otpMail(event, user, code, ip), { userId: user.id, template: 'login_code' })
  if (!sent) {
    clearChallengeCookie(event)
    throw createError({ statusCode: 502, message: 'Le code n\'a pas pu être envoyé par e-mail. Réessayez dans un instant.' })
  }
  return { email: maskEmail(user.email), retryAfter: OTP_RESEND_COOLDOWN_S, expiresIn: OTP_CODE_TTL_S }
}

async function currentChallenge(event: H3Event) {
  const token = getCookie(event, LOGIN_COOKIE)
  if (!token || !/^[\w-]{30,64}$/.test(token)) return null
  const [c] = await useDb()`
    SELECT c.id, c.user_id, c.code_hash, c.remember, c.attempts, c.sends, c.expires_at < now() AS expired,
           c.created_at < now() - make_interval(mins => ${OTP_CHALLENGE_TTL_MIN}) AS stale,
           extract(epoch FROM c.last_sent_at + make_interval(secs => ${OTP_RESEND_COOLDOWN_S}) - now()) AS cooldown,
           u.email, u.display_name, u.email_verified_at
      FROM login_challenges c JOIN users u ON u.id = c.user_id
     WHERE c.token_hash = ${sha(token)} AND c.consumed_at IS NULL`
  return c ? { token, c } : null
}

export type OtpFailure = 'missing' | 'expired' | 'locked' | 'wrong'

/** Vérifie le code. 5 essais par code ; un code juste consomme l'épreuve (usage unique). */
export async function checkLoginCode(event: H3Event, code: string) {
  const cur = await currentChallenge(event)
  if (!cur) return { ok: false as const, reason: 'missing' as OtpFailure }
  const { token, c } = cur
  if (c.stale) return { ok: false as const, reason: 'missing' as OtpFailure }
  if (c.expired) return { ok: false as const, reason: 'expired' as OtpFailure }
  if (c.attempts >= OTP_MAX_ATTEMPTS) return { ok: false as const, reason: 'locked' as OtpFailure }
  const db = useDb()
  await db`UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ${c.id}`
  if (!timingSafeEqual(Buffer.from(c.code_hash), otpHash(token, code))) {
    const left = OTP_MAX_ATTEMPTS - c.attempts - 1
    return { ok: false as const, reason: (left <= 0 ? 'locked' : 'wrong') as OtpFailure, left }
  }
  // Consommation atomique : deux requêtes simultanées avec le bon code ne peuvent pas ouvrir deux sessions.
  const done = await db`UPDATE login_challenges SET consumed_at = now() WHERE id = ${c.id} AND consumed_at IS NULL RETURNING id`
  if (!done.length) return { ok: false as const, reason: 'missing' as OtpFailure }
  clearChallengeCookie(event)
  return { ok: true as const, user: { id: c.user_id as string, email: c.email as string, displayName: c.display_name as string, verified: !!c.email_verified_at }, remember: c.remember as boolean }
}

/** Renvoie un nouveau code pour l'épreuve en cours (possible une fois le précédent code expiré, 3 envois au plus). */
export async function resendLoginCode(event: H3Event, ip: string | null) {
  const cur = await currentChallenge(event)
  if (!cur || cur.c.stale) throw createError({ statusCode: 410, message: 'Cette connexion a expiré. Recommencez avec votre mot de passe.', data: { reason: 'expired' } })
  const { token, c } = cur
  if (Number(c.cooldown) > 0) {
    const wait = Math.ceil(Number(c.cooldown))
    setResponseHeader(event, 'Retry-After', wait)
    throw createError({ statusCode: 429, message: 'Patientez avant de demander un nouveau code.', data: { retryAfter: wait } })
  }
  if (c.sends >= OTP_MAX_SENDS) throw createError({ statusCode: 429, message: 'Nombre maximal d\'envois atteint. Recommencez avec votre mot de passe.', data: { reason: 'locked' } })
  const code = newCode()
  await useDb()`UPDATE login_challenges SET code_hash = ${otpHash(token, code)}, attempts = 0, sends = sends + 1, last_sent_at = now(),
                expires_at = now() + make_interval(secs => ${OTP_CODE_TTL_S}) WHERE id = ${c.id}`
  const sent = await sendMail(c.email, otpMail(event, { displayName: c.display_name }, code, ip), { userId: c.user_id, template: 'login_code' })
  if (!sent) throw createError({ statusCode: 502, message: 'Le code n\'a pas pu être envoyé par e-mail. Réessayez dans un instant.' })
  return { retryAfter: OTP_RESEND_COOLDOWN_S }
}

// ---------------------------------------------------------------- appareils connus
export const DEVICE_COOKIE = 'zk_device'

/** Identifiant stable de l'appareil (cookie httpOnly longue durée, stocké haché côté serveur). */
export function deviceId(event: H3Event) {
  let id = getCookie(event, DEVICE_COOKIE)
  if (!id || !/^[\w-]{20,64}$/.test(id)) {
    id = randomBytes(24).toString('base64url')
    setCookie(event, DEVICE_COOKIE, id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 2 * 365 * 86400, secure: getRequestProtocol(event, { xForwardedProto: !!process.env.VERCEL }) === 'https' })
  }
  return createHash('sha256').update(id).digest()
}

/**
 * Enregistre l'appareil pour l'utilisateur. Renvoie true s'il était inconnu ET que
 * l'utilisateur avait déjà d'autres appareils (=> alerte « nouvelle connexion »).
 */
export async function touchDevice(event: H3Event, userId: string) {
  const hash = deviceId(event)
  const ua = (getHeader(event, 'user-agent') ?? '').slice(0, 300)
  const db = useDb()
  const [known] = await db`SELECT 1 FROM user_devices WHERE user_id = ${userId} AND device_hash = ${hash}`
  if (known) {
    await db`UPDATE user_devices SET last_seen = now(), user_agent = ${ua} WHERE user_id = ${userId} AND device_hash = ${hash}`
    return false
  }
  const [{ n }] = await db`SELECT count(*)::int AS n FROM user_devices WHERE user_id = ${userId}` as unknown as [{ n: number }]
  await db`INSERT INTO user_devices (user_id, device_hash, user_agent, first_ip) VALUES (${userId}, ${hash}, ${ua}, ${clientIp(event)}) ON CONFLICT DO NOTHING`
  return n > 0
}

// ---------------------------------------------------------------- réinitialisation du mot de passe
const RESET_TTL_MIN = 30

export async function createPasswordReset(userId: string, ip: string | null) {
  const token = randomBytes(32).toString('base64url')
  await useDb()`
    INSERT INTO password_resets (user_id, token_hash, ip, expires_at)
    VALUES (${userId}, ${hashToken(token)}, ${ip}, now() + make_interval(mins => ${RESET_TTL_MIN}))`
  return token
}

/** Liens absolus utilisés dans les e-mails. */
export function links(event: H3Event, email?: string) {
  const base = appUrl(event)
  return {
    home: `${base}/`,
    security: `${base}/parametres?onglet=securite`,
    forgot: `${base}/mot-de-passe-oublie${email ? `?email=${encodeURIComponent(email)}` : ''}`,
    reset: (token: string) => `${base}/reinitialisation#jeton=${token}`,
    invitation: (token: string) => `${base}/invitation#jeton=${token}`,
    invitations: `${base}/parametres?onglet=organisation`,
  }
}

/** Adresse de la photo de profil ; le paramètre v change à chaque mise à jour (cache navigateur). */
export function avatarUrl(userId: string, updatedAt: Date | string | null | undefined): string | null {
  return updatedAt ? `/api/users/${userId}/avatar?v=${new Date(updatedAt).getTime()}` : null
}
