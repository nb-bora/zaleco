// Aides pures pour les salles de groupe et les réunions (testées dans tests/meetings-unit.test.mjs).

/** Répartit les personnes dans n salles, à parts égales (écart d'au plus 1), dans l'ordre fourni (mélangé en amont si besoin). */
export function autoAssign(ids: string[], rooms: number): string[][] {
  const n = Math.max(1, Math.floor(rooms))
  const out: string[][] = Array.from({ length: n }, () => [])
  ids.forEach((id, i) => out[i % n]!.push(id))
  return out
}

/** Mélange de Fisher-Yates ; le générateur est injectable pour les tests. */
export function shuffle<T>(list: T[], rnd: () => number = Math.random): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

/** « 1:05 » pour 65 000 ms ; jamais négatif. */
export function countdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Taille lisible : 1,4 Mo. */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} o`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} Ko`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace('.', ',')} Mo`
  return `${(n / 1024 ** 3).toFixed(2).replace('.', ',')} Go`
}

/** Durée lisible : 1 h 05, 42 min, 35 s. */
export function formatRecDuration(ms: number | null | undefined) {
  if (ms == null) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}
