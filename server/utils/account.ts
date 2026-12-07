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
  }
}
