// Génère les deux tuiles SVG du fond de discussion (public/chat-doodle.svg et public/chat-glints.svg).
//   node scripts/gen-chat-wallpaper.mjs
// Le résultat est déterministe (graine fixe) : relancer le script ne change rien tant que le dessin ne change pas.
// Les tuiles sont raccordables (les formes qui dépassent d'un bord sont dupliquées de l'autre côté) et ne
// contiennent aucune couleur : l'application s'en sert comme masque et choisit l'encre (thème clair/sombre, teinte).
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')

// ---------------------------------------------------------------- générateur pseudo-aléatoire (graine fixe)
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const f = n => +n.toFixed(2)

// ---------------------------------------------------------------- pictogrammes (boîte 48 × 48, tracé seul)
const pts = (n, R, r, rot = -90) => Array.from({ length: n * 2 }, (_, i) => {
  const a = (rot + (180 / n) * i) * Math.PI / 180
  const k = i % 2 ? r : R
  return `${f(24 + k * Math.cos(a))} ${f(24 + k * Math.sin(a))}`
})
const star = `M${pts(5, 19, 8).join('L')}z`
const flower = (() => {
  const n = 6, R = 12
  const p = Array.from({ length: n }, (_, i) => {
    const a = (-90 + (360 / n) * i) * Math.PI / 180
    return [24 + R * Math.cos(a), 24 + R * Math.sin(a)]
  })
  let d = `M${f(p[0][0])} ${f(p[0][1])}`
  for (let i = 1; i <= n; i++) { const q = p[i % n]; d += `A8 8 0 0 1 ${f(q[0])} ${f(q[1])}` }
  return `${d}z`
})()
const sun = (() => {
  let d = ''
  for (let i = 0; i < 8; i++) {
    const a = (i * 45) * Math.PI / 180
    d += `M${f(24 + 14 * Math.cos(a))} ${f(24 + 14 * Math.sin(a))}L${f(24 + 19 * Math.cos(a))} ${f(24 + 19 * Math.sin(a))}`
  }
  return d
})()

