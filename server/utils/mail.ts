import nodemailer, { type Transporter } from 'nodemailer'
import type { H3Event } from 'h3'

// Envoi d'e-mails par SMTP standard : Mailpit en local (capture, rien ne part),
// n'importe quel fournisseur SMTP en production (NUXT_SMTP_URL). Aucun service imposé.
let transporter: Transporter | undefined

function transport() {
  const url = useRuntimeConfig().smtpUrl as string
  if (!url) return null
  return (transporter ??= nodemailer.createTransport({ url, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 }))
}

/** URL publique de l'application (liens des e-mails). Jamais l'en-tête Host seul en production. */
export function appUrl(event?: H3Event) {
  const configured = (useRuntimeConfig().public.appUrl as string) || (useRuntimeConfig().public.origin as string)
  if (configured) return configured.replace(/\/$/, '')
  return event ? getRequestURL(event).origin : 'http://localhost:3000'
}

export interface Mail { subject: string, html: string, text: string }

/**
 * Envoie un e-mail et journalise le résultat (jamais le contenu).
 * Ne lève pas d'exception : renvoie false si l'envoi a échoué, l'appelant décide.
 */
export async function sendMail(to: string, mail: Mail, meta: { userId?: string | null, template: string }) {
  const t = transport()
  const db = useDb()
  if (!t) {
    await db`INSERT INTO email_log (user_id, template, status, error) VALUES (${meta.userId ?? null}, ${meta.template}, 'skipped', 'SMTP non configuré')`
    return false
  }
  try {
    await t.sendMail({
      from: useRuntimeConfig().mailFrom as string || 'ZALEKO <no-reply@zaleko.local>',
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      headers: { 'X-Zaleko-Template': meta.template, 'Auto-Submitted': 'auto-generated' },
    })
    await db`INSERT INTO email_log (user_id, template, status) VALUES (${meta.userId ?? null}, ${meta.template}, 'sent')`
    return true
  } catch (e) {
    await db`INSERT INTO email_log (user_id, template, status, error) VALUES (${meta.userId ?? null}, ${meta.template}, 'failed', ${String((e as Error).message).slice(0, 300)})`
    return false
  }
}

// ---------------------------------------------------------------- modèles
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]!))

interface LayoutOpts {
  preheader: string
  title: string
  paragraphs: string[] // HTML déjà échappé
  code?: string
  button?: { label: string, url: string }
  details?: [string, string][]
  warning?: string // HTML déjà échappé
  footer: string
}

// Gabarit compatible avec les clients de messagerie (tableaux, styles en ligne, aucune image distante).
function layout(o: LayoutOpts): string {
  const details = o.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border:1px solid #E6E2D9;border-radius:12px;background:#FAF8F4">
        ${o.details.map(([k, v]) => `<tr><td style="padding:10px 16px;font-size:13px;color:#6B7280;width:38%">${esc(k)}</td><td style="padding:10px 16px;font-size:14px;color:#14181F;font-weight:600">${esc(v)}</td></tr>`).join('')}
      </table>` : ''
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(o.title)}</title></head>
<body style="margin:0;padding:0;background:#F2EFE8;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#14181F">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F2EFE8;padding:32px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
    <tr><td style="padding:0 8px 20px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="width:36px;height:36px;background:#0B6E4F;border-radius:10px;color:#fff;font-weight:800;font-size:20px;text-align:center;line-height:36px">Z</td>
        <td style="padding-left:10px;font-weight:800;letter-spacing:2px;font-size:15px;color:#14181F">ZALEKO</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:#FFFFFF;border-radius:18px;padding:36px 32px;border:1px solid #E6E2D9">
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#14181F">${esc(o.title)}</h1>
      ${o.paragraphs.map(p => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3B4150">${p}</p>`).join('')}
      ${o.code ? `<div style="margin:24px 0;padding:18px;border-radius:14px;background:#EEF6F2;text-align:center;font-size:34px;letter-spacing:10px;font-weight:800;color:#0B6E4F;font-family:'SFMono-Regular',Consolas,monospace">${esc(o.code)}</div>` : ''}
      ${o.button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td style="border-radius:10px;background:#0B6E4F"><a href="${esc(o.button.url)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:10px">${esc(o.button.label)}</a></td></tr></table>
        <p style="margin:0 0 14px;font-size:12px;line-height:1.5;color:#6B7280">Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br><span style="word-break:break-all;color:#0B6E4F">${esc(o.button.url)}</span></p>` : ''}
      ${details}
      ${o.warning ? `<div style="margin:20px 0 0;padding:14px 16px;border-radius:12px;background:#FDF3E7;border:1px solid #F1D3A8;font-size:14px;line-height:1.55;color:#7A4A0C">${o.warning}</div>` : ''}
    </td></tr>
    <tr><td style="padding:20px 16px;font-size:12px;line-height:1.6;color:#8A8F99;text-align:center">
      ${esc(o.footer)}<br>ZALEKO · Conçu au Cameroun · Cet e-mail automatique ne reçoit pas de réponse.
    </td></tr>
  </table>
</td></tr></table></body></html>`
}

