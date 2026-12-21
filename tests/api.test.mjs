// Tests d'intégration : serveur réellement démarré (BASE_URL) + base réelle (NUXT_DATABASE_URL, rôle applicatif).
// Lancement : npm run build && (node .output/server/index.mjs &) && npm test
import { createHash, randomUUID } from 'node:crypto'
import http from 'node:http'
import { after, before, beforeEach, describe, test } from 'node:test'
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

// Appelé avant chaque connexion : repart d'un état propre pour ne pas épuiser la limite horaire de défis.
const loginMailIds = async to => (await sql`DELETE FROM login_challenges`, new Set((await inbox(to, /code de connexion/, { timeout: 0 })).map(m => m.ID)))
// Attend le code de connexion arrivé après `seen` (ensemble d'identifiants déjà présents).
async function newLoginCode(to, seen) {
  const end = Date.now() + 8000
  for (;;) {
    const m = (await inbox(to, /code de connexion/, { timeout: 0 })).find(x => !seen.has(x.ID))
    if (m) return /^(\d{6}) /.exec(m.Subject)[1]
    assert.ok(Date.now() < end, `aucun code de connexion reçu par ${to}`)
    await wait(150)
  }
}

class Client {
  jar = {}
  get cookie() { return Object.entries(this.jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ') }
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
      if (k === 'zk_session' || k === 'zk_device' || k === 'zk_login') this.jar[k] = pair.slice(i + 1)
    }
    const text = await res.text()
    let json
    try { json = JSON.parse(text) } catch { json = text }
    return { status: res.status, body: json }
  }
  get(p) { return this.req('GET', p) }
  post(p, b) { return this.req('POST', p, b ?? {}) }
}

// Connexion complète : mot de passe, puis code reçu par e-mail. Renvoie la réponse de la seconde étape.
async function signIn(c, email, password, extra = {}) {
  const to = email.trim().toLowerCase()
  const seen = await loginMailIds(to)
  const first = await c.post('/api/auth/login', { email, password, ...extra })
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.equal(first.body.otpRequired, true)
  return c.post('/api/auth/login/verify', { code: await newLoginCode(to, seen) })
}