const dot = (x, y, r = 1.3) => `<circle cx="${x}" cy="${y}" r="${r}" fill="CURRENT" stroke="none"/>`
const ICONS = {
  bulle: `<path d="M8 8h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H25l-9 8v-8H8a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z"/><path d="M12 17h24M12 25h15"/>`,
  coeur: `<path d="M24 41C10 31 6 24 6 17a9 9 0 0 1 18-3 9 9 0 0 1 18 3c0 7-4 14-18 24z"/>`,
  etoile: `<path d="${star}"/>`,
  appareil: `<path d="M6 15h8l3-5h14l3 5h8a2 2 0 0 1 2 2v20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V17a2 2 0 0 1 2-2z"/><circle cx="24" cy="26" r="7"/>${dot(38, 21)}`,
  telephone: `<rect x="13" y="3" width="22" height="42" rx="5"/><path d="M21 8h6"/><path d="M19 19h10v8h-5l-3 3v-3h-2z"/><circle cx="24" cy="39" r="1.6"/>`,
  sourire: `<circle cx="24" cy="24" r="19"/>${dot(17, 20, 1.6)}${dot(31, 20, 1.6)}<path d="M15 28c3 7 15 7 18 0"/>`,
  note: `<path d="M18 36V10l22-5v26"/><circle cx="13" cy="36" r="5"/><circle cx="35" cy="31" r="5"/>`,
  velo: `<circle cx="10" cy="32" r="8"/><circle cx="38" cy="32" r="8"/><path d="M10 32L19 17H32L38 32M19 17L24 32L32 17M16 14h7M32 17l-3-5h6"/>`,
  tasse: `<path d="M8 20h24v12a8 8 0 0 1-8 8h-8a8 8 0 0 1-8-8z"/><path d="M32 24h3a5 5 0 0 1 0 10h-3"/><path d="M14 14c-2-2 2-3 0-6M20 14c-2-2 2-3 0-6M26 14c-2-2 2-3 0-6"/>`,
  avion: `<path d="M44 4L4 21l15 7 7 16z"/><path d="M19 28L44 4"/>`,
  cloche: `<path d="M24 4v3M12 34c3-4 3-8 3-14a9 9 0 0 1 18 0c0 6 0 10 3 14zM20 39a4 4 0 0 0 8 0"/>`,
  enveloppe: `<rect x="4" y="9" width="40" height="30" rx="3"/><path d="M5 11l19 15 19-15"/>`,
  crayon: `<path d="M7 41l2-9L33 8l7 7-24 24z"/><path d="M28 13l7 7M9 32l7 7"/>`,
  horloge: `<circle cx="24" cy="24" r="19"/><path d="M24 11v13l9 5"/>`,
  repere: `<path d="M24 45C14 32 10 26 10 18a14 14 0 0 1 28 0c0 8-4 14-14 27z"/><circle cx="24" cy="18" r="5"/>`,
  nuage: `<path d="M14 37a9 9 0 0 1-1-18 12 12 0 0 1 23 3 7.5 7.5 0 0 1 0 15z"/>`,
  eclair: `<path d="M28 3L10 27h13l-3 18 18-25H25z"/>`,
  ballon: `<ellipse cx="24" cy="18" rx="12" ry="15"/><path d="M24 33l-3 4h6zM24 37c-5 3 5 5 0 9"/>`,
  casque: `<path d="M8 30v-6a16 16 0 0 1 32 0v6"/><rect x="6" y="28" width="9" height="14" rx="3"/><rect x="33" y="28" width="9" height="14" rx="3"/>`,
  fleur: `<path d="${flower}"/><circle cx="24" cy="24" r="4"/>`,
  lunettes: `<path d="M3 19h19v8a8 8 0 0 1-8 8h-3a8 8 0 0 1-8-8zM26 19h19v8a8 8 0 0 1-8 8h-3a8 8 0 0 1-8-8z"/><path d="M22 23c2-2 2-2 4 0M3 19L1 14M45 19l2-5"/>`,
  glace: `<path d="M13 26L24 46 35 26"/><path d="M18 33l9 9M30 33l-8 9M11 26c0-8 5-13 13-13s13 5 13 13c-2 3-5 3-6.5 0-1.5 3-5 3-6.5 0-1.5 3-5 3-6.5 0-1.5 3-4 3-6.5 0z"/><path d="M26 6c1 3 3 4 5 4"/>`,
  fusee: `<path d="M24 3c9 7 10 18 8 28H16C14 21 15 10 24 3z"/><circle cx="24" cy="18" r="4"/><path d="M16 30l-7 9 9-3M32 30l7 9-9-3M20 36c0 5 4 9 4 9s4-4 4-9"/>`,
  lune: `<path d="M30 5A19 19 0 1 0 43 30A15 15 0 0 1 30 5z"/>`,
  micro: `<rect x="17" y="3" width="14" height="25" rx="7"/><path d="M9 22a15 15 0 0 0 30 0M24 37v8M16 45h16"/>`,
  video: `<rect x="3" y="12" width="30" height="24" rx="4"/><path d="M33 21l12-7v20l-12-7"/>`,
  calendrier: `<rect x="5" y="9" width="38" height="34" rx="4"/><path d="M5 19h38M15 4v10M33 4v10M14 27h2M23 27h2M32 27h2M14 35h2M23 35h2"/>`,
  coches: `<path d="M3 26l8 8 17-19M17 33l3 3L44 12"/>`,
  parapluie: `<path d="M3 25A21 20 0 0 1 45 25c-3.5-3-7-3-10.5 0-3.5-3-7-3-10.5 0-3.5-3-7-3-10.5 0-3.5-3-7-3-10.5 0z"/><path d="M24 5V3M24 25v14a4 4 0 0 1-8 0"/>`,
  voiture: `<path d="M4 33v-9l5-10h30l5 10v9z"/><path d="M9 24h30"/><circle cx="13" cy="35" r="4.5"/><circle cx="35" cy="35" r="4.5"/>`,
  pousse: `<path d="M24 45V24M24 30C12 30 7 22 7 13c11 0 17 5 17 17M24 25c0-10 6-15 17-15 0 10-6 15-17 15"/>`,
  salut: `<rect x="3" y="6" width="42" height="29" rx="5"/><path d="M15 35v9l9-9"/><path d="M14 14v14M14 21h9M23 14v14M31 20v8M31 14.5v.5"/>`,
  photo: `<rect x="3" y="7" width="42" height="34" rx="4"/><path d="M3 34l13-13 10 10 6-6 13 13"/><circle cx="33" cy="18" r="3.5"/>`,
  manette: `<path d="M12 13h24a10 10 0 0 1 10 10l1 9a5 5 0 0 1-9 3l-4-6H14l-4 6a5 5 0 0 1-9-3l1-9a10 10 0 0 1 10-10z"/><path d="M14 19v7M10.5 22.5h7"/><circle cx="33" cy="20.5" r="1.6"/><circle cx="37.5" cy="25" r="1.6"/>`,
  etincelle: `<path d="M24 3c1 11 6 17 18 19-12 2-17 8-18 19-1-11-6-17-18-19 12-2 17-8 18-19z"/>`,
  pouce: `<path d="M4 21h9v22H4zM13 23l8-17c4 0 6 3 5 7l-1 6h14a4 4 0 0 1 4 5l-3 14a4 4 0 0 1-4 3H13"/>`,
  chat: `<path d="M9 21V7l9 7a17 12 0 0 1 12 0l9-7v14"/><ellipse cx="24" cy="29" rx="17" ry="14"/>${dot(18, 27, 1.6)}${dot(30, 27, 1.6)}<path d="M22 32h4l-2 2.5zM2 27h8M3 33l7-2M46 27h-8M45 33l-7-2"/>`,
  poisson: `<path d="M4 24c8-13 22-13 31 0-9 13-23 13-31 0z"/><path d="M35 24l9-9v18z"/>${dot(13, 22, 1.5)}`,
  burger: `<path d="M5 22a19 14 0 0 1 38 0z"/><path d="M4 28c3 4 6 4 9 0s6 4 9 0 6 4 9 0 6 4 9 0M5 35h38v2a6 6 0 0 1-6 6H11a6 6 0 0 1-6-6z"/>`,
  beignet: `<circle cx="24" cy="24" r="19"/><circle cx="24" cy="24" r="6"/><path d="M13 14l3 2M34 12l-3 3M10 27l3-1M35 33l-3-2M24 7v3M20 37l1-3M37 22l-3 1"/>`,
  cadeau: `<rect x="5" y="17" width="38" height="10" rx="2"/><path d="M8 27h32v15a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2zM24 17v27M24 17c-7 0-11-3-9-7s9-1 9 7c0-8 7-11 9-7s-2 7-9 7"/>`,
  globe: `<circle cx="24" cy="24" r="19"/><ellipse cx="24" cy="24" rx="8" ry="19"/><path d="M5 24h38M8 14h32M8 34h32"/>`,
  diamant: `<path d="M14 7h20l10 12-20 25L4 19z"/><path d="M4 19h40M19 19l5 25 5-25M14 7l5 12M34 7l-5 12"/>`,
  patte: `<path d="M24 43c-8 0-13-4-13-9s6-9 13-9 13 4 13 9-5 9-13 9z"/><ellipse cx="9" cy="22" rx="4" ry="5.5"/><ellipse cx="19" cy="12" rx="4" ry="5.5"/><ellipse cx="29" cy="12" rx="4" ry="5.5"/><ellipse cx="39" cy="22" rx="4" ry="5.5"/>`,
  soleil: `<circle cx="24" cy="24" r="8"/><path d="${sun}"/>`,
  loupe: `<circle cx="20" cy="20" r="14"/><path d="M30 30l14 14"/>`,
  cadenas: `<rect x="7" y="21" width="34" height="23" rx="4"/><path d="M14 21v-6a10 10 0 0 1 20 0v6"/><circle cx="24" cy="32" r="3"/>`,
  trophee: `<path d="M14 5h20v13a10 10 0 0 1-20 0zM14 9H6c0 7 3 10 8 11M34 9h8c0 7-3 10-8 11M24 28v8M15 44h18M18 36h12v8H18z"/>`,
  livre: `<path d="M24 11c-6-5-14-5-20-3v32c6-2 14-2 20 3 6-5 14-5 20-3V8c-6-2-14-2-20 3zM24 11v32"/>`,
  haut_parleur: `<path d="M5 18h8l11-9v30l-11-9H5zM32 17c3 4 3 10 0 14M38 11c6 8 6 18 0 26"/>`,
  ordinateur: `<rect x="6" y="9" width="36" height="25" rx="3"/><path d="M2 40h44l-3 -6H5zM20 38h8"/>`,
}

