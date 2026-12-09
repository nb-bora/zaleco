// Contrôles d'une adresse e-mail AVANT d'y envoyer une invitation.
// Ce fichier ne dépend que de Node (testable seul). Il réduit les envois inutiles ; il ne PROUVE rien :
// seule la réception du lien par le propriétaire de la boîte confirme l'adresse (voir invitations.ts).
// Ne jamais s'appuyer sur un échange SMTP (RCPT TO) : la plupart des serveurs répondent « ok » à tout
// (catch-all), certains bloquent la sonde, et l'essai peut faire inscrire notre IP sur des listes noires.
import { resolve4, resolve6, resolveMx } from 'node:dns/promises'

export type EmailProblem = 'INVALID_FORMAT' | 'DISPOSABLE_DOMAIN' | 'NO_MAIL_SERVER'
export type EmailCheck = { ok: true, domain: string, dns: 'checked' | 'skipped' | 'unavailable' } | { ok: false, code: EmailProblem, message: string }

export const EMAIL_MESSAGES: Record<EmailProblem, string> = {
  INVALID_FORMAT: 'Cette adresse e-mail ne semble pas valide.',
  DISPOSABLE_DOMAIN: 'Les adresses e-mail temporaires ne sont pas acceptées. Utilisez une adresse durable.',
  NO_MAIL_SERVER: 'Ce domaine ne reçoit pas d\'e-mails. Vérifiez l\'adresse (faute de frappe ?).',
}

// Format pratique (RFC 5321 simplifié) : pas de guillemets, pas de littéral IP, domaine à étiquettes valides, TLD alphabétique.
const LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export function parseEmail(raw: string): { local: string, domain: string, address: string } | null {
  const address = raw.normalize('NFKC').trim().toLowerCase()
  if (address.length > 254 || /\s/.test(address)) return null
  const at = address.lastIndexOf('@')
  if (at < 1 || address.indexOf('@') !== at) return null
  const local = address.slice(0, at)
  const domain = address.slice(at + 1).replace(/\.$/, '')
  if (local.length > 64 || !LOCAL_RE.test(local)) return null
  const labels = domain.split('.')
  if (labels.length < 2 || domain.length > 253) return null
  if (!labels.every(l => LABEL_RE.test(l)) || !/^[a-z]{2,24}$/.test(labels.at(-1)!)) return null
  return { local, domain, address: `${local}@${domain}` }
}

// Fournisseurs d'adresses jetables parmi les plus répandus. Liste volontairement locale (zéro dépendance,
// zéro appel réseau) : à compléter par NUXT_BLOCKED_EMAIL_DOMAINS (séparés par des virgules).
const DISPOSABLE = new Set(`
mailinator.com mailinator.net mailinator2.com guerrillamail.com guerrillamail.net guerrillamail.org guerrillamail.biz guerrillamail.de
guerrillamailblock.com sharklasers.com grr.la spam4.me pokemail.net 10minutemail.com 10minutemail.net 10minutemail.org 20minutemail.com
tempmail.com temp-mail.org temp-mail.io tempmail.net tempmailo.com tempmail.dev tempail.com tempr.email tempinbox.com temporary-mail.net
yopmail.com yopmail.fr yopmail.net cool.fr.nf jetable.fr.nf nospam.ze.tc nomail.xl.cx mega.zik.dj speed.1s.fr courriel.fr.nf moncourrier.fr.nf
trashmail.com trashmail.net trashmail.de trashmail.org trash-mail.com wegwerfmail.de wegwerfmail.net wegwerfmail.org getnada.com nada.email
dispostable.com maildrop.cc mailnesia.com mailcatch.com mailsac.com fakeinbox.com fakemailgenerator.com throwawaymail.com throwam.com
mintemail.com mytemp.email emailondeck.com burnermail.io moakt.com moakt.cc tmail.ws tmails.net mohmal.com spamgourmet.com
discard.email discardmail.com discardmail.de inboxkitten.com mail.tm mailtemp.info minuteinbox.com internxt.com email-fake.com
emailfake.com fake-mail.net crazymailing.com armyspy.com cuvox.de dayrep.com einrot.com fleckens.hu gustr.com jourrapide.com
rhyta.com superrito.com teleworm.us deadaddress.com dropmail.me getairmail.com anonbox.net mailforspam.com spambox.us spamex.com
33mail.com sneakemail.com instantemailaddress.com mailexpire.com mailmoat.com mailzilla.com one-time.email owlymail.com
harakirimail.com luxusmail.org mailbox.in.ua mvrht.net tempsky.com trbvm.com vomoto.com fexbox.org fexpost.com
`.split(/\s+/).filter(Boolean))

