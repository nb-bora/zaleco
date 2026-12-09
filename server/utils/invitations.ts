import type { H3Event } from 'h3'
import type { Tx } from './db'

// Invitations à rejoindre une organisation.
// Principes : jeton aléatoire de 256 bits, seule l'empreinte SHA-256 est stockée ; lien dans le fragment d'URL
// (#jeton=…) donc absent des journaux ; un seul lien valable à la fois (un renvoi invalide le précédent) ;
// état modifié uniquement par des UPDATE conditionnels (WHERE status = 'PENDING') => pas de rejeu, pas de course.

export type InviteStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'REVOKED'
export type InviteRole = 'admin' | 'member'

export const INVITE_RESEND_COOLDOWN_S = 60
export const INVITE_MAX_SENDS = 5
const PER_INVITER_PER_HOUR = 20
const PER_ORG_PER_DAY = 100
const PER_ADDRESS_PER_DAY = 5
const TOKEN_MISS_WINDOW_MIN = 15
const TOKEN_MISS_MAX = 20

export function inviteError(statusCode: number, code: string, message: string, extra: Record<string, unknown> = {}): never {
  throw createError({ statusCode, message, data: { code, message, ...extra } })
}

export function newInvite() {
  const token = newSessionToken()
  return { token, hash: hashToken(token) }
}

export function inviteTtlHours() {
  const n = Number(useRuntimeConfig().inviteTtlHours)
  return Number.isFinite(n) && n >= 1 && n <= 24 * 90 ? Math.floor(n) : 168
}

/**
 * Transaction avec les « clés » d'accès RLS demandées (organisation, empreinte du jeton, adresse du compte).
 * Les valeurs doivent venir de contrôles serveur (appartenance vérifiée, jeton reçu, session) — jamais d'un champ libre.
 */
export async function withInvite<T>(ctx: { orgId?: string, tokenHash?: Buffer, email?: string }, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return await useDb().begin(async (tx) => {
    await tx`SELECT set_config('app.org_id', ${ctx.orgId ?? ''}, true),
                    set_config('app.invite_hash', ${ctx.tokenHash ? ctx.tokenHash.toString('hex') : ''}, true),
                    set_config('app.user_email', ${ctx.email ?? ''}, true)`
    return fn(tx)
  }) as T
}

/** Les invitations dont la date est passée deviennent EXPIRED (dans le périmètre RLS de la transaction). */
export async function expireStale(tx: Tx) {
  await tx`UPDATE org_invitations SET status = 'EXPIRED', resolved_at = now() WHERE status = 'PENDING' AND expires_at <= now()`
}

export interface InvitationRow {
  id: string, org_id: string, email: string, role: InviteRole, status: InviteStatus, delivery: string, invited_by: string | null,
  created_at: Date, expires_at: Date, last_sent_at: Date, sends: number, resolved_at: Date | null
}

export const publicInvitation = (r: InvitationRow & { invited_by_name?: string | null }) => ({
  id: r.id, email: r.email, role: r.role, status: r.status, delivery: r.delivery,
  invitedBy: r.invited_by_name ?? null, createdAt: r.created_at, expiresAt: r.expires_at, lastSentAt: r.last_sent_at,
  sends: r.sends, resolvedAt: r.resolved_at,
})

/** Contrôle d'adresse (format, domaine jetable, MX) avec les réglages du serveur. */
export async function assertInvitableEmail(raw: string) {
  const cfg = useRuntimeConfig()
  const reserved = isReservedAddress(String(raw).trim())
  const blocked = String(cfg.blockedEmailDomains ?? '').split(',')
  const r = await checkEmail(raw, { dns: cfg.inviteDnsCheck !== false, skipDns: reserved, blocked })
  if (!r.ok) inviteError(400, r.code, r.message, { field: 'email' })
  return r
}

/** Limites de création : par invitant, par organisation, et par adresse destinataire (anti-harcèlement, toutes organisations). */
export async function assertInviteQuota(tx: Tx, orgId: string, inviterId: string, email: string) {
  const [r] = await tx`
    SELECT count(*) FILTER (WHERE org_id = ${orgId} AND invited_by = ${inviterId} AND created_at > now() - interval '1 hour')::int AS by_inviter,
           count(*) FILTER (WHERE org_id = ${orgId} AND created_at > now() - interval '1 day')::int AS by_org,
           count(*) FILTER (WHERE email = ${email} AND created_at > now() - interval '1 day')::int AS by_address
      FROM org_invitations`
  if (r!.by_inviter >= PER_INVITER_PER_HOUR) inviteError(429, 'RATE_LIMIT', 'Vous avez envoyé beaucoup d\'invitations. Réessayez dans une heure.', { retryAfter: 3600 })
  if (r!.by_org >= PER_ORG_PER_DAY) inviteError(429, 'RATE_LIMIT', 'Cette organisation a atteint sa limite quotidienne d\'invitations.', { retryAfter: 86400 })
  if (r!.by_address >= PER_ADDRESS_PER_DAY) inviteError(429, 'RATE_LIMIT_ADDRESS', 'Cette adresse a reçu trop d\'invitations récemment. Réessayez demain.', { retryAfter: 86400 })
}