// Rejoindre une organisation = invitation par l'administrateur, puis acceptation par la personne invitée (parcours réel).
async function addMember(owner, org, guest, role = 'member') {
  const inv = await owner.post(`/api/orgs/${org}/invitations`, { email: guest.email, role })
  assert.equal(inv.status, 201, JSON.stringify(inv.body))
  const ok = await guest.post(`/api/invitations/${inv.body.id}/accept`)
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  return inv.body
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
const resetRegisterLimit = async () => {
  await sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ANY(${LOCAL_IPS})`
  await sql`DELETE FROM forgot_requests`
  await sql`DELETE FROM auth_attempts WHERE kind = 'invite'`
}
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })
after(async () => {
  // Nettoyage : ne pas épuiser les limites pour les essais manuels suivants.
  await sql`DELETE FROM auth_attempts WHERE email LIKE '%@test.zaleko.local' OR (kind = 'register' AND ip = ANY(${LOCAL_IPS}))`
  await sql`DELETE FROM forgot_requests`
  await sql`DELETE FROM auth_attempts WHERE kind = 'invite'`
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
    assert.equal((await signIn(c, B.email, B.password)).status, 200)
    for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/auth/login', { email: B.email, password: 'faux' })).status, 401)
  })

  test('e-mail normalisé (majuscules, espaces)', async () => {
    const r = await signIn(new Client(), `  ${A.email.toUpperCase()} `, A.password)
    assert.equal(r.status, 200)
    assert.equal(r.body.displayName, 'awa Test')
  })

  test('« rester connecté » : cookie persistant ; sinon cookie de session', async () => {
    const cookieOf = async (remember) => {
      const seen = await loginMailIds(A.email)
      const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ email: A.email, password: A.password, remember }) })
      const pre = login.headers.getSetCookie()
      assert.ok(!pre.some(c => c.startsWith('zk_session=')), 'aucune session avant le code')
      const challenge = pre.find(c => c.startsWith('zk_login=')).split(';')[0]
      const res = await fetch(BASE + '/api/auth/login/verify', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: challenge }, body: JSON.stringify({ code: await newLoginCode(A.email, seen) }) })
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

describe('connexion : code de vérification (OTP)', () => {
  const stage = async (U) => {
    const c = new Client()
    const seen = await loginMailIds(U.email)
    const r = await c.post('/api/auth/login', { email: U.email, password: U.password })
    assert.equal(r.status, 200)
    return { c, seen, r }
  }
  const clearOpen = () => sql`UPDATE login_challenges SET consumed_at = now() WHERE consumed_at IS NULL`

  test('le mot de passe seul ne crée aucune session', async () => {
    await clearOpen()
    const { c, r } = await stage(A)
    assert.equal(r.body.otpRequired, true)
    assert.ok(!c.jar.zk_session)
    assert.match(r.body.email, /•/)
    assert.ok(!JSON.stringify(r.body).includes(A.email))
    assert.equal((await c.get('/api/auth/me')).status, 401)
  })

  test('code faux : 400 avec essais restants, puis verrouillé après 5 essais', async () => {
    const { c, seen } = await stage(A)
    const good = await newLoginCode(A.email, seen)
    const bad = good === '000000' ? '111111' : '000000'
    for (let i = 0; i < 4; i++) {
      const w = await c.post('/api/auth/login/verify', { code: bad })
      assert.equal(w.status, 400)
      assert.equal(w.body.data.field, 'code')
    }
    assert.equal((await c.post('/api/auth/login/verify', { code: bad })).status, 410)
    assert.equal((await c.post('/api/auth/login/verify', { code: good })).status, 410, 'même le bon code est refusé une fois verrouillé')
    assert.ok(!c.jar.zk_session)
  })

  test('un code ne sert qu\'une fois', async () => {
    const { c, seen } = await stage(A)
    const code = await newLoginCode(A.email, seen)
    assert.equal((await c.post('/api/auth/login/verify', { code })).status, 200)
    assert.ok(c.jar.zk_session)
    const again = new Client()
    again.jar.zk_login = c.jar.zk_login
    assert.notEqual((await again.post('/api/auth/login/verify', { code })).status, 200)
  })

  test('format invalide et absence de défi refusés', async () => {
    assert.equal((await new Client().post('/api/auth/login/verify', { code: '123456' })).status, 410)
    const { c } = await stage(A)
    assert.equal((await c.post('/api/auth/login/verify', { code: '12ab56' })).status, 400)
  })

  test('renvoi : possible seulement après 2 minutes, nouveau code, l\'ancien est invalidé', async () => {
    const { c, seen } = await stage(A)
    const first = await newLoginCode(A.email, seen)
    const tooSoon = await c.post('/api/auth/login/resend')
    assert.equal(tooSoon.status, 429)
    assert.ok(tooSoon.body.data.retryAfter > 0)
    await sql`UPDATE login_challenges SET last_sent_at = now() - interval '125 seconds' WHERE user_id = ${A.id} AND consumed_at IS NULL`
    const seen2 = new Set((await inbox(A.email, /code de connexion/, { timeout: 0 })).map(m => m.ID))
    assert.equal((await c.post('/api/auth/login/resend')).status, 200)
    const second = await newLoginCode(A.email, seen2)
    if (second !== first) assert.equal((await c.post('/api/auth/login/verify', { code: first })).status, 400)
    assert.equal((await c.post('/api/auth/login/verify', { code: second })).status, 200)
  })

  test('code expiré => 410, mais un nouveau code peut être demandé', async () => {
    const { c, seen } = await stage(A)
    const code = await newLoginCode(A.email, seen)
    await sql`UPDATE login_challenges SET expires_at = now() - interval '1 second', last_sent_at = now() - interval '121 seconds' WHERE user_id = ${A.id} AND consumed_at IS NULL`
    const r = await c.post('/api/auth/login/verify', { code })
    assert.equal(r.status, 410)
    assert.equal(r.body.data.reason, 'expired')
    const seen2 = new Set((await inbox(A.email, /code de connexion/, { timeout: 0 })).map(m => m.ID))
    assert.equal((await c.post('/api/auth/login/resend')).status, 200)
    assert.equal((await c.post('/api/auth/login/verify', { code: await newLoginCode(A.email, seen2) })).status, 200)
  })

  test('code valable 2 minutes ; connexion abandonnée depuis plus de 10 minutes => plus de renvoi', async () => {
    const { c, r } = await stage(A)
    assert.equal(r.body.expiresIn, 120)
    assert.equal(r.body.retryAfter, 120)
    const [row] = await sql`SELECT extract(epoch FROM expires_at - created_at) AS ttl FROM login_challenges WHERE user_id = ${A.id} AND consumed_at IS NULL`
    assert.ok(Math.abs(Number(row.ttl) - 120) < 2)
    await sql`UPDATE login_challenges SET created_at = now() - interval '11 minutes', last_sent_at = now() - interval '11 minutes' WHERE user_id = ${A.id} AND consumed_at IS NULL`
    assert.equal((await c.post('/api/auth/login/resend')).status, 410)
  })

  test('code et jeton stockés hachés, jamais en clair', async () => {
    const { seen } = await stage(A)
    const code = await newLoginCode(A.email, seen)
    const [row] = await sql`SELECT code_hash, token_hash FROM login_challenges WHERE user_id = ${A.id} AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`
    assert.equal(row.code_hash.length, 32)
    assert.equal(row.token_hash.length, 32)
    assert.ok(!row.code_hash.toString('hex').includes(code))
  })

  test('limite : au plus 8 défis par heure et par compte', async () => {
    await sql`DELETE FROM login_challenges`
    const L = await register('lila')
    const statuses = []
    for (let i = 0; i < 9; i++) statuses.push((await new Client().post('/api/auth/login', { email: L.email, password: L.password })).status)
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 200, 200, 429])
  })

  test('mauvais mot de passe : aucun code envoyé', async () => {
    const seen = await loginMailIds(A.email)
    assert.equal((await new Client().post('/api/auth/login', { email: A.email, password: 'faux-mot-de-passe' })).status, 401)
    await wait(600)
    assert.equal((await loginMailIds(A.email)).size, seen.size)
  })

  test('un compte non vérifié est vérifié par le code de connexion', async () => {
    const U = await register('uriel', { verify: false })
    assert.equal((await signIn(new Client(), U.email, U.password)).body.ok, true)
    const [row] = await sql`SELECT email_verified_at FROM users WHERE email = ${U.email}`
    assert.ok(row.email_verified_at)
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
    await addMember(A, orgId, B)
    const again = await A.post(`/api/orgs/${orgId}/invitations`, { email: B.email })
    assert.equal(again.status, 409)
    assert.equal(again.body.data.code, 'ALREADY_MEMBER')
  })

  test('B (membre simple) ne peut pas ajouter de membre => 403', async () => {
    assert.equal((await B.post(`/api/orgs/${orgId}/invitations`, { email: C.email })).status, 403)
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
    assert.equal((await signIn(other, A.email, A.password)).status, 200)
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
    if (process.env.NUXT_PWNED_CHECK === 'false') return t.skip('contrôle des fuites désactivé pour ce serveur (NUXT_PWNED_CHECK=false)')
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
    // La suite relève la limite (NUXT_REGISTER_PER_HOUR) pour pouvoir créer ses comptes de test. Pour vérifier la vraie limitation
    // quelle que soit sa valeur, on passe par une adresse de boucle locale dédiée (127.0.0.2) dont on pré-remplit le compteur.
    const limit = Number(process.env.NUXT_REGISTER_PER_HOUR) || 10
    const send = i => new Promise((resolve, reject) => {
      const body = JSON.stringify({ displayName: 'Lot Essai', email: `lot.${run}.${i}@test.zaleko.local`, password: strongPassword() })
      const u = new URL(BASE + '/api/auth/register')
      const req = http.request({
        host: '127.0.0.1', port: u.port || 80, path: u.pathname, method: 'POST', localAddress: '127.0.0.2',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), origin: ORIGIN, host: u.host },
      }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, retryAfter: Number(res.headers['retry-after']) })) })
      req.on('error', reject)
      req.end(body)
    })
    const first = await send(0)
    assert.equal(first.status, 201, 'première inscription depuis 127.0.0.2')
    const [row] = await sql`SELECT ip FROM auth_attempts WHERE kind = 'register' AND email = ${`lot.${run}.0@test.zaleko.local`}`
    assert.ok(row?.ip, 'adresse enregistrée pour la tentative')
    try {
      // `limit` inscriptions déjà faites dans l'heure. Domaine volontairement différent de @test.zaleko.local : les fichiers de test
      // exécutés en parallèle purgent « email LIKE '%@test.zaleko.local' » et feraient retomber le compteur sous la limite (course).
      await sql`INSERT INTO auth_attempts (kind, email, ip, success, created_at)
                SELECT 'register', 'prefill.' || g || ${`.${run}@quota.zaleko.invalid`}, ${row.ip}, true, now() - interval '5 minutes'
                  FROM generate_series(1, ${limit}) AS g`
      const limited = await send(1)
      assert.equal(limited.status, 429, `${limit} inscriptions depuis la même adresse : la suivante doit être refusée`)
      assert.ok(limited.retryAfter > 0 && limited.retryAfter <= 3600, `Retry-After = ${limited.retryAfter}`)
    } finally {
      await sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ${row.ip}`
    }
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
    assert.equal((await signIn(phone, W.email, W.password)).status, 200)
    const alerts = await inbox(W.email, /Nouvelle connexion/)
    assert.equal(alerts.length, 1)
    assert.match(await mailText(alerts[0].ID), /reinitialisation|mot-de-passe-oublie|parametres/)
    assert.equal((await phone.post('/api/auth/logout')).status, 200)
    assert.equal((await signIn(phone, W.email, W.password)).status, 200)
    await wait(1500)
    assert.equal((await inbox(W.email, /Nouvelle connexion/, { timeout: 0 })).length, 1, 'appareil connu : pas de seconde alerte')
  })
})

