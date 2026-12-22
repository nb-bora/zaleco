// Préférence « fond des discussions » : propre à l'appareil (localStorage), sans passage par le serveur.
export type WallStyle = 'doodle' | 'plain'
export type WallTint = 'neutral' | 'theme' | 'auto' | 'blue' | 'teal' | 'rose' | 'amber' | 'violet'
export interface WallConfig { style: WallStyle, tint: WallTint, motion: boolean }

// `rgb` : composantes de l'encre (null = suit le thème). « auto » dérive une teinte de l'identifiant de la discussion.
export const WALL_TINTS: { id: WallTint, label: string, rgb: string | null, swatch: string }[] = [
  { id: 'neutral', label: 'Neutre', rgb: null, swatch: 'linear-gradient(135deg, #9aa3a0 50%, #c9cfcd 50%)' },
  { id: 'theme', label: 'Couleur ZALEKO', rgb: null, swatch: 'rgb(var(--v-theme-primary))' },
  { id: 'auto', label: 'Automatique (une teinte par discussion)', rgb: null, swatch: 'conic-gradient(#e91e63, #ff9800, #4caf50, #2196f3, #9c27b0, #e91e63)' },
  { id: 'blue', label: 'Bleu', rgb: '33, 150, 243', swatch: 'rgb(33, 150, 243)' },
  { id: 'teal', label: 'Turquoise', rgb: '0, 150, 136', swatch: 'rgb(0, 150, 136)' },
  { id: 'rose', label: 'Rose', rgb: '233, 30, 99', swatch: 'rgb(233, 30, 99)' },
  { id: 'amber', label: 'Ambre', rgb: '230, 145, 0', swatch: 'rgb(230, 145, 0)' },
  { id: 'violet', label: 'Violet', rgb: '124, 77, 255', swatch: 'rgb(124, 77, 255)' },
]

const KEY = 'zk-wall'
const DEFAULTS: WallConfig = { style: 'doodle', tint: 'neutral', motion: true }

function sanitize(raw: unknown): WallConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<WallConfig>
  return {
    style: o.style === 'plain' ? 'plain' : 'doodle',
    tint: WALL_TINTS.some(t => t.id === o.tint) ? o.tint as WallTint : DEFAULTS.tint,
    motion: o.motion !== false,
  }
}

export function useChatWallpaper() {
  const config = useState<WallConfig>('zk-wall', () => ({ ...DEFAULTS }))
  const loaded = useState('zk-wall-loaded', () => false)
  if (import.meta.client && !loaded.value) {
    loaded.value = true
    try { config.value = sanitize(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { /* stockage indisponible : réglages par défaut */ }
  }
  function update(patch: Partial<WallConfig>) {
    config.value = sanitize({ ...config.value, ...patch })
    try { localStorage.setItem(KEY, JSON.stringify(config.value)) } catch { /* stockage indisponible : réglage gardé en mémoire */ }
  }
  return { config, update }
}

/** Teinte stable d'une discussion → composantes RGB (« r, g, b »). */
export function wallAutoRgb(seed: string): string {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  const hue = (h >>> 0) % 360
  const s = 0.62, l = 0.46
  const a = s * Math.min(l, 1 - l)
  const k = (n: number) => (n + hue / 30) % 12
  const ch = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))))
  return `${ch(0)}, ${ch(8)}, ${ch(4)}`
}
