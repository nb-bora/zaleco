// Les e-mails de ZALEKO. Un seul ton (vouvoiement, phrases courtes, l'action d'abord) et une seule structure :
// catégorie → titre → explication → action → ce qu'il faut faire si ce n'est pas vous → pourquoi vous recevez ce message.
import {
  CATEGORIES, button, callout, code, details, h, p, raw, renderHtml, renderText, small, steps, type Block, type MailDoc,
} from './mail-layout'
import { DEFAULT_TIMEZONE, cityOf } from '../../shared/utils/timezone'

/** Date lisible en français, dans le fuseau du destinataire (par défaut : fuseau d'origine). */
export function frenchDate(d = new Date(), tz = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }).format(d) + ` (heure de ${cityOf(tz)})`
}

/** Réunion telle que l'e-mail la présente. `timeZone` est celui de la personne destinataire. */
export interface PlannedMeeting { title: string | null, start: Date, durationMin: number, description: string | null, code: string, url: string, timeZone: string, recurrence?: string | null }
const shortWhen = (d: Date, tz: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d)
const shortTime = (d: Date, tz: string) => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(d)

const first = (name: string) => name.trim().split(/\s+/)[0] || name
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim() // un sujet ne contient jamais de saut de ligne
const hello = (name: string): Block => p(h`Bonjour ${first(name)},`)

function compose(subject: string, doc: MailDoc) {
  const cfg = useRuntimeConfig()
  const brand = { appUrl: appUrl(), helpEmail: (cfg.mailReplyTo as string) || undefined }
  return { subject: oneLine(subject), html: renderHtml(doc, brand), text: renderText(doc, brand) }
}

