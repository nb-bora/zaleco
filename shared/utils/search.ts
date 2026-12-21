// Recherche approximative pour la palette de commandes (fonctions pures, partagées et testées).

/** Texte comparable : minuscules, sans accents, espaces normalisés. */
export function foldText(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Score de correspondance (0 : aucune). Mieux noté : début du libellé, puis début d'un mot, puis sous-chaîne,
 * puis mots-clés, puis lettres dans l'ordre (« rns » trouve « Réunions »).
 */
export function matchScore(query: string, label: string, keywords = ''): number {
  const q = foldText(query)
  if (!q) return 1
  const l = foldText(label)
  if (l.startsWith(q)) return 100 - Math.min(40, l.length - q.length)
  if (l.split(/[\s'’\-·()]+/).some(w => w.startsWith(q))) return 70
  if (l.includes(q)) return 50
  const k = foldText(keywords)
  if (k && k.split(/\s+/).some(w => w.startsWith(q))) return 40
  if (k.includes(q)) return 30
  let i = 0
  for (const ch of l) if (ch === q[i]) i++
  return i === q.length ? 10 : 0
}

/** Code de réunion reconnu dans une saisie (« abc-defg-hij », sans tirets, ou lien complet), normalisé ; sinon null. */
export function meetingCodeIn(input: string): string | null {
  const raw = input.trim().toLowerCase()
  const code = /\/appel\/[0-9a-f-]{36}\/([a-z]{3}-[a-z]{4}-[a-z]{3})/.exec(raw)?.[1] ?? /^[a-z]{3}-?[a-z]{4}-?[a-z]{3}$/.exec(raw)?.[0]
  if (!code) return null
  return code.includes('-') ? code : `${code.slice(0, 3)}-${code.slice(3, 7)}-${code.slice(7)}`
}