// ---------------------------------------------------------------- remplissage (petites formes)
const FILL = {
  point: (r = 1.6) => `<circle r="${r}" fill="CURRENT" stroke="none"/>`,
  rond: (r = 3.4) => `<circle r="${r}"/>`,
  plus: (s = 3.6) => `<path d="M${-s} 0H${s}M0 ${-s}V${s}"/>`,
  croix: (s = 3) => `<path d="M${-s} ${-s}L${s} ${s}M${s} ${-s}L${-s} ${s}"/>`,
  mini_etoile: () => `<path d="${`M${pts(5, 5.4, 2.4).join('L')}z`.replace(/(\d+\.?\d*) (\d+\.?\d*)/g, (_, x, y) => `${f(+x - 24)} ${f(+y - 24)}`)}"/>`,
  etincelle: () => `<path d="M0 -6C.8 -2 2 -.8 6 0 2 .8.8 2 0 6-.8 2-2 .8-6 0-2-.8-.8-2 0-6z"/>`,
  mini_coeur: () => `<path d="M0 5C-6 1-7-2-6-4a3 3 0 0 1 6 0 3 3 0 0 1 6 0C7-2 6 1 0 5z"/>`,
  tiret: (s = 4) => `<path d="M${-s} 0H${s}" />`,
  vague: () => `<path d="M-6 0c1.5-3 3-3 4.5 0s3 3 4.5 0 3-3 4.5 0"/>`,
  anneau: () => `<circle r="2.2"/>`,
}
const FILL_RADIUS = { point: 2, rond: 4, plus: 5, croix: 4.5, mini_etoile: 6, etincelle: 7, mini_coeur: 7, tiret: 5, vague: 8, anneau: 3 }