export const mails = {
  /** Création de compte : code à 6 chiffres. */
  verifyEmail(name: string, c: string) {
    return compose(`${c} est votre code de vérification ZALEKO`, {
      preheader: `Votre code : ${c}. Valable 15 minutes.`,
      category: CATEGORIES.account,
      title: 'Confirmez votre adresse e-mail',
      blocks: [
        hello(name),
        p('Voici votre code de vérification. Saisissez-le dans ZALEKO pour finaliser la création de votre compte.'),
        code(c, 'Valable 15 minutes · à usage unique'),
        callout('warn', 'L\'équipe ZALEKO ne vous demandera jamais ce code, ni par téléphone, ni par message.', 'Ne le communiquez à personne'),
        small('Vous n\'avez pas créé de compte ? Ignorez ce message : sans ce code, personne ne peut utiliser cette adresse.'),
      ],
      reason: 'Vous recevez cet e-mail car un compte ZALEKO vient d\'être créé avec cette adresse.',
    })
  },

  /** Après validation du code. */
  welcome(name: string, url: string) {
    return compose('Bienvenue sur ZALEKO', {
      preheader: 'Votre adresse est confirmée. Votre espace de travail est prêt.',
      category: CATEGORIES.account,
      title: `Bienvenue, ${first(name)}`,
      blocks: [
        p('Votre adresse e-mail est confirmée : votre espace de travail est prêt. Voici comment bien démarrer.'),
        steps([
          raw('Ajoutez vos collègues depuis <strong>Paramètres → Organisation</strong>.'),
          raw('Lancez une <strong>discussion</strong> privée ou de groupe.'),
          raw('Démarrez une <strong>réunion vidéo</strong> en un clic depuis l\'accueil.'),
        ]),
        button('Ouvrir ZALEKO', url),
        small('Astuce : vérifiez de temps en temps vos appareils connectés dans Paramètres → Appareils et sécurité.'),
      ],
      reason: 'Vous recevez cet e-mail car vous venez de confirmer votre compte ZALEKO.',
      signoff: true,
    })
  },

  /** Connexion depuis un appareil jamais vu. */
  newLogin(name: string, d: { device: string, ip: string, when: string }, securityUrl: string, resetUrl: string) {
    return compose('Nouvelle connexion à votre compte ZALEKO', {
      preheader: `Connexion depuis ${d.device}. Était-ce vous ?`,
      category: CATEGORIES.security,
      title: 'Nouvelle connexion à votre compte',
      blocks: [
        hello(name),
        p('Votre compte vient d\'être utilisé depuis un appareil que nous ne reconnaissons pas.'),
        details([['Appareil', d.device], ['Adresse IP', d.ip], ['Date', d.when]]),
        p('Si c\'était vous, vous n\'avez rien à faire.'),
        button('Voir mes appareils', securityUrl),
        callout('danger', h`Changez votre mot de passe sans attendre : <a href="${resetUrl}" class="lnk" style="color:inherit;font-weight:700;text-decoration:underline">réinitialiser mon mot de passe</a>. Toutes les sessions ouvertes seront fermées.`, 'Ce n\'était pas vous ?'),
      ],
      reason: 'Alerte de sécurité envoyée à chaque connexion depuis un nouvel appareil.',
    })
  },

  /** Code de connexion (double authentification), envoyé après la saisie du mot de passe. */
  loginCode(name: string, c: string, d: { device: string, ip: string, when: string }, resetUrl: string) {
    return compose(`${c} est votre code de connexion ZALEKO`, {
      preheader: `Votre code de connexion : ${c}. Valable 2 minutes.`,
      category: CATEGORIES.security,
      title: 'Votre code de connexion',
      blocks: [
        hello(name),
        p('Quelqu\'un vient de saisir le mot de passe de votre compte. Pour terminer la connexion, entrez ce code dans ZALEKO.'),
        code(c, 'Valable 2 minutes · à usage unique'),
        details([['Appareil', d.device], ['Adresse IP', d.ip], ['Date', d.when]]),
        callout('danger', h`Ne communiquez pas ce code et changez votre mot de passe tout de suite : quelqu'un le connaît. <a href="${resetUrl}" class="lnk" style="color:inherit;font-weight:700;text-decoration:underline">Réinitialiser mon mot de passe</a>.`, 'Ce n\'est pas vous ?'),
      ],
      reason: 'Vous recevez ce code car votre mot de passe a été saisi sur ZALEKO. La connexion n\'aboutit que si ce code est entré.',
    })
  },

  /** Demande de réinitialisation (compte existant). */
  passwordReset(name: string, url: string, ip: string) {
    return compose('Réinitialisation de votre mot de passe ZALEKO', {
      preheader: 'Choisissez un nouveau mot de passe. Lien valable 30 minutes.',
      category: CATEGORIES.security,
      title: 'Réinitialisez votre mot de passe',
      blocks: [
        hello(name),
        p(h`Nous avons reçu une demande de réinitialisation du mot de passe de votre compte. Ce lien est valable <strong>30 minutes</strong> et ne peut servir qu'<strong>une seule fois</strong>.`),
        button('Choisir un nouveau mot de passe', url),
        details([['Demande effectuée depuis l\'IP', ip]]),
        callout('info', 'Ignorez simplement cet e-mail : votre mot de passe reste inchangé et le lien expirera de lui-même.', 'Vous n\'êtes pas à l\'origine de cette demande ?'),
      ],
      reason: 'Vous recevez cet e-mail suite à une demande de réinitialisation de mot de passe pour votre compte.',
    })
  },

  /** Demande de réinitialisation pour une adresse sans compte (envoyée à cette adresse uniquement). */
  noAccount(email: string, signupUrl: string) {
    return compose('Aucun compte ZALEKO n\'est associé à cette adresse', {
      preheader: 'Une réinitialisation de mot de passe a été demandée, mais aucun compte n\'existe.',
      category: CATEGORIES.account,
      title: 'Aucun compte pour cette adresse',
      blocks: [
        p(h`Quelqu'un — peut-être vous — a demandé la réinitialisation d'un mot de passe ZALEKO pour <strong>${email}</strong>, mais aucun compte n'est associé à cette adresse.`),
        p('Vous vous êtes peut-être inscrit avec une autre adresse. Sinon, vous pouvez créer un compte gratuitement.'),
        button('Créer un compte', signupUrl),
        small('Vous n\'êtes pas à l\'origine de cette demande ? Ignorez ce message : aucune action n\'est nécessaire.'),
      ],
      reason: 'Vous recevez cet e-mail car cette adresse a été saisie sur la page « Mot de passe oublié » de ZALEKO.',
    })
  },

  /** Mot de passe modifié (réinitialisation ou changement depuis les paramètres). */
  passwordChanged(name: string, d: { when: string, ip: string }, resetUrl: string) {
    return compose('Votre mot de passe ZALEKO a été modifié', {
      preheader: 'Confirmation de sécurité : votre mot de passe vient d\'être changé.',
      category: CATEGORIES.security,
      title: 'Votre mot de passe a été modifié',
      blocks: [
        hello(name),
        p('Le mot de passe de votre compte vient d\'être modifié. Par sécurité, vos autres appareils ont été déconnectés.'),
        details([['Date', d.when], ['Adresse IP', d.ip]]),
        callout('danger', h`Votre compte est peut-être compromis. <a href="${resetUrl}" class="lnk" style="color:inherit;font-weight:700;text-decoration:underline">Réinitialisez votre mot de passe</a> immédiatement.`, 'Ce n\'était pas vous ?'),
      ],
      reason: 'Confirmation de sécurité envoyée à chaque changement de mot de passe.',
    })
  },

  /** Ajout à une organisation. */
  addedToOrg(name: string, orgName: string, byName: string, url: string) {
    return compose(`${byName} vous a ajouté à « ${orgName} » sur ZALEKO`, {
      preheader: `Vous faites maintenant partie de « ${orgName} ».`,
      category: CATEGORIES.org,
      title: `Vous avez rejoint « ${orgName} »`,
      blocks: [
        hello(name),
        p(h`<strong>${byName}</strong> vous a ajouté à l'organisation <strong>${orgName}</strong>. Vous pouvez désormais échanger avec ses membres et participer à ses réunions.`),
        button('Ouvrir ZALEKO', url),
      ],
      reason: 'Vous recevez cet e-mail car un administrateur vous a ajouté à son organisation sur ZALEKO.',
    })
  },

  /** Invitation à rejoindre une organisation (compte existant ou non). */
  orgInvitation(o: { name: string | null, orgName: string, byName: string, role: 'admin' | 'member', url: string, expiresAt: Date, hasAccount: boolean }) {
    const roleLabel = o.role === 'admin' ? 'administrateur' : 'membre'
    return compose(`${o.byName} vous invite à rejoindre « ${o.orgName} » sur ZALEKO`, {
      preheader: `${o.byName} vous invite comme ${roleLabel}. Invitation valable jusqu\'au ${frenchDate(o.expiresAt)}.`,
      category: CATEGORIES.org,
      title: `Rejoignez « ${o.orgName} »`,
      blocks: [
        o.name ? hello(o.name) : p('Bonjour,'),
        p(h`<strong>${o.byName}</strong> vous invite à rejoindre l'organisation <strong>${o.orgName}</strong> sur ZALEKO, en tant que <strong>${roleLabel}</strong>.`),
        details([['Organisation', o.orgName], ['Invitée par', o.byName], ['Rôle', roleLabel], ['Valable jusqu\'au', frenchDate(o.expiresAt)]]),
        button(o.hasAccount ? 'Voir l\'invitation' : 'Créer mon compte et rejoindre', o.url),
        small(o.hasAccount
          ? 'Connectez-vous avec cette adresse e-mail pour accepter ou refuser. Rien n\'est modifié tant que vous n\'avez pas répondu.'
          : 'Vous n\'avez pas encore de compte ZALEKO : le lien vous permet d\'en créer un en quelques secondes avec cette adresse, puis de rejoindre l\'organisation automatiquement.'),
        callout('info', 'Ne le transmettez pas : il est réservé à cette adresse e-mail et ne peut servir qu\'une fois.', 'Ce lien est personnel'),
        small('Vous ne connaissez pas cette personne, ou vous n\'attendiez pas cette invitation ? Ignorez simplement cet e-mail : sans votre action, rien ne se passera et l\'invitation expirera.'),
      ],
      reason: 'Vous recevez cet e-mail car un administrateur a saisi votre adresse pour vous inviter sur ZALEKO.',
    })
  },

  /** Réponse à une invitation, adressée à la personne qui l'a envoyée. */
  invitationAnswered(name: string, who: string, orgName: string, accepted: boolean, url: string) {
    return compose(accepted ? `${who} a rejoint « ${orgName} »` : `${who} a décliné l\'invitation à « ${orgName} »`, {
      preheader: accepted ? `${who} fait maintenant partie de « ${orgName} ».` : `${who} n\'a pas souhaité rejoindre « ${orgName} ».`,
      category: CATEGORIES.org,
      title: accepted ? 'Invitation acceptée' : 'Invitation déclinée',
      blocks: [
        hello(name),
        p(accepted
          ? h`<strong>${who}</strong> a accepté votre invitation et fait désormais partie de <strong>${orgName}</strong>.`
          : h`<strong>${who}</strong> a décliné votre invitation à rejoindre <strong>${orgName}</strong>.`),
        button(accepted ? 'Ouvrir ZALEKO' : 'Voir les invitations', url),
      ],
      reason: 'Vous recevez cet e-mail car vous avez invité cette personne dans votre organisation.',
    })
  },

  /** Invitation à une réunion. */
  meetingInvite(name: string, byName: string, title: string | null, code: string, url: string) {
    const label = title ?? 'Réunion ZALEKO'
    return compose(`${byName} vous invite à une réunion ZALEKO`, {
      preheader: `${label} — rejoignez avec le code ${code}.`,
      category: CATEGORIES.meeting,
      title: 'Vous êtes invité(e) à une réunion',
      blocks: [
        hello(name),
        p(h`<strong>${byName}</strong> vous invite à rejoindre une réunion vidéo sur ZALEKO.`),
        details([['Réunion', label], ['Organisée par', byName], ['Code', code]]),
        button('Rejoindre la réunion', url),
        small('Vous pouvez aussi saisir le code depuis l\'accueil de ZALEKO, rubrique « Réunions ». La réunion est réservée aux membres connectés de l\'organisation.'),
      ],
      reason: 'Vous recevez cet e-mail car un membre de votre organisation vous a invité(e) à une réunion.',
    })
  },
  /** Réunion planifiée : invitation (ou mise à jour) avec fichier agenda. */
  meetingScheduled(name: string, byName: string, m: PlannedMeeting, kind: 'new' | 'update' = 'new') {
    const label = m.title ?? 'Réunion ZALEKO'
    const upd = kind === 'update'
    return compose(`${upd ? 'Modifiée' : 'Invitation'} : ${label} — ${shortWhen(m.start, m.timeZone)}`, {
      preheader: `${label}, ${frenchDate(m.start, m.timeZone)}.`,
      category: CATEGORIES.meeting,
      title: upd ? 'Une réunion a été modifiée' : 'Vous êtes invité(e) à une réunion',
      blocks: [
        hello(name),
        p(upd ? h`<strong>${byName}</strong> a modifié cette réunion. Le nouvel horaire est ci-dessous ; votre agenda sera mis à jour si vous acceptez l'invitation jointe.` : h`<strong>${byName}</strong> vous invite à une réunion vidéo sur ZALEKO.`),
        details([['Réunion', label], ['Quand', frenchDate(m.start, m.timeZone)], ...(m.recurrence ? [['Récurrence', m.recurrence] as [string, string]] : []), ['Durée', `${m.durationMin} min`], ['Organisée par', byName], ...(m.description ? [['Ordre du jour', m.description] as [string, string]] : [])]),
        button('Voir la réunion', m.url),
        small(`Le lien est actif 10 minutes avant le début. Code de la réunion : ${m.code}. Le fichier joint l'ajoute à votre agenda.`),
      ],
      reason: 'Vous recevez cet e-mail car un membre de votre organisation vous a invité(e) à une réunion.',
    })
  },

  /** Annulation de toute une série récurrente (l'agenda retire la série entière). */
  meetingSeriesCancelled(name: string, byName: string, m: PlannedMeeting) {
    const label = m.title ?? 'Réunion ZALEKO'
    return compose(`Série annulée : ${label}`, {
      preheader: `${byName} a annulé toute la série « ${label} ».`,
      category: CATEGORIES.meeting,
      title: 'Une série de réunions est annulée',
      blocks: [
        hello(name),
        p(h`<strong>${byName}</strong> a annulé toute la série « ${label} » (${m.recurrence ?? 'réunion récurrente'}).`),
        small('Toutes ses occurrences disparaissent de votre agenda.'),
      ],
      reason: 'Vous recevez cet e-mail car vous étiez invité(e) à cette série de réunions.',
    })
  },

  meetingCancelled(name: string, byName: string, m: PlannedMeeting) {
    const label = m.title ?? 'Réunion ZALEKO'
    return compose(`Annulée : ${label} — ${shortWhen(m.start, m.timeZone)}`, {
      preheader: `${byName} a annulé « ${label} ».`,
      category: CATEGORIES.meeting,
      title: 'Une réunion est annulée',
      blocks: [
        hello(name),
        p(h`<strong>${byName}</strong> a annulé la réunion « ${label} » prévue le ${frenchDate(m.start, m.timeZone)}.`),
        small('Elle disparaît de votre agenda si vous aviez accepté l\'invitation.'),
      ],
      reason: 'Vous recevez cet e-mail car vous étiez invité(e) à cette réunion.',
    })
  },

  /** Salle refusée (conflit, série en conflit, ressource supprimée) : à l'organisateur, une fois par date ou une fois pour la série. */
  resourceDeclined(name: string, resource: string, label: string, dates: Date[], reason: string | null, tz: string, url: string) {
    const when = dates.length === 1 ? frenchDate(dates[0]!, tz) : `${dates.length} dates, dont le ${frenchDate(dates[0]!, tz)}`
    return compose(`Salle refusée : ${resource} — ${label}`, {
      preheader: `« ${resource} » n'a pas été réservée pour « ${label} ».`,
      category: CATEGORIES.meeting,
      title: 'Votre salle n\'a pas été réservée',
      blocks: [
        hello(name),
        p(h`La ressource <strong>${resource}</strong> a été refusée pour la réunion « ${label} ».`),
        details([['Ressource', resource], ['Quand', when], ...(reason ? [['Motif', reason] as [string, string]] : [])]),
        button('Choisir une autre salle', url),
        small('La réunion reste planifiée : seule la réservation de la salle est refusée.'),
      ],
      reason: 'Vous recevez cet e-mail car vous avez demandé cette ressource pour une réunion.',
    })
  },

  /** Salle refusée pour conflit, remplacée automatiquement par une salle équivalente. */
  resourceReplaced(name: string, original: string, replacement: string, label: string, dates: Date[], tz: string, url: string) {
    const when = dates.length === 1 ? frenchDate(dates[0]!, tz) : `${dates.length} dates, dont le ${frenchDate(dates[0]!, tz)}`
    return compose(`Salle remplacée : ${replacement} — ${label}`, {
      preheader: `« ${original} » était prise : « ${replacement} » a été réservée à la place.`,
      category: CATEGORIES.meeting,
      title: 'Votre salle a été remplacée',
      blocks: [
        hello(name),
        p(h`<strong>${original}</strong> était déjà réservée. ZALEKO a réservé <strong>${replacement}</strong> à la place, pour « ${label} ».`),
        details([['Salle demandée', original], ['Salle réservée', replacement], ['Quand', when]]),
        button('Voir la réunion', url),
        small('Même bâtiment, mêmes équipements audio et vidéo, assez de places. Vous pouvez changer de salle en modifiant la réunion.'),
      ],
      reason: 'Vous recevez cet e-mail car vous avez demandé cette ressource pour une réunion.',
    })
  },

  /** Reprise de l'agenda d'une personne qui quitte l'organisation : réunions à venir confiées au nouvel organisateur. */
  calendarHandover(name: string, fromName: string, items: { title: string, start: Date }[], total: number, tz: string) {
    return compose(`Vous reprenez les réunions de ${fromName}`, {
      preheader: `${total} réunion(s) à venir vous sont confiées.`,
      category: CATEGORIES.meeting,
      title: `Vous êtes désormais organisateur de ${total} réunion${total > 1 ? 's' : ''}`,
      blocks: [
        hello(name),
        p(h`Les réunions à venir de <strong>${fromName}</strong> qui comptent des invités ou des salles vous sont confiées. Vous en êtes maintenant l'organisateur : vous pouvez les modifier ou les annuler.`),
        details(items.slice(0, 15).map(i => [frenchDate(i.start, tz), i.title] as [string, string])),
        ...(total > items.length ? [p(h`… et ${total - items.length} autre(s).`)] : []),
      ],
      reason: 'Vous recevez cet e-mail car un administrateur vous a confié ces réunions.',
    })
  },

  /** Planning du jour d'une ressource, aux gestionnaires abonnés. */
  resourceDaily(name: string, resource: string, items: { start: Date, end: Date, title: string, organizer: string }[], tz: string) {
    const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: tz }).format(items[0]!.start)
    return compose(`Planning du jour : ${resource}`, {
      preheader: `${items.length} réservation(s) aujourd'hui.`,
      category: CATEGORIES.meeting,
      title: `Planning de « ${resource} »`,
      blocks: [
        hello(name),
        p(h`Voici les réservations de <strong>${resource}</strong> pour le ${day} (heure de ${cityOf(tz)}).`),
        details(items.map(i => [`${shortTime(i.start, tz)} – ${shortTime(i.end, tz)}`, `${i.title} · ${i.organizer}`] as [string, string])),
      ],
      reason: 'Vous recevez cet e-mail car vous avez demandé le planning quotidien de cette ressource.',
    })
  },

  /** Demande d'approbation envoyée aux gestionnaires d'une ressource. */
  resourceApproval(name: string, byName: string, resource: string, label: string, dates: Date[], tz: string, url: string) {
    const when = dates.length === 1 ? frenchDate(dates[0]!, tz) : `${dates.length} dates, dont le ${frenchDate(dates[0]!, tz)}`
    return compose(`À approuver : ${resource} — ${label}`, {
      preheader: `${byName} demande « ${resource} ».`,
      category: CATEGORIES.meeting,
      title: 'Une réservation attend votre décision',
      blocks: [
        hello(name),
        p(h`<strong>${byName}</strong> demande la ressource <strong>${resource}</strong>.`),
        details([['Réunion', label], ['Quand', when], ['Demandée par', byName]]),
        button('Accepter ou refuser', url),
      ],
      reason: 'Vous recevez cet e-mail car vous gérez cette ressource.',
    })
  },

  /** Réponse du gestionnaire à l'organisateur. */
  resourceDecision(name: string, resource: string, label: string, dates: Date[], accepted: boolean, reason: string | null, tz: string, url: string) {
    const when = dates.length === 1 ? frenchDate(dates[0]!, tz) : `${dates.length} dates, dont le ${frenchDate(dates[0]!, tz)}`
    return compose(`${accepted ? 'Salle acceptée' : 'Salle refusée'} : ${resource} — ${label}`, {
      preheader: `« ${resource} » a été ${accepted ? 'acceptée' : 'refusée'}.`,
      category: CATEGORIES.meeting,
      title: accepted ? 'Votre salle est réservée' : 'Votre salle a été refusée',
      blocks: [
        hello(name),
        p(h`La ressource <strong>${resource}</strong> a été ${accepted ? 'acceptée' : 'refusée'} pour « ${label} ».`),
        details([['Ressource', resource], ['Quand', when], ...(reason ? [['Motif', reason] as [string, string]] : [])]),
        button('Voir la réunion', url),
      ],
      reason: 'Vous recevez cet e-mail car vous avez demandé cette ressource pour une réunion.',
    })
  },

  /** Avis aux gestionnaires : réservation créée, modifiée ou annulée. */
  resourceNotice(name: string, kind: 'scheduled' | 'changed' | 'cancelled', byName: string, resource: string, label: string, dates: Date[], tz: string) {
    const verb = { scheduled: 'réservée', changed: 'modifiée', cancelled: 'annulée' }[kind]
    const when = dates.length === 1 ? frenchDate(dates[0]!, tz) : `${dates.length} dates, dont le ${frenchDate(dates[0]!, tz)}`
    return compose(`Réservation ${verb} : ${resource} — ${label}`, {
      preheader: `« ${resource} » : réservation ${verb}.`,
      category: CATEGORIES.meeting,
      title: `Une réservation est ${verb}`,
      blocks: [
        hello(name),
        p(h`<strong>${byName}</strong> a ${kind === 'cancelled' ? 'annulé' : kind === 'changed' ? 'modifié' : 'réservé'} <strong>${resource}</strong> pour « ${label} ».`),
        details([['Ressource', resource], ['Quand', when], ['Par', byName]]),
      ],
      reason: 'Vous recevez cet e-mail car vous avez demandé à être prévenu des réservations de cette ressource.',
    })
  },

  meetingReminder(name: string, m: PlannedMeeting) {
    const label = m.title ?? 'Réunion ZALEKO'
    return compose(`Dans quelques minutes : ${label}`, {
      preheader: `${label} commence à ${shortTime(m.start, m.timeZone)}.`,
      category: CATEGORIES.meeting,
      title: 'Votre réunion va commencer',
      blocks: [
        hello(name),
        p(h`« ${label} » commence à <strong>${shortTime(m.start, m.timeZone)}</strong> (heure de ${cityOf(m.timeZone)}).`),
        button('Rejoindre la réunion', m.url),
      ],
      reason: 'Vous recevez ce rappel car vous participez à cette réunion.',
    })
  },
}
