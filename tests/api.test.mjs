// Tests d'intégration : serveur réellement démarré (BASE_URL) + base réelle (NUXT_DATABASE_URL, rôle applicatif).
// Lancement : npm run build && (node .output/server/index.mjs &) && npm test
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const ORIGIN = new URL(BASE).origin
const run = Date.now().toString(36)

// Les e-mails partent réellement par SMTP vers Mailpit ; les tests les relisent via son API.
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const wait = ms => new Promise(r => setTimeout(r, ms))
async function inbox(to, subject, { min = 1, timeout = 8000 } = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const r = await fetch(`${MAILPIT}/api/v1/search?limit=50&query=${encodeURIComponent(`to:"${to}"`)}`).then(r => r.json())
    const list = (r.messages ?? []).filter(m => !subject || subject.test(m.Subject))
    if (list.length >= min || Date.now() > end) return list
    await wait(150)
  }
}
async function mailText(id) {
  return (await fetch(`${MAILPIT}/api/v1/message/${id}`).then(r => r.json())).Text
}
async function lastCode(to, min = 1) {
  const [m] = await inbox(to, /code de vérification/, { min })
  assert.ok(m, `aucun code reçu par ${to}`)
  return /^(\d{6}) /.exec(m.Subject)[1]
}

class Client {
  jar = {}
  get cookie() { return this.jar.zk_session ? `zk_session=${this.jar.zk_session}` + (this.jar.zk_device ? `; zk_device=${this.jar.zk_device}` : '') : (this.jar.zk_device ? `zk_device=${this.jar.zk_device}` : '') }
  set cookie(v) { const m = /zk_session=([^;]*)/.exec(v ?? ''); this.jar.zk_session = m?.[1] ?? '' }
  async req(method, path, body, headers = {}) {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: this.cookie, 'user-agent': 'zaleko-tests', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const set = res.headers.getSetCookie?.() ?? []
    for (const c of set) {
      const [pair] = c.split(';')
      const i = pair.indexOf('=')
      const k = pair.slice(0, i)
      if (k === 'zk_session' || k === 'zk_device') this.jar[k] = pair.slice(i + 1)
    }
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { json = text }
    return { status: res.status, body: json }
  }
  get(p) { return this.req('GET', p) }
  post(p, b) { return this.req('POST', p, b ?? {}) }
}

const strongPassword = () => `Tamarin-${randomUUID().slice(0, 8)}-Lagune!`
const LOCAL_IPS = ['127.0.0.1', '::1', '::ffff:127.0.0.1']

async function register(name, { verify = true } = {}) {
  const c = new Client()
  c.email = `${name}.${run}@test.zaleko.local`
  c.password = strongPassword()
  c.name = `${name} Test`
  const r = await c.post('/api/auth/register', { email: c.email, displayName: c.name, password: c.password })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  if (verify) {
    const v = await c.post('/api/auth/verify', { code: await lastCode(c.email) })
    assert.equal(v.status, 200, JSON.stringify(v.body))
  }
  const me = await c.get('/api/auth/me')
  c.id = me.body.user.id
  c.personalOrg = me.body.orgs[0].id
  return c
}

let A, B, C, orgId, convId
const resetRegisterLimit = () => sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ANY(${LOCAL_IPS})`
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })
after(async () => {
  // Nettoyage : ne pas épuiser les limites pour les essais manuels suivants.
  await sql`DELETE FROM auth_attempts WHERE email LIKE '%@test.zaleko.local' OR (kind = 'register' AND ip = ANY(${LOCAL_IPS}))`
  await sql.end()
})

before(async () => {
  await sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ANY(${LOCAL_IPS})`
  A = await register('awa')
  B = await register('bello')
  C = await register('chantal')
})

