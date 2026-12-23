// Traduction des messages, entièrement sur l'appareil : API « Translator » / « LanguageDetector » du navigateur (Chrome, Edge).
// Le texte n'est envoyé à aucun serveur ZALEKO : le chiffrement de bout en bout des discussions reste donc vrai.
// Seul le modèle de langue est téléchargé (une fois, par le navigateur) la première fois qu'on traduit vers/depuis une langue.

interface Monitor { addEventListener: (type: 'downloadprogress', cb: (e: { loaded: number }) => void) => void }
interface TranslatorLike { translate: (text: string) => Promise<string>, destroy?: () => void }
interface DetectorLike { detect: (text: string) => Promise<{ detectedLanguage: string | null, confidence: number }[]> }
interface TranslatorCtor {
  availability: (o: { sourceLanguage: string, targetLanguage: string }) => Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>
  create: (o: { sourceLanguage: string, targetLanguage: string, monitor?: (m: Monitor) => void }) => Promise<TranslatorLike>
}
interface DetectorCtor { create: (o?: { monitor?: (m: Monitor) => void }) => Promise<DetectorLike> }

/** Langues proposées (celles que les navigateurs savent traduire en pratique) ; le navigateur dira lesquelles sont réellement disponibles. */
export const TRANSLATION_LANGS = ['fr', 'en', 'es', 'pt', 'de', 'it', 'nl', 'ar', 'zh', 'ja', 'ko', 'ru', 'tr', 'pl', 'hi'] as const

/** « gesture » : le navigateur exige un nouveau clic pour télécharger un modèle de langue (le clic précédent a servi au modèle de détection). */
/** « detect » : la langue du message n'a pas pu être déterminée automatiquement (l'utilisateur peut la choisir). */
export type TranslateFailure = 'same-language' | 'detect' | 'unsupported' | 'gesture' | 'failed'
export class TranslateError extends Error {
  constructor(public code: TranslateFailure, message: string) { super(message) }
}

export const langName = (code: string, inLang = 'fr') => {
  try { return new Intl.DisplayNames([inLang], { type: 'language' }).of(code) ?? code } catch { return code }
}

const KEY = 'zk-translate-lang'
const translators = new Map<string, Promise<TranslatorLike>>()
let detector: Promise<DetectorLike> | null = null

export function useTranslation() {
  const supported = import.meta.client && 'Translator' in globalThis && 'LanguageDetector' in globalThis
  const target = useState<string>('zk-translate-target', () => {
    const saved = import.meta.client ? localStorage.getItem(KEY) : null
    const nav = import.meta.client ? navigator.language.split('-')[0]! : 'fr'
    return saved && (TRANSLATION_LANGS as readonly string[]).includes(saved) ? saved : (TRANSLATION_LANGS as readonly string[]).includes(nav) ? nav : 'fr'
  })
  /** Progression (0–1) du téléchargement d'un modèle de langue, null hors téléchargement. */
  const download = useState<number | null>('zk-translate-download', () => null)

  function setTarget(code: string) {
    target.value = code
    try { localStorage.setItem(KEY, code) } catch { /* stockage refusé : la préférence ne durera que cette session */ }
  }

  const monitor = (m: Monitor) => { download.value = 0; m.addEventListener('downloadprogress', e => (download.value = e.loaded)) }

  /** À appeler depuis un geste de l'utilisateur (clic) : le navigateur l'exige pour télécharger un modèle. */
  /** Langue du texte : null si le navigateur ne la reconnaît pas avec assez de certitude ; lève 'detect' si la détection est hors service. */
  async function detect(D: DetectorCtor, text: string): Promise<string | null> {
    try {
      if (!detector) {
        detector = D.create({ monitor })
        detector.catch(() => { detector = null })
      }
      const [best] = await (await detector).detect(text)
      return best?.detectedLanguage && best.detectedLanguage !== 'und' && best.confidence >= 0.5 ? best.detectedLanguage.split('-')[0]! : null
    } catch (e) {
      // Le rejet peut ne pas être une Error : on n'en lit rien sans précaution, et on garde la trace pour le diagnostic.
      console.error('[traduction] détection de la langue impossible', e)
      detector = null
      throw new TranslateError('detect', 'Le navigateur n\'a pas pu reconnaître la langue de ce message.')
    }
  }

  /** from : langue du message si l'utilisateur l'a choisie (sinon détectée par le navigateur). */
  async function translate(text: string, to = target.value, chosenFrom?: string): Promise<{ text: string, from: string }> {
    if (!supported) throw new TranslateError('unsupported', 'Ce navigateur ne sait pas traduire sur l\'appareil.')
    const T = (globalThis as unknown as { Translator: TranslatorCtor }).Translator
    const D = (globalThis as unknown as { LanguageDetector: DetectorCtor }).LanguageDetector
    try {
      const from = chosenFrom ?? await detect(D, text)
      if (!from) throw new TranslateError('detect', 'La langue de ce message n\'a pas pu être reconnue avec certitude.')
      if (from === to) throw new TranslateError('same-language', `Ce message est déjà en ${langName(to)}.`)
      const pair = { sourceLanguage: from, targetLanguage: to }
      if (await T.availability(pair) === 'unavailable') throw new TranslateError('unsupported', `Traduction ${langName(from)} → ${langName(to)} indisponible sur cet appareil.`)
      const k = `${from}>${to}`
      let t = translators.get(k)
      if (!t) {
        // Télécharger un modèle exige un geste récent de l'utilisateur ; la détection de langue a pu consommer celui du clic.
        if (await T.availability(pair) !== 'available' && !navigator.userActivation?.isActive)
          throw new TranslateError('gesture', `La traduction ${langName(from)} → ${langName(to)} nécessite un téléchargement : cliquez sur « Continuer ».`)
        t = T.create({ ...pair, monitor })
        t.catch(() => translators.delete(k))
        translators.set(k, t)
      }
      return { text: await (await t).translate(text), from }
    } catch (e) {
      if (e instanceof TranslateError) throw e
      console.error('[traduction]', e)
      const err = e instanceof Error ? e : null
      const name = err?.name ?? 'erreur inconnue'
      if (name === 'NotAllowedError') throw new TranslateError('gesture', 'Le navigateur demande un nouveau clic pour télécharger la langue : cliquez sur « Continuer ».')
      throw new TranslateError('failed', `La traduction a échoué (${name}${err?.message ? ` : ${err.message.slice(0, 120)}` : e && !err ? ` : ${String(e).slice(0, 120)}` : ''}).`)
    } finally {
      download.value = null
    }
  }

  return { supported, target, setTarget, translate, download }
}
