// Politique de mot de passe, identique dans le navigateur (retour immédiat) et sur le serveur (seule autorité).
// Inspirée de NIST SP 800-63B : longueur minimale, pas de règles de composition arbitraires,
// refus des mots de passe devinables (dictionnaires FR + communs) ou contenant des données personnelles.
// Le contrôle des fuites connues (Have I Been Pwned) est fait uniquement côté serveur.

import type { ZxcvbnFactory } from '@zxcvbn-ts/core'

export const PASSWORD_MIN = 10
export const PASSWORD_MAX = 200
export const PASSWORD_MIN_SCORE = 3 // échelle zxcvbn 0..4

let engine: Promise<ZxcvbnFactory> | undefined

/** Chargé à la demande : les dictionnaires ne pèsent que sur la page d'inscription. */
function loadEngine() {
  return (engine ??= (async () => {
    const [{ ZxcvbnFactory }, common, fr] = await Promise.all([
      import('@zxcvbn-ts/core'),
      import('@zxcvbn-ts/language-common'),
      import('@zxcvbn-ts/language-fr'),
    ])
    return new ZxcvbnFactory({
      translations: fr.translations,
      graphs: common.adjacencyGraphs,
      dictionary: { ...common.dictionary, ...fr.dictionary },
      useLevenshteinDistance: true,
    })
  })())
}

/** Préchargement (ex. dès l'affichage du formulaire) pour une première évaluation instantanée. */
export function preloadPasswordEngine() {
  void loadEngine()
}

function fold(s: string) {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Fragments personnels (≥ 3 caractères) : parties du nom et de l'e-mail. */
export function personalTokens(name: string, email: string) {
  const local = email.split('@')[0] ?? ''
  return [...new Set([...fold(name).split(/[^a-z0-9]+/), ...fold(local).split(/[^a-z0-9]+/), fold(local).replace(/[^a-z0-9]/g, ''), 'zaleko'])]
    .filter(t => t.length >= 3)
}

export interface PasswordReport {
  length: boolean
  personal: boolean // true = ne contient aucune donnée personnelle
  strong: boolean
  score: 0 | 1 | 2 | 3 | 4
  warning: string | null
  suggestion: string | null
  ok: boolean
}

export async function evaluatePassword(password: string, name: string, email: string): Promise<PasswordReport> {
  const tokens = personalTokens(name, email)
  const folded = fold(password)
  const personal = !tokens.some(t => folded.includes(t))
  const length = password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX
  const z = await loadEngine()
  const r = z.check(password.slice(0, PASSWORD_MAX), tokens)
  const strong = r.score >= PASSWORD_MIN_SCORE
  return {
    length,
    personal,
    strong,
    score: r.score,
    warning: r.feedback.warning,
    suggestion: r.feedback.suggestions[0] ?? null,
    ok: length && personal && strong,
  }
}

/** Message unique et actionnable, dans l'ordre où l'utilisateur doit corriger. */
export function passwordProblem(r: PasswordReport): string | null {
  if (!r.length) return `Utilisez au moins ${PASSWORD_MIN} caractères.`
  if (!r.personal) return 'Évitez votre nom ou votre adresse e-mail dans le mot de passe.'
  if (!r.strong) return r.warning ?? r.suggestion ?? 'Ce mot de passe est trop facile à deviner.'
  return null
}

/** Normalisation des adresses e-mail (même règle partout). */
export function normalizeEmail(email: string) {
  return email.normalize('NFKC').trim().toLowerCase()
}