describe('authentification', () => {
  test('mot de passe faux => 401, message générique', async () => {
    const r = await new Client().post('/api/auth/login', { email: A.email, password: 'faux-mot-de-passe' })
    assert.equal(r.status, 401)
  })

  test('limitation : 5 échecs puis 429 avec Retry-After', async () => {
    const email = `inconnu.${run}@test.zaleko.local`
    const c = new Client()
    for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/auth/login', { email, password: 'x' })).status, 401)
    const res = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ email, password: 'x' }) })
    assert.equal(res.status, 429)
    const wait = Number(res.headers.get('retry-after'))
    assert.ok(wait > 0 && wait <= 900, `Retry-After = ${wait}`)
    assert.equal((await res.json()).data.retryAfter, wait)
  })

  test('une connexion réussie remet le compteur d\'échecs à zéro', async () => {
    const c = new Client()
    for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/auth/login', { email: B.email, password: 'faux' })).status, 401)
    assert.equal((await c.post('/api/auth/login', { email: B.email, password: B.password })).status, 200)
    for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/auth/login', { email: B.email, password: 'faux' })).status, 401)
  })

  test('e-mail normalisé (majuscules, espaces)', async () => {
    const r = await new Client().post('/api/auth/login', { email: `  ${A.email.toUpperCase()} `, password: A.password })
    assert.equal(r.status, 200)
    assert.equal(r.body.displayName, 'awa Test')
  })

  test('« rester connecté » : cookie persistant ; sinon cookie de session', async () => {
    const cookieOf = async (remember) => {
      const res = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ email: A.email, password: A.password, remember }) })
      return res.headers.getSetCookie().find(c => c.startsWith('zk_session='))
    }
    assert.match(await cookieOf(true), /Max-Age=2592000/i)
    const session = await cookieOf(false)
    assert.doesNotMatch(session, /Max-Age|Expires/i)
    assert.match(session, /HttpOnly/i)
    assert.match(session, /SameSite=Lax/i)
  })

  test('sans cookie => 401', async () => {
    assert.equal((await new Client().get('/api/auth/me')).status, 401)
  })

  test('mot de passe stocké en scrypt, jeton stocké haché', async () => {
    const [u] = await sql`SELECT password_hash FROM users WHERE id = ${A.id}`
    assert.match(u.password_hash, /^scrypt\$/)
    const token = A.jar.zk_session
    const hash = createHash('sha256').update(token).digest()
    const rows = await sql`SELECT length(token_hash) AS len FROM sessions WHERE token_hash = ${hash}`
    assert.equal(rows.length, 1) // retrouvé uniquement via son empreinte SHA-256
    assert.equal(rows[0].len, 32)
  })
})

describe('CSRF', () => {
  test('POST sans en-tête Origin => 403', async () => {
    const r = await A.req('POST', '/api/orgs', { name: 'x' }, { origin: '' })
    assert.equal(r.status, 403)
  })
  test('POST depuis une origine étrangère => 403', async () => {
    const r = await A.req('POST', '/api/orgs', { name: 'x' }, { origin: 'https://evil.example' })
    assert.equal(r.status, 403)
  })
})

describe('organisations et conversations', () => {
  test('A crée une organisation et ajoute B', async () => {
    const r = await A.post('/api/orgs', { name: `Équipe ${run}` })
    assert.equal(r.status, 201)
    orgId = r.body.id
    assert.equal((await A.post(`/api/orgs/${orgId}/members`, { email: B.email })).status, 201)
    assert.equal((await A.post(`/api/orgs/${orgId}/members`, { email: B.email })).status, 409)
  })

  test('B (membre simple) ne peut pas ajouter de membre => 403', async () => {
    assert.equal((await B.post(`/api/orgs/${orgId}/members`, { email: C.email })).status, 403)
  })

  test('message direct : création puis réutilisation de la même conversation', async () => {
    const r1 = await A.post(`/api/orgs/${orgId}/conversations`, { kind: 'direct', userId: B.id })
    assert.equal(r1.status, 201)
    convId = r1.body.id
    const r2 = await B.post(`/api/orgs/${orgId}/conversations`, { kind: 'direct', userId: A.id })
    assert.equal(r2.status, 200)
    assert.equal(r2.body.id, convId)
  })

  test('impossible d\'inclure un non-membre (C) => 400', async () => {
    const r = await A.post(`/api/orgs/${orgId}/conversations`, { kind: 'direct', userId: C.id })
    assert.equal(r.status, 400)
  })
})