function text(lines: (string | false | undefined)[]) {
  return `${lines.filter(Boolean).join('\n\n')}\n\n—\nZALEKO · Cet e-mail automatique ne reçoit pas de réponse.`
}

const first = (name: string) => name.split(' ')[0] ?? name

export const mails = {
  verifyEmail(name: string, code: string): Mail {
    return {
      subject: `${code} est votre code de vérification ZALEKO`,
      html: layout({
        preheader: `Votre code : ${code}. Il expire dans 15 minutes.`,
        title: 'Confirmez votre adresse e-mail',
        paragraphs: [`Bonjour ${esc(first(name))},`, 'Saisissez ce code dans ZALEKO pour confirmer votre adresse e-mail. Il expire dans <strong>15 minutes</strong>.'],
        code,
        warning: 'Ne communiquez jamais ce code. L\'équipe ZALEKO ne vous le demandera jamais, ni par téléphone ni par message.',
        footer: 'Vous recevez cet e-mail car un compte ZALEKO vient d\'être créé avec cette adresse. Si ce n\'est pas vous, ignorez-le.',
      }),
      text: text([`Bonjour ${first(name)},`, `Votre code de vérification ZALEKO : ${code}`, 'Il expire dans 15 minutes. Ne le communiquez à personne.', 'Si vous n\'avez pas créé de compte, ignorez cet e-mail.']),
    }
  },

  welcome(name: string, url: string): Mail {
    return {
      subject: 'Bienvenue sur ZALEKO',
      html: layout({
        preheader: 'Votre adresse est confirmée. Votre espace est prêt.',
        title: `Bienvenue, ${first(name)} !`,
        paragraphs: ['Votre adresse e-mail est confirmée et votre espace de travail est prêt.', 'Invitez vos collègues dans votre organisation pour commencer à échanger.'],
        button: { label: 'Ouvrir ZALEKO', url },
        footer: 'Vous recevez cet e-mail suite à la confirmation de votre compte ZALEKO.',
      }),
      text: text([`Bienvenue, ${first(name)} !`, 'Votre adresse e-mail est confirmée et votre espace de travail est prêt.', `Ouvrir ZALEKO : ${url}`]),
    }
  },

  newLogin(name: string, d: { device: string, ip: string, when: string }, securityUrl: string, resetUrl: string): Mail {
    return {
      subject: 'Nouvelle connexion à votre compte ZALEKO',
      html: layout({
        preheader: `Connexion depuis ${d.device}. Était-ce vous ?`,
        title: 'Nouvelle connexion détectée',
        paragraphs: [`Bonjour ${esc(first(name))},`, 'Votre compte vient d\'être utilisé pour se connecter depuis un appareil que nous ne connaissions pas.'],
        details: [['Appareil', d.device], ['Adresse IP', d.ip], ['Date', d.when]],
        button: { label: 'Voir mes appareils', url: securityUrl },
        warning: `<strong>Ce n'était pas vous ?</strong> Changez immédiatement votre mot de passe : toutes les sessions ouvertes seront fermées.<br><a href="${esc(resetUrl)}" style="color:#7A4A0C;font-weight:700">Sécuriser mon compte</a>`,
        footer: 'Alerte de sécurité automatique envoyée à chaque connexion depuis un nouvel appareil.',
      }),
      text: text([`Bonjour ${first(name)},`, 'Nouvelle connexion à votre compte ZALEKO :', `Appareil : ${d.device}\nAdresse IP : ${d.ip}\nDate : ${d.when}`, `Voir mes appareils : ${securityUrl}`, `Ce n'était pas vous ? Sécurisez votre compte : ${resetUrl}`]),
    }
  },

  passwordReset(name: string, url: string, ip: string): Mail {
    return {
      subject: 'Réinitialisation de votre mot de passe ZALEKO',
      html: layout({
        preheader: 'Lien valable 30 minutes, utilisable une seule fois.',
        title: 'Réinitialiser votre mot de passe',
        paragraphs: [`Bonjour ${esc(first(name))},`, 'Nous avons reçu une demande de réinitialisation du mot de passe de votre compte. Ce lien est valable <strong>30 minutes</strong> et ne peut servir qu\'une fois.'],
        button: { label: 'Choisir un nouveau mot de passe', url },
        details: [['Demande depuis l\'IP', ip]],
        warning: 'Vous n\'êtes pas à l\'origine de cette demande ? Ignorez cet e-mail : votre mot de passe reste inchangé.',
        footer: 'Vous recevez cet e-mail suite à une demande de réinitialisation de mot de passe.',
      }),
      text: text([`Bonjour ${first(name)},`, 'Pour choisir un nouveau mot de passe (lien valable 30 minutes, usage unique) :', url, `Demande depuis l'IP : ${ip}`, 'Si vous n\'êtes pas à l\'origine de cette demande, ignorez cet e-mail.']),
    }
  },

  passwordChanged(name: string, d: { when: string, ip: string }, resetUrl: string): Mail {
    return {
      subject: 'Votre mot de passe ZALEKO a été modifié',
      html: layout({
        preheader: 'Confirmation de sécurité : changement de mot de passe.',
        title: 'Mot de passe modifié',
        paragraphs: [`Bonjour ${esc(first(name))},`, 'Le mot de passe de votre compte vient d\'être modifié. Par sécurité, les autres sessions ouvertes ont été fermées.'],
        details: [['Date', d.when], ['Adresse IP', d.ip]],
        warning: `<strong>Ce n'était pas vous ?</strong> Votre compte est peut-être compromis. <a href="${esc(resetUrl)}" style="color:#7A4A0C;font-weight:700">Réinitialisez votre mot de passe</a> immédiatement.`,
        footer: 'Confirmation de sécurité automatique.',
      }),
      text: text([`Bonjour ${first(name)},`, `Le mot de passe de votre compte ZALEKO a été modifié le ${d.when} (IP ${d.ip}).`, 'Les autres sessions ont été fermées.', `Ce n'était pas vous ? Réinitialisez-le : ${resetUrl}`]),
    }
  },

  addedToOrg(name: string, orgName: string, byName: string, url: string): Mail {
    return {
      subject: `${byName} vous a ajouté à « ${orgName} » sur ZALEKO`,
      html: layout({
        preheader: `Vous faites maintenant partie de ${orgName}.`,
        title: `Vous avez rejoint « ${orgName} »`,
        paragraphs: [`Bonjour ${esc(first(name))},`, `<strong>${esc(byName)}</strong> vous a ajouté à l'organisation <strong>${esc(orgName)}</strong>. Vous pouvez désormais échanger avec ses membres.`],
        button: { label: 'Ouvrir l\'organisation', url },
        footer: 'Vous recevez cet e-mail car un administrateur vous a ajouté à son organisation.',
      }),
      text: text([`Bonjour ${first(name)},`, `${byName} vous a ajouté à l'organisation « ${orgName} » sur ZALEKO.`, `Ouvrir : ${url}`]),
    }
  },
}

/** Date lisible en français, heure du Cameroun (WAT, UTC+1). */
export function frenchDate(d = new Date()) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Africa/Douala' }).format(d) + ' (heure de Douala)'
}
