// Test de fumée d'un déploiement : node scripts/smoke.mjs <url>
// Variable facultative : VERCEL_AUTOMATION_BYPASS_SECRET (déploiements protégés par Vercel).
const base = process.argv[2]?.replace(/\/+$/, '')
if (!base) {
  console.error('usage : node scripts/smoke.mjs <url>')
  process.exit(2)
}
const headers = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  ? { 'x-vercel-protection-bypass': process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
  : {}

const checks = [
  // L'interface est servie.
  { path: '/', status: 200, test: t => /<div id="__nuxt"/.test(t) },
  // La fonction répond ET joint la base avec le rôle applicatif.
  { path: '/api/health', status: 200, test: t => JSON.parse(t).ok === true },
  // Une route protégée refuse l'accès anonyme (l'authentification est active).
  { path: '/api/auth/me', status: 401 },
  // Le cron refuse un appel sans secret (la route existe et le secret est configuré côté serveur).
  { path: '/api/cron/meeting-reminders', status: 401 },
  // En-têtes de sécurité présents.
  { path: '/', header: ['strict-transport-security', /max-age=/] },
]

async function once({ path, status, test, header }) {
  const r = await fetch(base + path, { headers, redirect: 'manual', signal: AbortSignal.timeout(15000) })
  if (status && r.status !== status) throw new Error(`HTTP ${r.status} (attendu ${status})`)
  if (header && !header[1].test(r.headers.get(header[0]) ?? '')) throw new Error(`en-tête ${header[0]} absent ou inattendu`)
  if (test && !test(await r.text())) throw new Error('contenu inattendu')
}

let failed = 0
for (const c of checks) {
  let err
  // Démarrage à froid d'une fonction ou propagation : jusqu'à 6 essais espacés de 5 s.
  for (let i = 0; i < 6; i++) {
    try { await once(c); err = null; break } catch (e) { err = e; await new Promise(r => setTimeout(r, 5000)) }
  }
  console.log(`${err ? 'ÉCHEC' : 'ok   '} ${c.path}${c.header ? ` [${c.header[0]}]` : ''}${err ? ` : ${err.message}` : ''}`)
  if (err) failed++
}
process.exit(failed ? 1 : 0)