export function isDisposableDomain(domain: string, extra: Iterable<string> = []): boolean {
  const blocked = new Set([...DISPOSABLE, ...[...extra].map(d => d.trim().toLowerCase()).filter(Boolean)])
  const labels = domain.toLowerCase().split('.')
  // Le domaine lui-même et ses parents : « x.mailinator.com » est aussi jetable.
  for (let i = 0; i < labels.length - 1; i++) if (blocked.has(labels.slice(i).join('.'))) return true
  return false
}

export interface DnsResolver {
  mx: (domain: string) => Promise<{ exchange: string, priority: number }[]>
  a: (domain: string) => Promise<string[]>
}
const defaultResolver: DnsResolver = {
  mx: d => resolveMx(d),
  a: async d => [...await resolve4(d).catch(() => []), ...await resolve6(d).catch(() => [])],
}

const cache = new Map<string, { ok: boolean, until: number }>()
const TTL_OK_MS = 60 * 60_000
const TTL_KO_MS = 5 * 60_000
const DNS_TIMEOUT_MS = 3000

type DomainDns = 'mail' | 'none' | 'unavailable'
async function mailServerExists(domain: string, resolver: DnsResolver): Promise<DomainDns> {
  const withTimeout = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), DNS_TIMEOUT_MS))])
  try {
    const mx = await withTimeout(resolver.mx(domain))
    // MX nul (RFC 7505) : le domaine déclare explicitement ne recevoir aucun e-mail.
    const real = mx.filter(r => r.exchange && r.exchange !== '.')
    if (real.length) return 'mail'
    if (mx.length) return 'none'
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code !== 'ENODATA' && code !== 'ENOTFOUND') return 'unavailable'
  }
  // Sans enregistrement MX, la RFC 5321 retombe sur A/AAAA du domaine.
  try {
    return (await withTimeout(resolver.a(domain))).length ? 'mail' : 'none'
  } catch (e) {
    const code = (e as { code?: string }).code
    return code === 'ENODATA' || code === 'ENOTFOUND' ? 'none' : 'unavailable'
  }
}

export interface EmailCheckOptions {
  /** false : ne pas interroger le DNS (développement hors ligne). */
  dns?: boolean
  /** Domaines réservés (.local, .test…) : ils ne sortent jamais vers un vrai fournisseur, le DNS est ignoré. */
  skipDns?: boolean
  blocked?: Iterable<string>
  resolver?: DnsResolver
}

/**
 * Contrôle complet : format → domaine jetable → serveur de messagerie (MX, sinon A/AAAA).
 * Une panne DNS TEMPORAIRE n'interdit pas l'invitation (« dns: unavailable ») : le lien envoyé reste la preuve.
 */
export async function checkEmail(raw: string, opts: EmailCheckOptions = {}): Promise<EmailCheck> {
  const parsed = parseEmail(raw)
  if (!parsed) return { ok: false, code: 'INVALID_FORMAT', message: EMAIL_MESSAGES.INVALID_FORMAT }
  const { domain } = parsed
  if (isDisposableDomain(domain, opts.blocked)) return { ok: false, code: 'DISPOSABLE_DOMAIN', message: EMAIL_MESSAGES.DISPOSABLE_DOMAIN }
  if (opts.dns === false || opts.skipDns) return { ok: true, domain, dns: 'skipped' }

  const hit = cache.get(domain)
  if (hit && hit.until > Date.now()) return hit.ok ? { ok: true, domain, dns: 'checked' } : { ok: false, code: 'NO_MAIL_SERVER', message: EMAIL_MESSAGES.NO_MAIL_SERVER }
  const found = await mailServerExists(domain, opts.resolver ?? defaultResolver)
  if (found === 'unavailable') return { ok: true, domain, dns: 'unavailable' }
  cache.set(domain, { ok: found === 'mail', until: Date.now() + (found === 'mail' ? TTL_OK_MS : TTL_KO_MS) })
  if (cache.size > 2000) cache.clear()
  return found === 'mail' ? { ok: true, domain, dns: 'checked' } : { ok: false, code: 'NO_MAIL_SERVER', message: EMAIL_MESSAGES.NO_MAIL_SERVER }
}