describe('messages : idempotence et ordre', () => {
  test('renvoi du même clientMsgId => même message, pas de doublon', async () => {
    const clientMsgId = randomUUID()
    const r1 = await A.post(`/api/orgs/${orgId}/conversations/${convId}/messages`, { clientMsgId, body: 'Bonjour Bello' })
    assert.equal(r1.status, 201)
    const r2 = await A.post(`/api/orgs/${orgId}/conversations/${convId}/messages`, { clientMsgId, body: 'Bonjour Bello' })
    assert.equal(r2.status, 200)
    assert.equal(r2.body.duplicate, true)
    assert.equal(r2.body.message.seq, r1.body.message.seq)
    const [{ n }] = await sql.begin(async tx => {
      await tx`SELECT set_config('app.org_id', ${orgId}, true)`
      return tx`SELECT count(*)::int AS n FROM messages WHERE client_msg_id = ${clientMsgId}`
    })
    assert.equal(n, 1)
  })

  test('40 envois concurrents (2 expéditeurs, dont 10 rejoués) => seq contigus, sans trou ni doublon', async () => {
    const ids = Array.from({ length: 30 }, () => randomUUID())
    const sends = ids.map((id, i) => (i % 2 ? A : B).post(`/api/orgs/${orgId}/conversations/${convId}/messages`, { clientMsgId: id, body: `m${i}` }))
    const replays = ids.slice(0, 10).map((id, i) => (i % 2 ? A : B).post(`/api/orgs/${orgId}/conversations/${convId}/messages`, { clientMsgId: id, body: `m${i}` }))
    const res = await Promise.all([...sends, ...replays])
    for (const r of res) assert.ok([200, 201].includes(r.status), JSON.stringify(r.body))
    const page = await B.get(`/api/orgs/${orgId}/conversations/${convId}/messages?after=0&limit=200`)
    const seqs = page.body.messages.map(m => m.seq)
    assert.equal(seqs.length, 31)
    assert.deepEqual(seqs, Array.from({ length: 31 }, (_, i) => i + 1))
    assert.equal(page.body.lastSeq, 31)
  })

  test('pagination : before et after cohérents', async () => {
    const older = await A.get(`/api/orgs/${orgId}/conversations/${convId}/messages?before=11&limit=5`)
    assert.deepEqual(older.body.messages.map(m => m.seq), [6, 7, 8, 9, 10])
    assert.equal(older.body.hasMore, true)
    const newer = await A.get(`/api/orgs/${orgId}/conversations/${convId}/messages?after=28`)
    assert.deepEqual(newer.body.messages.map(m => m.seq), [29, 30, 31])
  })

  test('marqueur de lecture : borné et ne recule pas', async () => {
    assert.equal((await B.post(`/api/orgs/${orgId}/conversations/${convId}/read`, { seq: 9999 })).body.lastReadSeq, 31)
    assert.equal((await B.post(`/api/orgs/${orgId}/conversations/${convId}/read`, { seq: 3 })).body.lastReadSeq, 31)
  })
})