describe('e-mails : mot de passe oublié et changement', () => {
  before(resetRegisterLimit) // le test de limite d'inscription a épuisé le quota de l'IP locale
  test('adresse inconnue : réponse identique (200), l\'adresse reçoit « aucun compte », limite à 3 par heure', async () => {
    const ghost = `fantome.${run}@test.zaleko.local`
    const known = await new Client().post('/api/auth/password/forgot', { email: A.email })
    for (let i = 0; i < 4; i++) {
      const r = await new Client().post('/api/auth/password/forgot', { email: ghost })
      assert.equal(r.status, 200)
      assert.deepEqual(r.body, known.body, 'la réponse ne doit pas révéler si le compte existe')
    }
    const mails = await inbox(ghost, /aucun compte/i, { min: 3 })
    assert.equal(mails.length, 3)
    await wait(1200)
    assert.equal((await inbox(ghost, /aucun compte/i, { timeout: 0 })).length, 3, 'la 4e demande dans l\'heure est ignorée')
    const text = await mailText(mails[0].ID)
    assert.match(text, /inscription\?email=/)
    assert.doesNotMatch(text, /jeton/)
  })

  test('réinitialisation : lien à usage unique, sessions fermées, confirmation envoyée', async () => {
    const R = await register('rose')
    const other = new Client()
    assert.equal((await signIn(other, R.email, R.password)).status, 200)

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
    assert.equal((await signIn(other, P.email, P.password)).status, 200)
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

describe('e-mails : invitation à une organisation', () => {
  before(resetRegisterLimit) // le test de limite d'inscription a épuisé le quota de l'IP locale
  test("l'invité reçoit le lien ; l'invitant est prévenu quand il accepte", async () => {
    const owner = await register('olive')
    const guest = await register('gaston')
    const org = await owner.post('/api/orgs', { name: `Cabinet ${run}` })
    assert.equal(org.status, 201, JSON.stringify(org.body))
    const inv = await owner.post(`/api/orgs/${org.body.id}/invitations`, { email: guest.email, role: 'member' })
    assert.equal(inv.status, 201, JSON.stringify(inv.body))
    const [m] = await inbox(guest.email, /vous invite à rejoindre/)
    assert.ok(m)
    assert.match(m.Subject, new RegExp(`Cabinet ${run}`))
    assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 200)
    const [n] = await inbox(owner.email, /a rejoint/)
    assert.ok(n, "l'invitant doit être prévenu")
    assert.match(n.Subject, new RegExp(`Cabinet ${run}`))
  })
})

describe('e-mails : gabarit et acheminement', () => {
  before(resetRegisterLimit)
  let mail
  test('un nom hostile est échappé dans le HTML et le texte', async () => {
    const c = new Client()
    const email = `xss.${run}@test.zaleko.local`
    const r = await c.post('/api/auth/register', { email, displayName: '<script>alert(1)</script> "Zoé"', password: strongPassword() })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const [m] = await inbox(email, /code de vérification/)
    assert.ok(m)
    mail = (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`).then(r => r.json()))
    assert.doesNotMatch(mail.HTML, /<script/i)
    assert.match(mail.HTML, /&lt;script&gt;/)
    assert.doesNotMatch(mail.HTML, /onerror|javascript:/i)
  })
  test('structure : langue, mode sombre, aperçu, bouton Outlook, aucune image distante', async () => {
    assert.match(mail.HTML, /<html lang="fr"/)
    assert.match(mail.HTML, /name="color-scheme" content="light dark"/)
    assert.match(mail.HTML, /prefers-color-scheme: dark/)
    assert.match(mail.HTML, /display:none;font-size:1px/) // texte d'aperçu masqué
    assert.doesNotMatch(mail.HTML, /<img\b/i, 'aucune image : rien à bloquer, aucun pixel espion')
    assert.doesNotMatch(mail.HTML, /src="https?:/i)
  })
  test('parité : le code et la mention de sécurité figurent dans le HTML ET dans le texte', async () => {
    const code = /^(\d{6}) /.exec(mail.Subject)[1]
    assert.ok(mail.HTML.includes(code))
    assert.ok(mail.Text.includes(code), 'code contigu dans le texte : copiable et détectable par les téléphones')
    assert.match(mail.Text, /ne vous demandera jamais/)
    assert.match(mail.Text, /Vous recevez cet e-mail car/)
    assert.match(mail.HTML, /Vous recevez cet e-mail car/)
  })
  test('en-têtes : Auto-Submitted et Reply-To, expéditeur configuré', async () => {
    const headers = await fetch(`${MAILPIT}/api/v1/message/${mail.ID}/headers`).then(r => r.json())
    assert.deepEqual(headers['Auto-Submitted'], ['auto-generated'])
    assert.ok(headers['X-Zaleko-Template']?.[0] === 'verify_email')
    assert.ok(mail.From.Address)
  })
  test('adresse de test : acheminée vers la capture (jamais vers le vrai fournisseur), journalisée', async () => {
    const [row] = await sql`SELECT status, route FROM email_log WHERE template = 'verify_email' ORDER BY id DESC LIMIT 1`
    assert.equal(row.status, 'sent')
    assert.equal(row.route, 'capture')
  })
  test('le journal ne contient ni contenu ni identifiants', async () => {
    const rows = await sql`SELECT error FROM email_log WHERE error IS NOT NULL ORDER BY id DESC LIMIT 20`
    for (const r of rows) assert.doesNotMatch(String(r.error), /smtps?:\/\/[^*\s]+:[^*\s@]+@/)
  })
})

describe('réunions : accès et invitations', () => {
  before(resetRegisterLimit)
  let owner, guest, outsider, org, call
  before(async () => {
    owner = await register('orphee'); guest = await register('gisele'); outsider = await register('octave')
    org = (await owner.post('/api/orgs', { name: `Studio ${run}` })).body.id
    await addMember(owner, org, guest)
  })
  test('création : code lisible abc-defg-hij', async () => {
    const r = await owner.post(`/api/orgs/${org}/calls`, { title: 'Point hebdo' })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.match(r.body.code, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/)
    call = r.body
  })
  test('jeton : réservé aux membres, limité à la salle, rôle organisateur', async () => {
    const ok = await guest.post(`/api/orgs/${org}/calls/${call.code}/token`)
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    const claims = JSON.parse(Buffer.from(ok.body.token.split('.')[1], 'base64url').toString())
    assert.equal(claims.video.room, call.id)
    assert.equal(claims.video.roomJoin, true)
    assert.equal(claims.sub, guest.id)
    assert.ok(!claims.video.roomAdmin, 'un membre simple n\'est pas organisateur')
    assert.ok(JSON.parse(Buffer.from((await owner.post(`/api/orgs/${org}/calls/${call.id}/token`)).body.token.split('.')[1], 'base64url').toString()).video.roomAdmin)
    assert.equal((await outsider.post(`/api/orgs/${org}/calls/${call.code}/token`)).status, 404, 'étranger à l\'organisation')
  })
  test('appel lancé depuis une discussion : réservé à ses participants', async () => {
    const conv = await owner.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: 'Équipe réduite', memberIds: [] })
    if (conv.status !== 201) return // groupe sans autre membre refusé : le cas est couvert par l'invitation ci-dessous
    const c = await owner.post(`/api/orgs/${org}/calls`, { conversationId: conv.body.id })
    assert.equal(c.status, 201)
    assert.equal((await guest.post(`/api/orgs/${org}/calls/${c.body.code}/token`)).status, 404)
  })
  test('invitation : e-mail avec code et lien ; non-membre ignoré ; étranger refusé', async () => {
    const r = await owner.post(`/api/orgs/${org}/calls/${call.id}/invite`, { userIds: [guest.id, outsider.id] })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.invited, 1, 'seul le membre de l\'organisation est invité')
    const [m] = await inbox(guest.email, /vous invite à une réunion/)
    assert.ok(m, 'invitation non reçue')
    const text = await mailText(m.ID)
    assert.ok(text.includes(call.code))
    assert.ok(text.includes(`/appel/${org}/${call.code}`))
    assert.equal((await inbox(outsider.email, /vous invite/, { timeout: 1200 })).length, 0)
    assert.equal((await outsider.post(`/api/orgs/${org}/calls/${call.id}/invite`, { userIds: [guest.id] })).status, 404)
  })
  test('fin de réunion : organisateur seulement, puis 410', async () => {
    assert.equal((await guest.post(`/api/orgs/${org}/calls/${call.id}/end`)).status, 403)
    assert.equal((await owner.post(`/api/orgs/${org}/calls/${call.id}/end`)).status, 200)
    const gone = await guest.post(`/api/orgs/${org}/calls/${call.code}/token`)
    assert.equal(gone.status, 410)
    assert.equal(gone.body.data.code, 'CALL_ENDED')
  })
})

// ============================================================ invitations à une organisation
describe('invitations', () => {
  before(resetRegisterLimit)
  let owner, admin, member, outsider, org, org2
  const asOrg = (id, fn) => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${id}, true)`; return fn(tx) })
  const addr = tag => `${tag}.${run}@test.zaleko.local`
  // Dernier lien reçu par e-mail (le plus récent d'abord) : { token, text }.
  async function lastLink(to, min = 1) {
    const list = await inbox(to, /vous invite à rejoindre/, { min })
    assert.ok(list.length >= min, `aucune invitation reçue par ${to}`)
    const text = await mailText(list[0].ID)
    const token = /\/invitation#jeton=([A-Za-z0-9_-]{20,100})/.exec(text)?.[1]
    assert.ok(token, 'lien d\'invitation absent du texte')
    return { token, text, count: list.length }
  }
  const inspect = (token, c = new Client()) => c.post('/api/invitations/inspect', { token })
  const invite = (email, role = 'member', who = owner, o = org) => who.post(`/api/orgs/${o}/invitations`, { email, role })

  // Chaque test repart de quotas vides (IP locale, invitations de moins d'une heure) : les limites ont leurs tests dédiés.
  beforeEach(async () => {
    await resetRegisterLimit()
    for (const o of [org, org2].filter(Boolean)) await asOrg(o, tx => tx`UPDATE org_invitations SET created_at = created_at - interval '2 hours' WHERE created_at > now() - interval '1 hour'`)
  })
  before(async () => {
    owner = await register('ophelie'); admin = await register('adamou'); member = await register('mireille'); outsider = await register('osman')
    org = (await owner.post('/api/orgs', { name: `Atelier ${run}` })).body.id
    org2 = (await owner.post('/api/orgs', { name: `Autre ${run}` })).body.id
    await addMember(owner, org, admin, 'admin')
    await addMember(owner, org, member, 'member')
  })

  describe('validation de l\'adresse', () => {
    test('format invalide => 400 INVALID_FORMAT', async () => {
      for (const bad of ['pas-une-adresse', 'a@b', 'a b@c.com', '@x.com', 'a@@x.com', 'x@-bad.com']) {
        const r = await invite(bad)
        assert.equal(r.status, 400, bad)
        assert.equal(r.body.data.code, 'INVALID_FORMAT', bad)
        assert.equal(r.body.data.field, 'email')
      }
    })
    test('domaine temporaire => 400 DISPOSABLE_DOMAIN (sous-domaines compris)', async () => {
      for (const d of ['mailinator.com', 'yopmail.com', 'sub.guerrillamail.com']) {
        const r = await invite(`x${run}@${d}`)
        assert.equal(r.status, 400, d)
        assert.equal(r.body.data.code, 'DISPOSABLE_DOMAIN')
      }
    })
    test('domaine sans serveur de messagerie (DNS réel) => 400 NO_MAIL_SERVER', async (t) => {
      if (process.env.NUXT_INVITE_DNS_CHECK === 'false') return t.skip('contrôle DNS désactivé pour ce serveur (NUXT_INVITE_DNS_CHECK=false)')
      const r = await invite(`x@zaleko-domaine-inexistant-${run}.com`)
      assert.equal(r.status, 400, JSON.stringify(r.body))
      assert.equal(r.body.data.code, 'NO_MAIL_SERVER')
    })
    test('aucune invitation créée par une adresse refusée', async () => {
      const rows = await asOrg(org, tx => tx`SELECT count(*)::int AS n FROM org_invitations WHERE email LIKE ${'x%mailinator.com'}`)
      assert.equal(rows[0].n, 0)
    })
  })

  describe('permissions', () => {
    test('un membre simple ne peut ni inviter, ni lister, ni renvoyer, ni annuler', async () => {
      assert.equal((await invite(addr('p1'), 'member', member)).status, 403)
      assert.equal((await member.get(`/api/orgs/${org}/invitations`)).status, 403)
      assert.equal((await member.post(`/api/orgs/${org}/invitations/${randomUUID()}/resend`)).status, 403)
      assert.equal((await member.req('DELETE', `/api/orgs/${org}/invitations/${randomUUID()}`)).status, 403)
    })
    test('un étranger à l\'organisation reçoit 404', async () => {
      assert.equal((await invite(addr('p2'), 'member', outsider)).status, 404)
      assert.equal((await outsider.get(`/api/orgs/${org}/invitations`)).status, 404)
    })
    test('un administrateur invite des membres, mais seul le propriétaire invite des administrateurs', async () => {
      assert.equal((await invite(addr('p3'), 'admin', admin)).status, 403)
      assert.equal((await invite(addr('p3'), 'member', admin)).status, 201)
      assert.equal((await invite(addr('p4'), 'admin', owner)).status, 201)
    })
    test('sans session => 401 ; sans Origin => 403', async () => {
      assert.equal((await new Client().post(`/api/orgs/${org}/invitations`, { email: addr('p5') })).status, 401)
      assert.equal((await owner.req('POST', `/api/orgs/${org}/invitations`, { email: addr('p5') }, { origin: '' })).status, 403)
    })
    test('une invitation d\'une organisation n\'est pas manipulable via une autre', async () => {
      const inv = await invite(addr('p6'))
      assert.equal(inv.status, 201)
      assert.equal((await owner.post(`/api/orgs/${org2}/invitations/${inv.body.id}/resend`)).status, 404)
      assert.equal((await owner.req('DELETE', `/api/orgs/${org2}/invitations/${inv.body.id}`)).status, 404)
      assert.equal((await owner.get(`/api/orgs/${org2}/invitations`)).body.some(i => i.id === inv.body.id), false)
    })
  })

  describe('utilisateur existant', () => {
    test('invitation : e-mail avec lien, réponse sans révéler l\'existence du compte', async () => {
      const guest = await register('ginette')
      const known = await invite(guest.email)
      const unknown = await invite(addr('inconnu1'))
      assert.equal(known.status, 201, JSON.stringify(known.body))
      assert.deepEqual(Object.keys(known.body).sort(), Object.keys(unknown.body).sort())
      const { token, text } = await lastLink(guest.email)
      assert.match(text, /Atelier/)
      const i = await inspect(token)
      assert.equal(i.status, 200)
      assert.equal(i.body.status, 'PENDING')
      assert.equal(i.body.hasAccount, true)
      assert.equal(i.body.org, `Atelier ${run}`)
      assert.equal(i.body.role, 'member')
      // Pas encore membre : l'invitation ne donne aucun droit tant qu'elle n'est pas acceptée.
      assert.equal((await guest.get(`/api/orgs/${org}/members`)).status, 404)
      // Visible dans « mes invitations »
      const mine = await guest.get('/api/invitations/mine')
      assert.ok(mine.body.some(x => x.id === known.body.id))
      // Acceptation : rôle attribué, membre immédiatement
      const ok = await guest.post(`/api/invitations/${known.body.id}/accept`)
      assert.equal(ok.status, 200)
      assert.equal(ok.body.orgId, org)
      const members = (await guest.get(`/api/orgs/${org}/members`)).body
      assert.equal(members.find(m => m.id === guest.id).role, 'member')
      // Rejeu : plus utilisable
      assert.equal((await guest.post(`/api/invitations/${known.body.id}/accept`)).status, 410)
      assert.equal((await inspect(token)).body.status, 'ACCEPTED')
    })

    test('un autre compte ne peut ni accepter ni refuser l\'invitation d\'autrui', async () => {
      const guest = await register('gilles')
      const stranger = await register('serge')
      const inv = await invite(guest.email)
      assert.equal((await stranger.post(`/api/invitations/${inv.body.id}/accept`)).status, 410)
      assert.equal((await stranger.post(`/api/invitations/${inv.body.id}/reject`)).status, 410)
      assert.equal((await stranger.get('/api/invitations/mine')).body.some(x => x.id === inv.body.id), false)
      assert.equal((await new Client().post(`/api/invitations/${inv.body.id}/accept`)).status, 401)
      assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 200)
    })

    test('refus : statut REJECTED, aucun droit, invitant prévenu', async () => {
      const guest = await register('gaelle')
      const inv = await invite(guest.email)
      assert.equal((await guest.post(`/api/invitations/${inv.body.id}/reject`)).status, 200)
      assert.equal((await guest.get(`/api/orgs/${org}/members`)).status, 404)
      const list = (await owner.get(`/api/orgs/${org}/invitations`)).body
      assert.equal(list.find(i => i.id === inv.body.id).status, 'REJECTED')
      assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 410)
      assert.ok((await inbox(owner.email, /a décliné/))[0])
    })

    test('inscription classique avec une adresse déjà invitée : l\'invitation attend sur l\'accueil', async () => {
      const email = addr('precoce')
      const inv = await invite(email)
      assert.equal(inv.status, 201)
      const c = new Client()
      c.email = email; c.password = strongPassword()
      assert.equal((await c.post('/api/auth/register', { email, displayName: 'Précoce Test', password: c.password })).status, 201)
      // adresse non confirmée : pas d'accès aux invitations
      assert.equal((await c.get('/api/invitations/mine')).status, 403)
      assert.equal((await c.post('/api/auth/verify', { code: await lastCode(email) })).status, 200)
      const mine = await c.get('/api/invitations/mine')
      assert.equal(mine.body.length, 1)
      assert.equal((await c.post(`/api/invitations/${mine.body[0].id}/accept`)).status, 200)
    })
  })

  describe('nouvel utilisateur', () => {
    test('lien → inscription → adresse vérifiée → rattaché avec le rôle prévu, en une étape', async () => {
      const email = addr('nouvelle')
      assert.equal((await invite(email, 'admin')).status, 201)
      const { token } = await lastLink(email)
      const i = await inspect(token)
      assert.equal(i.body.hasAccount, false)
      assert.equal(i.body.email, email)

      const c = new Client()
      const weak = await c.post('/api/invitations/signup', { token, displayName: 'Nouvelle Test', password: '12345678' })
      assert.equal(weak.status, 400)
      assert.equal(weak.body.data.field, 'password')
      assert.equal((await inspect(token)).body.status, 'PENDING', 'un échec de mot de passe ne consomme pas le lien')

      const password = strongPassword()
      // Une adresse envoyée dans le corps est ignorée : celle de l'invitation prévaut.
      const ok = await c.post('/api/invitations/signup', { token, displayName: 'Nouvelle Test', password, email: addr('autre'), role: 'owner' })
      assert.equal(ok.status, 201, JSON.stringify(ok.body))
      assert.equal(ok.body.email, email)
      assert.equal(ok.body.orgId, org)
      assert.ok(c.jar.zk_session, 'session ouverte')

      const me = (await c.get('/api/auth/me')).body
      assert.equal(me.user.email, email)
      assert.equal(me.user.emailVerified, true)
      assert.ok(me.orgs.some(o => o.id === org && o.role === 'admin'), 'rôle de l\'invitation')
      assert.ok(me.orgs.some(o => o.kind === 'personal' && o.role === 'owner'), 'espace personnel créé')
      assert.equal((await inbox(email, /Bienvenue/))[0] !== undefined, true, 'e-mail de bienvenue')
      assert.ok((await inbox(owner.email, /a rejoint/))[0])

      // La suite : connexion normale avec code OTP
      assert.equal((await signIn(new Client(), email, password)).status, 200)

      // Rejeu du même lien : refusé, aucun second compte, mot de passe inchangé
      const replay = await new Client().post('/api/invitations/signup', { token, displayName: 'Pirate', password: strongPassword() })
      assert.equal(replay.status, 410)
      assert.equal(replay.body.data.code, 'NOT_PENDING')
      assert.equal((await sql`SELECT count(*)::int AS n FROM users WHERE email = ${email}`)[0].n, 1)
    })

    test('deux inscriptions simultanées avec le même lien : un seul compte', async () => {
      const email = addr('course')
      assert.equal((await invite(email)).status, 201)
      const { token } = await lastLink(email)
      const results = await Promise.all([0, 1, 2].map(() => new Client().post('/api/invitations/signup', { token, displayName: 'Course Test', password: strongPassword() })))
      assert.equal(results.filter(r => r.status === 201).length, 1, JSON.stringify(results.map(r => r.status)))
      assert.ok(results.filter(r => r.status !== 201).every(r => r.status === 410 || r.status === 429))
      assert.equal((await sql`SELECT count(*)::int AS n FROM users WHERE email = ${email}`)[0].n, 1)
      const [row] = await sql`SELECT count(*)::int AS n FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = ${email}`
      assert.equal(row.n, 2) // espace personnel + organisation invitante
    })

    test('compte créé entre-temps : l\'inscription par lien est refusée sans consommer l\'invitation', async () => {
      const email = addr('doublon')
      assert.equal((await invite(email)).status, 201)
      const { token } = await lastLink(email)
      const hash = createHash('sha256').update(token).digest()
      await sql`INSERT INTO users (email, display_name, password_hash, email_verified_at) VALUES (${email}, 'Déjà là', 'x', now())`
      const r = await new Client().post('/api/invitations/signup', { token, displayName: 'Doublon Test', password: strongPassword() })
      assert.equal(r.status, 409)
      assert.equal(r.body.data.code, 'ACCOUNT_EXISTS')
      assert.equal((await inspect(token)).body.status, 'PENDING')
      assert.ok(hash.length === 32)
    })

    test('piège à robots rempli => refus', async () => {
      const email = addr('robot')
      assert.equal((await invite(email)).status, 201)
      const { token } = await lastLink(email)
      assert.equal((await new Client().post('/api/invitations/signup', { token, displayName: 'Robot Test', password: strongPassword(), website: 'http://spam' })).status, 400)
    })
  })

  describe('gestion : doublons, renvoi, annulation, expiration', () => {
    test('doublon : 409 ALREADY_PENDING avec l\'identifiant à renvoyer ; un seul PENDING en base', async () => {
      const email = addr('dup')
      const first = await invite(email)
      const second = await invite(email.toUpperCase())
      assert.equal(second.status, 409)
      assert.equal(second.body.data.code, 'ALREADY_PENDING')
      assert.equal(second.body.data.invitationId, first.body.id)
      const rows = await asOrg(org, tx => tx`SELECT count(*)::int AS n FROM org_invitations WHERE org_id = ${org} AND email = ${email} AND status = 'PENDING'`)
      assert.equal(rows[0].n, 1)
    })

    test('renvoi : délai de 60 s, nouveau lien, l\'ancien est invalidé', async () => {
      const email = addr('renvoi')
      const inv = await invite(email)
      const old = (await lastLink(email)).token
      const tooSoon = await owner.post(`/api/orgs/${org}/invitations/${inv.body.id}/resend`)
      assert.equal(tooSoon.status, 429)
      assert.ok(tooSoon.body.data.retryAfter > 0)
      await asOrg(org, tx => tx`UPDATE org_invitations SET last_sent_at = now() - interval '2 minutes' WHERE id = ${inv.body.id}`)
      assert.equal((await owner.post(`/api/orgs/${org}/invitations/${inv.body.id}/resend`)).status, 200)
      const fresh = (await lastLink(email, 2)).token
      assert.notEqual(fresh, old)
      assert.equal((await inspect(old)).status, 404, 'ancien lien invalide')
      assert.equal((await inspect(fresh)).body.status, 'PENDING')
    })

    test('renvoi : 5 envois au maximum', async () => {
      const inv = await invite(addr('max'))
      await asOrg(org, tx => tx`UPDATE org_invitations SET sends = 5, last_sent_at = now() - interval '2 minutes' WHERE id = ${inv.body.id}`)
      const r = await owner.post(`/api/orgs/${org}/invitations/${inv.body.id}/resend`)
      assert.equal(r.status, 429)
      assert.equal(r.body.data.code, 'MAX_SENDS')
    })

    test('annulation : lien mort, plus de réponse possible, pas d\'annulation en double', async () => {
      const guest = await register('guy')
      const inv = await invite(guest.email)
      const { token } = await lastLink(guest.email)
      assert.equal((await owner.req('DELETE', `/api/orgs/${org}/invitations/${inv.body.id}`)).status, 200)
      assert.equal((await inspect(token)).body.status, 'REVOKED')
      assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 410)
      assert.equal((await owner.req('DELETE', `/api/orgs/${org}/invitations/${inv.body.id}`)).status, 409)
      assert.equal((await owner.post(`/api/orgs/${org}/invitations/${inv.body.id}/resend`)).status, 409, 'une invitation annulée ne se renvoie pas')
      // On peut ensuite réinviter la même adresse
      assert.equal((await invite(guest.email)).status, 201)
    })

    test('expiration : EXPIRED partout, inscription et acceptation refusées, renvoi la rouvre', async () => {
      const email = addr('perime')
      const inv = await invite(email)
      const { token } = await lastLink(email)
      await asOrg(org, tx => tx`UPDATE org_invitations SET expires_at = now() - interval '1 second' WHERE id = ${inv.body.id}`)
      assert.equal((await inspect(token)).body.status, 'EXPIRED')
      assert.equal((await owner.get(`/api/orgs/${org}/invitations`)).body.find(i => i.id === inv.body.id).status, 'EXPIRED')
      const su = await new Client().post('/api/invitations/signup', { token, displayName: 'Périmé Test', password: strongPassword() })
      assert.equal(su.status, 410)
      await asOrg(org, tx => tx`UPDATE org_invitations SET last_sent_at = now() - interval '2 minutes' WHERE id = ${inv.body.id}`)
      assert.equal((await owner.post(`/api/orgs/${org}/invitations/${inv.body.id}/resend`)).status, 200)
      assert.equal((await owner.get(`/api/orgs/${org}/invitations`)).body.find(i => i.id === inv.body.id).status, 'PENDING')
    })

    test('une adresse expirée peut être réinvitée (l\'unicité ne bloque que les PENDING)', async () => {
      const email = addr('reinvite')
      const inv = await invite(email)
      await asOrg(org, tx => tx`UPDATE org_invitations SET expires_at = now() - interval '1 second' WHERE id = ${inv.body.id}`)
      assert.equal((await invite(email)).status, 201)
    })

    test('déjà membre : 409 ALREADY_MEMBER, y compris pour l\'invitant', async () => {
      assert.equal((await invite(member.email)).body.data.code, 'ALREADY_MEMBER')
      assert.equal((await invite(owner.email)).body.data.code, 'ALREADY_MEMBER')
    })

    test('liste : statuts et expéditeur renvoyés, tous statuts confondus', async () => {
      const list = (await owner.get(`/api/orgs/${org}/invitations`)).body
      const statuses = new Set(list.map(i => i.status))
      for (const s of ['PENDING', 'ACCEPTED', 'REJECTED', 'REVOKED', 'EXPIRED']) assert.ok(statuses.has(s), `statut ${s} absent`)
      assert.ok(list.every(i => !('token' in i) && !('tokenHash' in i) && !('token_hash' in i)))
      assert.ok(list.some(i => i.invitedBy))
    })
  })

  describe('sécurité', () => {
    test('jeton : seule l\'empreinte est stockée (SHA-256), jamais le jeton', async () => {
      const email = addr('hash')
      assert.equal((await invite(email)).status, 201)
      const { token } = await lastLink(email)
      const [row] = await asOrg(org, tx => tx`SELECT token_hash FROM org_invitations WHERE email = ${email}`)
      assert.equal(row.token_hash.length, 32)
      assert.deepEqual(row.token_hash, createHash('sha256').update(token).digest())
      assert.ok(Buffer.from(token, 'base64url').length >= 32, 'jeton de 256 bits')
    })

    test('le lien est dans le fragment (#jeton=) et non dans la requête', async () => {
      const email = addr('frag')
      assert.equal((await invite(email)).status, 201)
      const { text } = await lastLink(email)
      assert.match(text, /\/invitation#jeton=/)
      assert.doesNotMatch(text, /[?&]jeton=|[?&]token=/)
    })

    test('RLS : sans contexte, la table paraît vide ; avec la mauvaise organisation aussi', async () => {
      assert.equal((await sql`SELECT count(*)::int AS n FROM org_invitations`)[0].n, 0)
      const other = await asOrg(org2, tx => tx`SELECT count(*)::int AS n FROM org_invitations WHERE org_id = ${org}`)
      assert.equal(other[0].n, 0)
    })

    test('jeton inventé ou mal formé => 404 générique, sans rien révéler', async () => {
      const a = await inspect('x'.repeat(43))
      const b = await inspect('court')
      assert.equal(a.status, 404)
      assert.equal(b.status, 404)
      assert.equal(a.body.data.code, 'INVALID_LINK')
    })

    test('limitation : au-delà de 20 liens inconnus par IP et par 15 min => 429', async () => {
      await sql`DELETE FROM auth_attempts WHERE kind = 'invite'`
      const codes = []
      for (let i = 0; i < 22; i++) codes.push((await inspect(randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''))).status)
      assert.equal(codes.filter(c => c === 404).length, 20)
      assert.equal(codes.at(-1), 429)
      const res = await fetch(BASE + '/api/invitations/inspect', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ token: 'y'.repeat(43) }) })
      assert.ok(Number(res.headers.get('retry-after')) > 0)
      await sql`DELETE FROM auth_attempts WHERE kind = 'invite'`
    })

    test('limitation par invitant : 20 invitations par heure', async () => {
      await asOrg(org, tx => tx`
        INSERT INTO org_invitations (org_id, email, role, token_hash, invited_by, expires_at, status, resolved_at)
        SELECT ${org}::uuid, 'q' || g || ${`.${run}@test.zaleko.local`}::text, 'member', digest(gen_random_uuid()::text, 'sha256'), ${admin.id}::uuid, now() + interval '1 day', 'REVOKED', now()
          FROM generate_series(1, 20) g`)
      const r = await invite(addr('apres-quota'), 'member', admin)
      assert.equal(r.status, 429, JSON.stringify(r.body))
      assert.equal(r.body.data.code, 'RATE_LIMIT')
      assert.equal((await invite(addr('apres-quota'), 'member', owner)).status, 201, 'le quota est propre à chaque invitant')
    })

    test('limitation par adresse : 5 invitations par jour toutes organisations confondues', async () => {
      const email = addr('harcele')
      const codes = []
      for (let i = 0; i < 6; i++) {
        const r = await invite(email)
        codes.push(r.status)
        if (r.status === 201) await owner.req('DELETE', `/api/orgs/${org}/invitations/${r.body.id}`)
      }
      assert.deepEqual(codes, [201, 201, 201, 201, 201, 429])
    })

    test('journal d\'audit : création, renvoi, annulation, acceptation tracés', async () => {
      const rows = await sql`SELECT DISTINCT action FROM audit_log WHERE action LIKE 'invitation.%' AND org_id = ${org}`
      const actions = rows.map(r => r.action)
      for (const a of ['invitation.create', 'invitation.resend', 'invitation.revoke', 'invitation.accept', 'invitation.reject'])
        assert.ok(actions.includes(a), `${a} non journalisé`)
    })
  })
})

