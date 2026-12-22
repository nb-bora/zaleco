import type { H3Event } from 'h3'
import { PRESENCE_TOUCH_MS } from '../../shared/utils/receipts'

export const SESSION_COOKIE = 'zk_session'
const PERSISTENT_DAYS = 30
const BROWSER_SESSION_HOURS = 12

export interface AuthUser {
  id: string
  email: string
  displayName: string
  sessionId: string
  emailVerified: boolean
  timezone: string
  /** Confidentialité : statut en ligne et confirmations de lecture (réciproques : qui les masque ne voit pas non plus ceux des autres). */
  sharePresence: boolean
  shareReceipts: boolean
}

/**
 * Adresse IP du client. Les en-têtes X-Forwarded-For ne sont crus que derrière Vercel,
 * qui les réécrit ; ailleurs ils sont falsifiables, on prend l'adresse de la connexion.
 */
export function clientIp(event: H3Event): string | null {
  if (process.env.VERCEL) {
    const v = getHeader(event, 'x-real-ip') ?? getHeader(event, 'x-forwarded-for')?.split(',')[0]
    if (v) return v.trim()
  }
  return getRequestIP(event) ?? null
}

/** Nouvelle session (nouveau jeton à chaque connexion : pas de fixation de session). */
export async function createSession(event: H3Event, userId: string, persistent = true) {
  const token = newSessionToken()
  const ua = (getHeader(event, 'user-agent') ?? '').slice(0, 300)
  const lifetime = persistent ? `${PERSISTENT_DAYS} days` : `${BROWSER_SESSION_HOURS} hours`
  const [row] = await useDb()`
    INSERT INTO sessions (user_id, token_hash, user_agent, ip, expires_at, persistent)
    VALUES (${userId}, ${hashToken(token)}, ${ua}, ${clientIp(event)}, now() + ${lifetime}::interval, ${persistent})
    RETURNING id`
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: !import.meta.dev && process.env.NODE_ENV === 'production' && getRequestProtocol(event, { xForwardedProto: !!process.env.VERCEL }) === 'https',
    sameSite: 'lax',
    path: '/',
    // Sans maxAge : cookie de session du navigateur, effacé à sa fermeture.
    ...(persistent ? { maxAge: PERSISTENT_DAYS * 86400 } : {}),
  })
  return row!.id as string
}

/**
 * Utilisateur authentifié ou 401. Le résultat est mémorisé sur la requête.
 * Par défaut l'adresse e-mail doit être vérifiée (403 EMAIL_UNVERIFIED sinon) ;
 * seules les routes du parcours de vérification passent allowUnverified.
 */
export async function requireUser(event: H3Event, opts: { allowUnverified?: boolean } = {}): Promise<AuthUser> {
  const user = await loadUser(event)
  if (!user.emailVerified && !opts.allowUnverified)
    throw createError({ statusCode: 403, message: 'Confirmez d\'abord votre adresse e-mail.', data: { code: 'EMAIL_UNVERIFIED' } })
  return user
}

async function loadUser(event: H3Event): Promise<AuthUser> {
  if (event.context.user) return event.context.user as AuthUser
  const token = getCookie(event, SESSION_COOKIE)
  if (!token || token.length > 100) throw createError({ statusCode: 401, message: 'Non authentifié' })
  const db = useDb()
  const [row] = await db`
    SELECT s.id AS session_id, s.last_seen_at, u.last_seen_at AS presence_at, u.share_presence, u.share_receipts, u.id, u.email, u.display_name, u.email_verified_at, u.timezone
      FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ${hashToken(token)} AND s.revoked_at IS NULL AND s.expires_at > now()`
  if (!row) {
    deleteCookie(event, SESSION_COOKIE, { path: '/' })
    throw createError({ statusCode: 401, message: 'Session expirée' })
  }
  // Mise à jour de « dernière activité » au plus toutes les 5 minutes.
  if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60_000)
    await db`UPDATE sessions SET last_seen_at = now() WHERE id = ${row.session_id}`
  // Présence : dernière activité du compte, au plus toutes les 20 s (n'importe quel appel authentifié compte).
  if (!row.presence_at || Date.now() - new Date(row.presence_at).getTime() > PRESENCE_TOUCH_MS)
    await db`UPDATE users SET last_seen_at = now() WHERE id = ${row.id}`
  const user: AuthUser = { id: row.id, email: row.email, displayName: row.display_name, sessionId: row.session_id, emailVerified: !!row.email_verified_at, timezone: row.timezone, sharePresence: !!row.share_presence, shareReceipts: !!row.share_receipts }
  event.context.user = user
  return user
}