describe('isolation entre organisations', () => {
  test('C (hors organisation) => 404 sur l\'organisation de A', async () => {
    assert.equal((await C.get(`/api/orgs/${orgId}/conversations`)).status, 404)
    assert.equal((await C.get(`/api/orgs/${orgId}/conversations/${convId}/messages`)).status, 404)
    assert.equal((await C.post(`/api/orgs/${orgId}/conversations/${convId}/messages`, { clientMsgId: randomUUID(), body: 'intrusion' })).status, 404)
  })

  test('C cible la conversation de A via SA propre organisation => 404 (invisible par RLS)', async () => {
    assert.equal((await C.get(`/api/orgs/${C.personalOrg}/conversations/${convId}/messages`)).status, 404)
    assert.equal((await C.post(`/api/orgs/${C.personalOrg}/conversations/${convId}/messages`, { clientMsgId: randomUUID(), body: 'intrusion' })).status, 404)
  })

  test('base : rôle applicatif sans contexte => aucune ligne visible', async () => {
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM messages`
    assert.equal(n, 0)
  })

  test('base : contexte d\'une autre organisation => aucune ligne de A', async () => {
    const [{ n }] = await sql.begin(async tx => {
      await tx`SELECT set_config('app.org_id', ${C.personalOrg}, true)`
      return tx`SELECT count(*)::int AS n FROM messages WHERE conversation_id = ${convId}`
    })
    assert.equal(n, 0)
  })

  test('base : insertion forcée dans une autre organisation refusée', async () => {
    await assert.rejects(sql.begin(async tx => {
      await tx`SELECT set_config('app.org_id', ${C.personalOrg}, true)`
      await tx`INSERT INTO messages (org_id, conversation_id, seq, sender_id, client_msg_id, body)
               VALUES (${orgId}, ${convId}, 9999, ${A.id}, ${randomUUID()}, 'x')`
    }), /row-level security|violates/)
  })

  test('base : le contexte ne fuit pas après la transaction', async () => {
    await sql.begin(tx => tx`SELECT set_config('app.org_id', ${orgId}, true)`)
    const [{ v }] = await sql`SELECT coalesce(current_setting('app.org_id', true), '') AS v`
    assert.equal(v, '')
  })
})

describe('appareils (sessions)', () => {
  test('révocation d\'un autre appareil : effet immédiat', async () => {
    const other = new Client()
    assert.equal((await other.post('/api/auth/login', { email: A.email, password: A.password })).status, 200)
    const list = await A.get('/api/auth/sessions')
    const target = list.body.find(s => !s.current)
    assert.ok(target)
    assert.equal((await A.req('DELETE', `/api/auth/sessions/${target.id}`)).status, 200)
    assert.equal((await other.get('/api/auth/me')).status, 401)
    assert.equal((await A.get('/api/auth/me')).status, 200)
  })

  test('déconnexion : le jeton n\'est plus accepté', async () => {
    const saved = C.cookie
    assert.equal((await C.post('/api/auth/logout')).status, 200)
    const replay = new Client()
    replay.cookie = saved
    assert.equal((await replay.get('/api/auth/me')).status, 401)
  })
})

describe('inscription : politique et protections', () => {
  const reg = (body) => new Client().post('/api/auth/register', { displayName: 'Essai Politique', email: `pol.${randomUUID().slice(0, 8)}@test.zaleko.local`, ...body })

  test('mot de passe trop court => 400 sur le champ password', async () => {
    const r = await reg({ password: 'Ab1!xyz' })
    assert.equal(r.status, 400)
    assert.equal(r.body.data.field, 'password')
  })
  test('mot de passe courant (azerty1234) => 400', async () => {
    const r = await reg({ password: 'azerty1234' })
    assert.equal(r.status, 400)
    assert.equal(r.body.data.field, 'password')
  })
  test('mot de passe contenant le nom => 400', async () => {
    const r = await reg({ displayName: 'Mbarga Essomba', password: 'Mbarga-Tamarin-9921' })
    assert.equal(r.status, 400)
    assert.match(r.body.data.message, /nom|e-mail/i)
  })
  test('champ piège rempli (robot) => refus', async () => {
    const r = await reg({ password: strongPassword(), website: 'http://spam.example' })
    assert.equal(r.status, 400)
  })
  test('mot de passe présent dans des fuites publiques => 400 (HIBP)', async (t) => {
    const reachable = await fetch('https://api.pwnedpasswords.com/range/21BD1', { signal: AbortSignal.timeout(3000) }).then(r => r.ok).catch(() => false)
    if (!reachable) return t.skip('HIBP injoignable depuis cette machine')
    const r = await reg({ password: 'correcthorsebatterystaple' })
    assert.equal(r.status, 400)
    assert.match(r.body.data.message, /fuites/)
  })
  test('en-têtes de sécurité présents', async () => {
    const res = await fetch(BASE + '/connexion')
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    const ok = await fetch(BASE + '/api/auth/logout', { method: 'POST', headers: { origin: ORIGIN } })
    assert.equal(ok.headers.get('cache-control'), 'no-store')
    const err = await fetch(BASE + '/api/auth/me')
    assert.match(err.headers.get('cache-control') ?? '', /no-store|no-cache/)
  })
  test('limite d\'inscriptions par IP => 429 avec Retry-After', async () => {
    let limited = null
    for (let i = 0; i < 15 && !limited; i++) {
      const res = await fetch(BASE + '/api/auth/register', {
        method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ displayName: 'Lot Essai', email: `lot.${run}.${i}@test.zaleko.local`, password: strongPassword() }),
      })
      if (res.status === 429) limited = { i, wait: Number(res.headers.get('retry-after')) }
      else assert.equal(res.status, 201)
    }
    assert.ok(limited, 'aucune limitation après 15 inscriptions')
    assert.ok(limited.wait > 0 && limited.wait <= 3600)
  })
})

describe('e-mails : vérification de l\'adresse', () => {
  before(resetRegisterLimit) // le test de limite d'inscription a épuisé le quota de l'IP locale
  let U
  before(async () => { U = await register('ulrich', { verify: false }) })

  test('l\'inscription envoie réellement un code (Mailpit) en texte et HTML', async () => {
    const [m] = await inbox(U.email, /code de vérification/)
    assert.ok(m, 'e-mail de code non reçu')
    const text = await mailText(m.ID)
    assert.match(text, /\d{6}/)
    assert.match(text, /15 minutes/)
  })
  test('compte non vérifié : /me accessible, le reste refusé (403 EMAIL_UNVERIFIED)', async () => {
    const me = await U.get('/api/auth/me')
    assert.equal(me.status, 200)
    assert.equal(me.body.user.emailVerified, false)
    const r = await U.get(`/api/orgs/${me.body.orgs[0].id}/conversations`)
    assert.equal(r.status, 403)
    assert.equal(r.body.data.code, 'EMAIL_UNVERIFIED')
  })
  test('renvoi immédiat refusé : 429 + Retry-After', async () => {
    const r = await U.req('POST', '/api/auth/verify/send', {})
    assert.equal(r.status, 429)
    assert.ok(r.body.data.retryAfter > 0 && r.body.data.retryAfter <= 60)
  })
  test('code faux : 400 avec essais restants, puis le bon code valide le compte', async () => {
    const good = await lastCode(U.email)
    const bad = good === '000000' ? '111111' : '000000'
    const r = await U.post('/api/auth/verify', { code: bad })
    assert.equal(r.status, 400)
    assert.match(r.body.data.message, /Il vous reste 4 essais/)
    const ok = await U.post('/api/auth/verify', { code: good })
    assert.equal(ok.status, 200)
    assert.equal((await U.get('/api/auth/me')).body.user.emailVerified, true)
    const [row] = await sql`SELECT count(*)::int AS n FROM email_codes WHERE user_id = ${U.id} AND consumed_at IS NULL AND expires_at > now()`
    assert.equal(row?.n ?? 0, 0, 'le code utilisé doit être consommé')
  })
  test('e-mail de bienvenue envoyé après la vérification', async () => {
    assert.equal((await inbox(U.email, /Bienvenue/)).length, 1)
  })
  test('5 codes faux => code bloqué même si le 6e est juste', async () => {
    const V = await register('vanessa', { verify: false })
    const good = await lastCode(V.email)
    const bad = good === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) assert.equal((await V.post('/api/auth/verify', { code: bad })).status, 400)
    const r = await V.post('/api/auth/verify', { code: good })
    assert.equal(r.status, 400)
    assert.equal(r.body.data.reason, 'locked')
  })
  test('le code est stocké haché, jamais en clair', async () => {
    const rows = await sql`SELECT code_hash FROM email_codes WHERE user_id = ${U.id}`
    assert.ok(rows.length > 0)
    for (const r of rows) assert.doesNotMatch(String(r.code_hash), /^\d{6}$/)
  })
})

describe('e-mails : alerte de nouvelle connexion', () => {
  before(resetRegisterLimit) // le test de limite d'inscription a épuisé le quota de l'IP locale
  test('nouvel appareil => une alerte ; même appareil => aucune nouvelle alerte', async () => {
    const W = await register('william')
    assert.equal((await inbox(W.email, /Nouvelle connexion/, { timeout: 1500 })).length, 0, 'pas d\'alerte pour l\'appareil d\'inscription')
    const phone = new Client()
    assert.equal((await phone.post('/api/auth/login', { email: W.email, password: W.password })).status, 200)
    const alerts = await inbox(W.email, /Nouvelle connexion/)
    assert.equal(alerts.length, 1)
    assert.match(await mailText(alerts[0].ID), /reinitialisation|mot-de-passe-oublie|parametres/)
    assert.equal((await phone.post('/api/auth/logout')).status, 200)
    assert.equal((await phone.post('/api/auth/login', { email: W.email, password: W.password })).status, 200)
    await wait(1500)
    assert.equal((await inbox(W.email, /Nouvelle connexion/, { timeout: 0 })).length, 1, 'appareil connu : pas de seconde alerte')
  })
})

describe('e-mails : mot de passe oublié et changement', () => {
  before(resetRegisterLimit) // le test de limite d'inscription a épuisé le quota de l'IP locale
  test('adresse inconnue : même réponse 200, aucun e-mail', async () => {
    const ghost = `fantome.${run}@test.zaleko.local`
    const r = await new Client().post('/api/auth/password/forgot', { email: ghost })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { ok: true })
    assert.equal((await inbox(ghost, null, { timeout: 1500 })).length, 0)
  })

  test('réinitialisation : lien à usage unique, sessions fermées, confirmation envoyée', async () => {
    const R = await register('rose')
    const other = new Client()
    assert.equal((await other.post('/api/auth/login', { email: R.email, password: R.password })).status, 200)

    assert.equal((await new Client().post('/api/auth/password/forgot', { email: R.email.toUpperCase() })).status, 200)
    const [m] = await inbox(R.email, /Réinitialisation/)
    assert.ok(m, 'lien de réinitialisation non reçu')
    const text = await mailText(m.ID)
    const token = /#jeton=([A-Za-z0-9_-]+)/.exec(text)?.[1]
    assert.ok(token, 'le jeton doit être dans le fragment (#jeton=)')
    const [stored] = await sql`SELECT count(*)::int AS n FROM password_resets WHERE token_hash = ${createHash('sha256').update(token).digest()}`
    assert.equal(stored.n, 1, 'jeton retrouvé uniquement via son empreinte')

    const weak = await new Client().post('/api/auth/password/reset', { token, password: 'azerty1234' })
    assert.equal(weak.status, 400)
    assert.equal(weak.body.data.field, 'password')

    const fresh = strongPassword()
    const browser = new Client()
    const ok = await browser.post('/api/auth/password/reset', { token, password: fresh })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal((await browser.get('/api/auth/me')).status, 200, 'connecté après réinitialisation')
    assert.equal((await R.get('/api/auth/me')).status, 401, 'ancienne session fermée')
    assert.equal((await other.get('/api/auth/me')).status, 401, 'autre appareil fermé')

    const again = await new Client().post('/api/auth/password/reset', { token, password: strongPassword() })
    assert.equal(again.status, 400)
    assert.equal(again.body.data.field, 'token')

    assert.equal((await new Client().post('/api/auth/login', { email: R.email, password: R.password })).status, 401)
    assert.equal((await new Client().post('/api/auth/login', { email: R.email, password: fresh })).status, 200)
    assert.equal((await inbox(R.email, /a été modifié/)).length, 1)
  })

  test('jeton inventé => 400 sur token', async () => {
    const r = await new Client().post('/api/auth/password/reset', { token: 'x'.repeat(43), password: strongPassword() })
    assert.equal(r.status, 400)
    assert.equal(r.body.data.field, 'token')
  })

  test('changement : mot de passe actuel exigé, autres appareils fermés, e-mail envoyé', async () => {
    const P = await register('paul')
    const other = new Client()
    assert.equal((await other.post('/api/auth/login', { email: P.email, password: P.password })).status, 200)
    const wrong = await P.post('/api/auth/password/change', { current: 'pas-le-bon-mdp', password: strongPassword() })
    assert.equal(wrong.status, 400)
    assert.equal(wrong.body.data.field, 'current')
    const next = strongPassword()
    const ok = await P.post('/api/auth/password/change', { current: P.password, password: next })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.closedSessions, 1)
    assert.equal((await P.get('/api/auth/me')).status, 200, 'session courante conservée')
    assert.equal((await other.get('/api/auth/me')).status, 401)
    assert.equal((await inbox(P.email, /a été modifié/)).length, 1)
  })
})

describe('e-mails : ajout à une organisation', () => {
  before(resetRegisterLimit) // le test de limite d'inscription a épuisé le quota de l'IP locale
  test('le membre ajouté est prévenu par e-mail', async () => {
    const owner = await register('olive')
    const guest = await register('gaston')
    const org = await owner.post('/api/orgs', { name: `Cabinet ${run}` })
    assert.equal(org.status, 201, JSON.stringify(org.body))
    const r = await owner.post(`/api/orgs/${org.body.id}/members`, { email: guest.email, role: 'member' })
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body))
    const [m] = await inbox(guest.email, /vous a ajouté/)
    assert.ok(m)
    assert.match(m.Subject, new RegExp(`Cabinet ${run}`))
  })
})
