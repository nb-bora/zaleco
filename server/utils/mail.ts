import nodemailer, { type Transporter } from 'nodemailer'
import type { H3Event } from 'h3'

// Envoi d'e-mails par SMTP standard : aucun service imposé.
//
// Deux acheminements, choisis selon le destinataire :
//  - « smtp »    (NUXT_SMTP_URL)         : le vrai fournisseur (Gmail, Brevo, Resend, SES…). C'est le seul en production ;
//  - « capture » (NUXT_SMTP_CAPTURE_URL) : Mailpit en local, rien ne part. Il reçoit les adresses RÉSERVÉES aux tests
//    (.local, .test, .invalid, example.*) : elles ne doivent jamais atteindre un vrai fournisseur (rebonds, quota,
//    réputation de l'expéditeur). Sans serveur de capture, ces envois sont simplement supprimés.
// Si un seul des deux est configuré (cas d'un poste de développement avec Mailpit seul), il reçoit tout.
const transporters = new Map<string, Transporter>()

function transportFor(url: string) {
  let t = transporters.get(url)
  if (!t) {
    t = nodemailer.createTransport({ url, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 })
    transporters.set(url, t)
  }
  return t
}

/** Domaines réservés (RFC 2606 / 6761) : jamais de vraie boîte aux lettres. */
export const isReservedAddress = (to: string) => /(\.(local|test|invalid|example|localhost)|@example\.(com|org|net))$/i.test(to.trim())

function route(to: string): { kind: 'smtp' | 'capture', url: string } | null {
  const cfg = useRuntimeConfig()
  const real = (cfg.smtpUrl as string) || ''
  const capture = (cfg.smtpCaptureUrl as string) || ''
  if (isReservedAddress(to)) return capture ? { kind: 'capture', url: capture } : null
  if (real) return { kind: 'smtp', url: real }
  if (capture) return { kind: 'capture', url: capture }
  return null
}

/** URL publique de l'application (liens des e-mails). Jamais l'en-tête Host seul en production. */
export function appUrl(event?: H3Event) {
  const configured = (useRuntimeConfig().public.appUrl as string) || (useRuntimeConfig().public.origin as string)
  if (configured) return configured.replace(/\/$/, '')
  return event ? getRequestURL(event).origin : 'http://localhost:3000'
}

export interface Mail { subject: string, html: string, text: string, ics?: { method: 'REQUEST' | 'CANCEL', content: string } }

/**
 * Envoie un e-mail et journalise le résultat (jamais le contenu, jamais les identifiants SMTP).
 * Ne lève pas d'exception : renvoie false si l'envoi n'a pas eu lieu, l'appelant décide.
 */
export async function sendMail(to: string, mail: Mail, meta: { userId?: string | null, template: string }) {
  const db = useDb()
  const log = (status: string, r: string | null, error?: string) =>
    db`INSERT INTO email_log (user_id, template, status, route, error) VALUES (${meta.userId ?? null}, ${meta.template}, ${status}, ${r}, ${error ?? null})`.catch(() => {})
  const r = route(to)
  if (!r) {
    await log(isReservedAddress(to) ? 'suppressed' : 'skipped', null, isReservedAddress(to) ? 'adresse de test sans serveur de capture' : 'SMTP non configuré')
    return false
  }
  const cfg = useRuntimeConfig()
  const replyTo = (cfg.mailReplyTo as string) || undefined
  try {
    await transportFor(r.url).sendMail({
      from: (cfg.mailFrom as string) || 'ZALEKO <no-reply@zaleko.local>',
      to,
      replyTo,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      // Pièce « invitation » : Gmail, Outlook et Apple Calendrier proposent d'ajouter la réunion à l'agenda.
      ...(mail.ics ? { icalEvent: { method: mail.ics.method, content: mail.ics.content } } : {}),
      headers: {
        'X-Zaleko-Template': meta.template,
        'Auto-Submitted': 'auto-generated', // évite les réponses automatiques en boucle
        'X-Auto-Response-Suppress': 'All',
      },
    })
    await log('sent', r.kind)
    return true
  } catch (e) {
    await log('failed', r.kind, String((e as Error).message).replace(/\/\/[^@\s]*@/g, '//***@').slice(0, 300))
    return false
  }
}