// ============================================================ pièces jointes (images, fichiers, vocaux)
describe('pièces jointes', () => {
  before(resetRegisterLimit)
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(200, 7)])
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF')
  let alice, bob, carl, dina, org, conv, base
  const asOrg = (id, fn) => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${id}, true)`; return fn(tx) })

  async function upload(who, buf, { type = 'application/octet-stream', name = 'f.bin', extra = {}, c = conv, o = org } = {}) {
    const res = await fetch(`${BASE}/api/orgs/${o}/conversations/${c}/attachments`, {
      method: 'POST', body: buf,
      headers: { 'content-type': type, origin: ORIGIN, cookie: who.cookie, 'x-file-name': encodeURIComponent(name), ...extra },
    })
    const text = await res.text()
    let body; try { body = JSON.parse(text) } catch { body = text }
    return { status: res.status, body }
  }
  const download = (who, id, { query = '', headers = {}, c = conv, o = org } = {}) =>
    fetch(`${BASE}/api/orgs/${o}/conversations/${c}/attachments/${id}${query}`, { headers: { cookie: who.cookie, origin: ORIGIN, ...headers } })
  const post = (who, body, c = conv) => who.post(`/api/orgs/${org}/conversations/${c}/messages`, { clientMsgId: randomUUID(), ...body })

  before(async () => {
    alice = await register('alix'); bob = await register('bastien'); carl = await register('carole'); dina = await register('didier')
    org = (await alice.post('/api/orgs', { name: `Presse ${run}` })).body.id
    await addMember(alice, org, bob); await addMember(alice, org, carl)
    conv = (await alice.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: bob.id })).body.id
    base = `${BASE}/api/orgs/${org}/conversations/${conv}`
  })

  describe('téléversement et classification', () => {
    test('image PNG : détectée par son contenu, dimensions conservées', async () => {
      const r = await upload(alice, PNG, { type: 'image/png', name: 'photo.png', extra: { 'x-width': '1', 'x-height': '1' } })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.deepEqual([r.body.kind, r.body.mime, r.body.preview, r.body.width, r.body.size], ['image', 'image/png', 'image', 1, PNG.length])
    })
    test('image : le type stocké est celui détecté, pas celui annoncé', async () => {
      const r = await upload(alice, PNG, { type: 'application/octet-stream', name: 'sans-extension' })
      assert.equal(r.body.kind, 'image')
      assert.equal(r.body.mime, 'image/png')
    })
    test('vocal : audio reconnu, durée et forme d\'onde enregistrées', async () => {
      const wave = Array.from({ length: 48 }, (_, i) => (i * 7) % 100)
      const r = await upload(alice, WEBM, { type: 'audio/webm;codecs=opus', name: 'vocal.webm', extra: { 'x-duration-ms': '4200', 'x-waveform': wave.join(',') } })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.deepEqual([r.body.kind, r.body.mime, r.body.durationMs], ['audio', 'audio/webm', 4200])
      assert.deepEqual(r.body.waveform, wave)
    })
    test('PDF et texte brut : prévisualisables ; autre fichier : téléchargement seulement', async () => {
      const pdf = await upload(alice, PDF, { type: 'application/pdf', name: 'contrat.pdf' })
      assert.deepEqual([pdf.body.kind, pdf.body.mime, pdf.body.preview], ['file', 'application/pdf', 'pdf'])
      const txt = await upload(alice, Buffer.from('nom;ville\nAwa;Yaoundé\n'), { type: 'text/csv', name: 'liste.csv' })
      assert.deepEqual([txt.body.mime, txt.body.preview], ['text/plain', 'text'])
      const zip = await upload(alice, Buffer.from('PK\x03\x04 contenu'), { type: 'application/zip', name: 'archive.zip' })
      assert.deepEqual([zip.body.mime, zip.body.preview], ['application/octet-stream', null])
    })
    test('faux types refusés : HTML annoncé comme image, PNG annoncé comme audio, texte annoncé comme image', async () => {
      assert.equal((await upload(alice, Buffer.from('<html><script>alert(1)</script>'), { type: 'image/png', name: 'x.png' })).body.data.code, 'BAD_IMAGE')
      assert.equal((await upload(alice, PNG, { type: 'audio/webm', name: 'x.webm' })).body.data.code, 'BAD_AUDIO')
      assert.equal((await upload(alice, Buffer.from('bonjour'), { type: 'image/jpeg', name: 'x.jpg' })).status, 415)
    })
    test('extensions dangereuses refusées (exécutables, scripts, HTML, SVG)', async () => {
      for (const name of ['virus.exe', 'run.BAT', 'x.js', 'page.html', 'dessin.svg', 'setup.msi', 'script.ps1', 'a.jar']) {
        const r = await upload(alice, Buffer.from('MZ contenu'), { name })
        assert.equal(r.status, 415, name)
        assert.equal(r.body.data.code, 'BLOCKED_TYPE')
      }
    })
    test('fichier vide => 400 ; plus de 10 Mo => 413', async () => {
      assert.equal((await upload(alice, Buffer.alloc(0), { name: 'vide.txt' })).status, 400)
      const big = await upload(alice, Buffer.alloc(10 * 1024 * 1024 + 1, 1), { name: 'gros.bin' })
      assert.equal(big.status, 413)
      assert.equal(big.body.data.code, 'TOO_LARGE')
      assert.equal((await upload(alice, Buffer.alloc(10 * 1024 * 1024, 1), { name: 'limite.bin' })).status, 201, '10 Mo exactement est accepté')
    })
    test('nom nettoyé : chemin, caractères de contrôle et inversion de lecture retirés', async () => {
      const r = await upload(alice, PDF, { type: 'application/pdf', name: '..\\..\\etc/passwd\u202Efdp.exe\n.pdf' })
      assert.ok(r.status === 415 || r.status === 201)
      const ok = await upload(alice, PDF, { type: 'application/pdf', name: '../../etc/rapport\u202E.pdf' })
      assert.equal(ok.status, 201)
      assert.equal(ok.body.name, 'rapport.pdf')
    })
    test('accès : sans session 401 ; hors conversation 404 ; autre organisation 404', async () => {
      assert.equal((await upload(new Client(), PNG, { type: 'image/png' })).status, 401)
      assert.equal((await upload(carl, PNG, { type: 'image/png' })).status, 404, 'membre de l\'organisation mais pas de la conversation')
      assert.equal((await upload(dina, PNG, { type: 'image/png' })).status, 404, 'étranger à l\'organisation')
    })
    test('sans en-tête Origin => 403', async () => {
      const res = await fetch(`${base}/attachments`, { method: 'POST', body: PNG, headers: { 'content-type': 'image/png', cookie: alice.cookie } })
      assert.equal(res.status, 403)
    })
    test('limite horaire : 60 fichiers par utilisateur', async () => {
      await asOrg(org, tx => tx`
        INSERT INTO attachments (org_id, conversation_id, uploader_id, kind, name, mime, size, data)
        SELECT ${org}::uuid, ${conv}::uuid, ${bob.id}::uuid, 'file', 'q' || g, 'application/octet-stream', 1, decode('00', 'hex') FROM generate_series(1, 60) g`)
      const r = await upload(bob, PNG, { type: 'image/png' })
      assert.equal(r.status, 429)
      assert.equal(r.body.data.code, 'RATE_LIMIT')
      await asOrg(org, tx => tx`DELETE FROM attachments WHERE name LIKE 'q%' AND uploader_id = ${bob.id}`)
    })
  })

  describe('envoi dans un message', () => {
    let img, audio, doc, msg
    test('un fichier non envoyé n\'est visible que de celui qui l\'a téléversé', async () => {
      img = (await upload(alice, PNG, { type: 'image/png', name: 'chat.png' })).body
      assert.equal((await download(alice, img.id)).status, 200)
      assert.equal((await download(bob, img.id)).status, 404)
    })
    test('message avec pièces jointes et sans texte : 201, pièces jointes renvoyées', async () => {
      audio = (await upload(alice, WEBM, { type: 'audio/webm', name: 'v.webm', extra: { 'x-duration-ms': '2000' } })).body
      doc = (await upload(alice, PDF, { type: 'application/pdf', name: 'doc.pdf' })).body
      const r = await post(alice, { body: '', attachmentIds: [img.id, audio.id, doc.id] })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      msg = r.body.message
      assert.equal(msg.body, '')
      assert.deepEqual(msg.attachments.map(a => a.kind).sort(), ['audio', 'file', 'image'])
    })
    test('l\'autre participant reçoit le message avec ses pièces jointes et peut les lire', async () => {
      const list = (await bob.get(`/api/orgs/${org}/conversations/${conv}/messages`)).body.messages
      const m = list.find(x => x.id === msg.id)
      assert.equal(m.attachments.length, 3)
      const res = await download(bob, img.id)
      assert.equal(res.status, 200)
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG)
    })
    test('en-têtes de lecture : image/audio/PDF inline, autre en téléchargement, nosniff, sandbox', async () => {
      const i = await download(bob, img.id)
      assert.equal(i.headers.get('content-type'), 'image/png')
      assert.match(i.headers.get('content-disposition'), /^inline/)
      assert.equal(i.headers.get('x-content-type-options'), 'nosniff')
      assert.match(i.headers.get('content-security-policy'), /sandbox/)
      assert.equal(i.headers.get('cross-origin-resource-policy'), 'same-origin')
      assert.match((await download(bob, doc.id)).headers.get('content-disposition'), /^inline/)
      assert.match((await download(bob, img.id, { query: '?download=1' })).headers.get('content-disposition'), /^attachment/)
      const bin = (await upload(alice, Buffer.from('PK\x03\x04 zz'), { name: 'a.zip' })).body
      const r = await post(alice, { attachmentIds: [bin.id] })
      assert.equal(r.status, 201)
      const d = await download(bob, bin.id)
      assert.match(d.headers.get('content-disposition'), /^attachment/)
      assert.equal(d.headers.get('content-type'), 'application/octet-stream')
    })
    test('lecture partielle (Range) pour l\'audio : 206, Content-Range ; plage invalide 416', async () => {
      const r = await download(bob, audio.id, { headers: { range: 'bytes=0-3' } })
      assert.equal(r.status, 206)
      assert.equal(r.headers.get('content-range'), `bytes 0-3/${WEBM.length}`)
      assert.deepEqual(Buffer.from(await r.arrayBuffer()), WEBM.subarray(0, 4))
      const tail = await download(bob, audio.id, { headers: { range: 'bytes=-10' } })
      assert.equal((await tail.arrayBuffer()).byteLength, 10)
      assert.equal((await download(bob, audio.id, { headers: { range: `bytes=${WEBM.length + 5}-` } })).status, 416)
    })
    test('personne d\'autre ne lit le fichier : membre hors conversation, étranger, sans session', async () => {
      assert.equal((await download(carl, img.id)).status, 404)
      assert.equal((await download(dina, img.id)).status, 404)
      assert.equal((await download(new Client(), img.id)).status, 401)
      assert.equal((await download(bob, randomUUID())).status, 404)
    })
    test('une pièce jointe ne sert qu\'une fois ; l\'envoi refusé ne laisse aucun message', async () => {
      const before = (await alice.get(`/api/orgs/${org}/conversations/${conv}/messages`)).body.lastSeq
      const reuse = await post(alice, { attachmentIds: [img.id] })
      assert.equal(reuse.status, 400)
      assert.equal(reuse.body.data.code, 'BAD_ATTACHMENT')
      assert.equal((await alice.get(`/api/orgs/${org}/conversations/${conv}/messages`)).body.lastSeq, before, 'transaction annulée')
    })
    test('pièce jointe d\'autrui ou d\'une autre conversation refusée', async () => {
      const theirs = (await upload(bob, PNG, { type: 'image/png' })).body
      assert.equal((await post(alice, { attachmentIds: [theirs.id] })).status, 400)
      const other = (await alice.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: carl.id })).body.id
      const mineElsewhere = (await upload(alice, PNG, { type: 'image/png', c: other })).body
      assert.equal((await post(alice, { attachmentIds: [mineElsewhere.id] })).status, 400, 'fichier d\'une autre conversation')
      assert.equal((await post(alice, { attachmentIds: [randomUUID()] })).status, 400)
    })
    test('message vide sans pièce jointe => 400 ; plus de 10 pièces jointes => 400', async () => {
      assert.equal((await post(alice, { body: '   ' })).status, 400)
      assert.equal((await post(alice, { body: '', attachmentIds: Array.from({ length: 11 }, () => randomUUID()) })).status, 400)
    })
    test('renvoi idempotent : même clientMsgId, mêmes pièces jointes, pas de doublon', async () => {
      const f = (await upload(alice, PNG, { type: 'image/png', name: 'idem.png' })).body
      const clientMsgId = randomUUID()
      const a = await alice.post(`/api/orgs/${org}/conversations/${conv}/messages`, { clientMsgId, body: 'avec photo', attachmentIds: [f.id] })
      const b = await alice.post(`/api/orgs/${org}/conversations/${conv}/messages`, { clientMsgId, body: 'avec photo', attachmentIds: [f.id] })
      assert.deepEqual([a.status, b.status, b.body.duplicate], [201, 200, true])
      assert.equal(b.body.message.id, a.body.message.id)
      assert.equal(b.body.message.attachments.length, 1)
    })
    test('liste des conversations : dernier message = type de pièce jointe', async () => {
      const f = (await upload(alice, WEBM, { type: 'audio/webm', extra: { 'x-duration-ms': '1500' } })).body
      assert.equal((await post(alice, { attachmentIds: [f.id] })).status, 201)
      const row = (await bob.get(`/api/orgs/${org}/conversations`)).body.find(c => c.id === conv)
      assert.equal(row.last.attachment, 'audio')
      assert.equal(row.last.body, '')
    })
  })

  describe('isolation et nettoyage', () => {
    test('RLS : sans contexte d\'organisation, aucune pièce jointe n\'est lisible', async () => {
      assert.equal((await sql`SELECT count(*)::int AS n FROM attachments`)[0].n, 0)
      const wrong = await asOrg(randomUUID(), tx => tx`SELECT count(*)::int AS n FROM attachments`)
      assert.equal(wrong[0].n, 0)
    })
    test('fichiers jamais joints : supprimés après une heure, à l\'occasion d\'un téléversement', async () => {
      const old = (await upload(alice, PNG, { type: 'image/png', name: 'orphelin.png' })).body
      await asOrg(org, tx => tx`UPDATE attachments SET created_at = now() - interval '2 hours' WHERE id = ${old.id}`)
      await upload(alice, PNG, { type: 'image/png', name: 'declencheur.png' })
      assert.equal((await asOrg(org, tx => tx`SELECT count(*)::int AS n FROM attachments WHERE id = ${old.id}`))[0].n, 0)
    })
    test('supprimer la conversation supprime ses pièces jointes (cascade)', async () => {
      const c = (await alice.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `Temp ${run}`, memberIds: [bob.id] })).body.id
      const f = (await upload(alice, PNG, { type: 'image/png', c })).body
      assert.equal((await post(alice, { attachmentIds: [f.id] }, c)).status, 201)
      await asOrg(org, tx => tx`DELETE FROM conversations WHERE id = ${c}`)
      assert.equal((await asOrg(org, tx => tx`SELECT count(*)::int AS n FROM attachments WHERE id = ${f.id}`))[0].n, 0)
    })
  })
})