// ---------------------------------------------------------------- composition de la tuile « motifs »
function doodleTile({ size, cell, seed, stroke, fillCount }) {
  const rand = rng(seed)
  const names = Object.keys(ICONS).sort(() => rand() - 0.5)
  const cols = Math.round(size / cell)
  const placed = [] // { x, y, r }
  const out = []
  const wrapDelta = (a, b) => { const d = Math.abs(a - b); return Math.min(d, size - d) }
  const dist = (a, b) => Math.hypot(wrapDelta(a.x, b.x), wrapDelta(a.y, b.y))

  const emit = (inner, x, y, rot, sc, r) => {
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = x + ox, py = y + oy
        if (px < -r || px > size + r || py < -r || py > size + r) continue
        out.push(`<g transform="translate(${f(px)} ${f(py)}) rotate(${f(rot)}) scale(${f(sc)})">${inner}</g>`)
      }
    }
  }

  let k = 0
  for (let j = 0; j < cols; j++) {
    for (let i = 0; i < cols; i++) {
      const name = names[k++ % names.length]
      const sc = 1.12 + rand() * 0.38
      const rot = (rand() - 0.5) * 60
      // quinconce léger : une ligne sur deux est décalée d'un demi-pas
      const x = (i + 0.5 + (j % 2 ? 0.5 : 0)) * cell + (rand() - 0.5) * cell * 0.16
      const y = (j + 0.5) * cell + (rand() - 0.5) * cell * 0.16
      const r = 24 * sc * 1.12
      placed.push({ x: ((x % size) + size) % size, y: ((y % size) + size) % size, r })
      // l'icône est centrée sur sa boîte 48 × 48
      emit(`<g transform="translate(-24 -24)">${ICONS[name].replaceAll('CURRENT', 'currentColor')}</g>`, ((x % size) + size) % size, ((y % size) + size) % size, rot, sc, r)
    }
  }

  const kinds = ['point', 'point', 'rond', 'plus', 'croix', 'mini_etoile', 'etincelle', 'mini_coeur', 'anneau']
  let tries = 0, made = 0
  while (made < fillCount && tries < fillCount * 60) {
    tries++
    const kind = kinds[Math.floor(rand() * kinds.length)]
    const c = { x: rand() * size, y: rand() * size, r: FILL_RADIUS[kind] }
    if (placed.some(p => dist(p, c) < p.r + c.r + 4)) continue
    placed.push(c)
    made++
    const sc = 1.1 + rand() * 0.6
    emit(FILL[kind]().replaceAll('CURRENT', 'currentColor'), c.x, c.y, (rand() - 0.5) * 90, sc, c.r * sc)
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" color="#000">${out.join('')}</svg>\n`
}

// ---------------------------------------------------------------- tuile « scintillements » : très clairsemée, animée par l'application
function glintTile({ size, seed, count }) {
  const rand = rng(seed)
  const placed = []
  const out = []
  const kinds = ['etincelle', 'point', 'plus', 'rond', 'mini_etoile', 'anneau']
  const wrap = (a, b) => { const d = Math.abs(a - b); return Math.min(d, size - d) }
  let tries = 0, n = 0
  while (n < count && tries < count * 80) {
    tries++
    const kind = kinds[Math.floor(rand() * kinds.length)]
    const c = { x: rand() * size, y: rand() * size, r: 12 }
    if (placed.some(p => Math.hypot(wrap(p.x, c.x), wrap(p.y, c.y)) < 70)) continue
    placed.push(c); n++
    const sc = 1.1 + rand() * 1.1
        for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const px = c.x + ox, py = c.y + oy
      if (px < -14 || px > size + 14 || py < -14 || py > size + 14) continue
      out.push(`<g transform="translate(${f(px)} ${f(py)}) scale(${f(sc)})">${FILL[kind]().replaceAll('CURRENT', 'currentColor')}</g>`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" color="#000">${out.join('')}</svg>\n`
}

writeFileSync(join(OUT, 'chat-doodle.svg'), doodleTile({ size: 672, cell: 112, seed: 20260522, stroke: 1.5, fillCount: 120 }))
writeFileSync(join(OUT, 'chat-glints.svg'), glintTile({ size: 480, seed: 77, count: 14 }))
console.log('Fonds générés dans', OUT, `(${Object.keys(ICONS).length} pictogrammes)`)