export type OrgRole = 'owner' | 'admin' | 'member'

/** Vérifie l'appartenance de l'utilisateur à l'organisation (source du contexte RLS). */
export async function requireMember(event: H3Event, orgId: string, roles?: OrgRole[]) {
  const user = await requireUser(event)
  const [m] = await useDb()`SELECT role FROM memberships WHERE org_id = ${orgId} AND user_id = ${user.id}`
  // 404 plutôt que 403 : ne pas révéler l'existence d'une organisation étrangère.
  if (!m) throw createError({ statusCode: 404, message: 'Organisation introuvable' })
  if (roles && !roles.includes(m.role)) throw createError({ statusCode: 403, message: 'Droits insuffisants' })
  return { user, role: m.role as OrgRole }
}

// ---------------------------------------------------------------- limitation des essais
const LOGIN_WINDOW_MIN = 15
const LOGIN_MAX_PER_EMAIL = 5 // échecs consécutifs (remis à zéro par une connexion réussie)
const LOGIN_MAX_PER_IP = 30

function tooMany(event: H3Event, seconds: number, message: string): never {
  const wait = Math.max(1, Math.ceil(seconds))
  setResponseHeader(event, 'Retry-After', wait)
  throw createError({ statusCode: 429, message, data: { retryAfter: wait } })
}

export async function assertLoginAllowed(event: H3Event, email: string, ip: string | null) {
  // Échecs pour ce compte depuis la dernière réussite, dans la fenêtre glissante.
  const [r] = await useDb()`
    WITH last_ok AS (
      SELECT max(created_at) AS at FROM auth_attempts WHERE kind = 'login' AND email = ${email} AND success
    )
    SELECT
      (SELECT count(*)::int FROM auth_attempts, last_ok
        WHERE kind = 'login' AND email = ${email} AND NOT success
          AND created_at > greatest(now() - make_interval(mins => ${LOGIN_WINDOW_MIN}), coalesce(last_ok.at, '-infinity'))) AS by_email,
      (SELECT extract(epoch FROM min(created_at) + make_interval(mins => ${LOGIN_WINDOW_MIN}) - now())
         FROM (SELECT created_at FROM auth_attempts, last_ok
                WHERE kind = 'login' AND email = ${email} AND NOT success
                  AND created_at > greatest(now() - make_interval(mins => ${LOGIN_WINDOW_MIN}), coalesce(last_ok.at, '-infinity'))
                ORDER BY created_at DESC LIMIT ${LOGIN_MAX_PER_EMAIL}) recent) AS email_wait,
      (SELECT count(*)::int FROM auth_attempts
        WHERE kind = 'login' AND ip = ${ip} AND NOT success AND created_at > now() - make_interval(mins => ${LOGIN_WINDOW_MIN})) AS by_ip`
  const msg = 'Trop de tentatives de connexion. Pour protéger le compte, patientez avant de réessayer.'
  if (r!.by_email >= LOGIN_MAX_PER_EMAIL) tooMany(event, Number(r!.email_wait), msg)
  if (r!.by_ip >= LOGIN_MAX_PER_IP) tooMany(event, LOGIN_WINDOW_MIN * 60, msg)
}

export async function recordAttempt(kind: 'login' | 'register', email: string, ip: string | null, success: boolean) {
  await useDb()`INSERT INTO auth_attempts (kind, email, ip, success) VALUES (${kind}, ${email}, ${ip}, ${success})`
}

/** Inscriptions par adresse IP et par heure (NUXT_REGISTER_PER_HOUR, 10 par défaut). */
export async function assertRegisterAllowed(event: H3Event, ip: string | null) {
  const limit = Number(useRuntimeConfig().registerPerHour) || 10
  const [r] = await useDb()`
    SELECT count(*)::int AS n,
           extract(epoch FROM min(created_at) + interval '1 hour' - now()) AS wait
      FROM (SELECT created_at FROM auth_attempts
             WHERE kind = 'register' AND ip = ${ip} AND created_at > now() - interval '1 hour'
             ORDER BY created_at DESC LIMIT ${limit}) recent`
  if (r!.n >= limit) tooMany(event, Number(r!.wait), 'Trop de comptes créés depuis ce réseau. Réessayez plus tard.')
}