/** Essais de liens inconnus : au-delà de 20 échecs par IP et par 15 minutes, 429. Seuls les ÉCHECS comptent. */
export async function assertInviteLookupAllowed(event: H3Event, ip: string | null) {
  const [r] = await useDb()`
    SELECT count(*)::int AS n, extract(epoch FROM min(created_at) + make_interval(mins => ${TOKEN_MISS_WINDOW_MIN}) - now()) AS wait
      FROM auth_attempts WHERE kind = 'invite' AND ip = ${ip} AND created_at > now() - make_interval(mins => ${TOKEN_MISS_WINDOW_MIN})`
  if (r!.n >= TOKEN_MISS_MAX) {
    const wait = Math.max(1, Math.ceil(Number(r!.wait)))
    setResponseHeader(event, 'Retry-After', wait)
    inviteError(429, 'RATE_LIMIT', 'Trop d\'essais avec des liens invalides. Réessayez dans quelques minutes.', { retryAfter: wait })
  }
}
export const recordInviteMiss = (ip: string | null) =>
  useDb()`INSERT INTO auth_attempts (kind, email, ip, success) VALUES ('invite', 'invite', ${ip}, false)`.then(() => {})

/** Envoie le lien et note le résultat (delivery = sent | failed). Renvoie true si le fournisseur a accepté le message. */
export async function deliverInvitation(
  event: H3Event, inv: { id: string, orgId: string, email: string, role: InviteRole, expiresAt: Date },
  token: string, orgName: string, byName: string,
) {
  const [existing] = await useDb()`SELECT id, display_name FROM users WHERE email = ${inv.email}`
  const ok = await sendMail(inv.email, mails.orgInvitation({
    name: existing?.display_name ?? null, orgName, byName, role: inv.role, url: links(event).invitation(token), expiresAt: inv.expiresAt, hasAccount: !!existing,
  }), { userId: existing?.id ?? null, template: 'org_invitation' })
  await withInvite({ orgId: inv.orgId }, tx => tx`UPDATE org_invitations SET delivery = ${ok ? 'sent' : 'failed'} WHERE id = ${inv.id}`)
  return ok
}

/**
 * Réponse à une invitation (accepter / refuser) pour un utilisateur donné, dans la transaction de l'appelant.
 * Atomique : l'UPDATE conditionnel ne réussit qu'une fois ; l'adhésion est créée dans la même transaction.
 * Précondition : la transaction a la porte RLS adéquate ET l'appelant a vérifié que l'adresse du compte = celle de l'invitation.
 */
export async function answerInvitation(tx: Tx, invitationId: string, user: { id: string, email: string }, accept: boolean) {
  const [inv] = await tx`
    UPDATE org_invitations
       SET status = ${accept ? 'ACCEPTED' : 'REJECTED'}, resolved_at = now(), accepted_by = ${accept ? user.id : null}
     WHERE id = ${invitationId} AND email = ${user.email} AND status = 'PENDING' AND expires_at > now()
    RETURNING org_id, role, invited_by`
  if (!inv) return null
  if (accept) {
    // Un membre existant garde son rôle actuel (ON CONFLICT DO NOTHING) : une invitation ne rétrograde jamais.
    await tx`INSERT INTO memberships (org_id, user_id, role) VALUES (${inv.org_id}, ${user.id}, ${inv.role}) ON CONFLICT DO NOTHING`
  }
  await audit(tx, { orgId: inv.org_id, actorId: user.id, action: accept ? 'invitation.accept' : 'invitation.reject', target: invitationId, meta: { role: inv.role } })
  return { orgId: inv.org_id as string, role: inv.role as InviteRole, invitedBy: inv.invited_by as string | null }
}

/** Prévient la personne qui a invité (sans bloquer la réponse). */
export function notifyInviter(event: H3Event, r: { orgId: string, invitedBy: string | null }, who: string, accepted: boolean) {
  if (!r.invitedBy) return
  const task = (async () => {
    const [u] = await useDb()`SELECT email, display_name FROM users WHERE id = ${r.invitedBy}`
    const [o] = await useDb()`SELECT name FROM organizations WHERE id = ${r.orgId}`
    if (!u || !o) return
    await sendMail(u.email, mails.invitationAnswered(u.display_name, who, o.name, accepted, links(event).invitations), { userId: r.invitedBy, template: 'invitation_answered' })
  })()
  runAfterResponse(event, task)
}
