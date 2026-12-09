// Tests d'intégration : salle d'attente, verrouillage, retrait, refus et modération (migration 011).
// Serveur réel (BASE_URL) + base réelle (NUXT_DATABASE_URL, rôle applicatif soumis à la RLS). Les contrôles
// d'entrée passent avant toute connexion LiveKit : sans participant connecté, les coupures de micro sont sans effet mais valides.
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const ORIGIN = new URL(BASE).origin
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const run = Date.now().toString(36)
const wait = ms => new Promise(r => setTimeout(r, ms))
const LOCAL_IPS = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })

async function inbox(to, subject, { timeout = 8000 } = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const r = await fetch(`${MAILPIT}/api/v1/search?limit=50&query=${encodeURIComponent(`to:"${to}"`)}`).then(r => r.json())
    const list = (r.messages ?? []).filter(m => !subject || subject.test(m.Subject))
    if (list.length || Date.now() > end) return list
    await wait(150)
  }
}

class Client {
  jar = {}
  get cookie() { return Object.entries(this.jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ') }
  async req(method, path, body) {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: this.cookie, 'user-agent': 'zaleko-tests' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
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
  del(p) { return this.req('DELETE', p) }
}

async function register(name) {
  const c = new Client()
  c.email = `${name}.adm.${run}@test.zaleko.local`
  c.password = `Tamarin-${randomUUID().slice(0, 8)}-Lagune!`
  const r = await c.post('/api/auth/register', { email: c.email, displayName: `${name} Adm`, password: c.password })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  const [m] = await inbox(c.email, /code de vérification/)
  assert.ok(m, 'code de vérification reçu')
  assert.equal((await c.post('/api/auth/verify', { code: /^(\d{6}) /.exec(m.Subject)[1] })).status, 200)
  c.id = (await c.get('/api/auth/me')).body.user.id
  return c
}
async function addMember(owner, org, guest) {
  const inv = await owner.post(`/api/orgs/${org}/invitations`, { email: guest.email, role: 'member' })
  assert.equal(inv.status, 201, JSON.stringify(inv.body))
  assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 200)
}

let HOST, GUEST, THIRD, FOURTH, org, call
const base = () => `/api/orgs/${org}/calls/${call.id}`
const tokenOf = c => c.post(`/api/orgs/${org}/calls/${call.code}/token`)
const moderate = (body, c = HOST) => c.post(`${base()}/moderate`, body)
// Accès direct à la base dans le contexte de l'organisation (le rôle applicatif est soumis à la RLS).
const inOrg = fn => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; return fn(tx) })
const admissionRow = userId => inOrg(tx => tx`SELECT status FROM call_admissions WHERE call_id = ${call.id} AND user_id = ${userId}`)
// Place une personne en attente, qu'elle ait déjà une ligne ou non.
const setWaiting = userId => inOrg(tx => tx`INSERT INTO call_admissions (org_id, call_id, user_id, status) VALUES (${org}, ${call.id}, ${userId}, 'waiting')
  ON CONFLICT (call_id, user_id) DO UPDATE SET status = 'waiting', decided_at = NULL`)

before(async () => {
  await sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ANY(${LOCAL_IPS})`
  HOST = await register('hote'); GUEST = await register('invite'); THIRD = await register('tiers'); FOURTH = await register('quatre')
  org = (await HOST.post('/api/orgs', { name: `Admission ${run}` })).body.id
  await addMember(HOST, org, GUEST); await addMember(HOST, org, THIRD); await addMember(HOST, org, FOURTH)
  call = (await HOST.post(`/api/orgs/${org}/calls`, { title: 'Comité' })).body
  assert.ok(call.id && call.code, JSON.stringify(call))
})
after(async () => {
  await sql`DELETE FROM auth_attempts WHERE email LIKE '%@test.zaleko.local' OR (kind = 'register' AND ip = ANY(${LOCAL_IPS}))`
  await sql.end()
})

describe('entrée dans la réunion', () => {
  test("sans salle d'attente, un membre entre immédiatement et l'organisateur aussi", async () => {
    const g = await tokenOf(GUEST)
    assert.equal(g.status, 200, JSON.stringify(g.body))
    assert.equal(g.body.status, 'admitted')
    assert.ok(g.body.token)
    assert.equal((await tokenOf(HOST)).status, 200)
  })

  test("une personne retirée ne peut plus entrer, et ne peut revenir qu'après une nouvelle demande", async () => {
    assert.equal((await moderate({ action: 'remove', userId: GUEST.id })).status, 200)
    const blocked = await tokenOf(GUEST)
    assert.equal(blocked.status, 403)
    assert.equal(blocked.body.data?.code, 'REMOVED')
    assert.equal((await GUEST.post(`${base()}/admission`)).status, 200)
    // la demande repasse en attente : l'organisateur doit accepter
    assert.equal((await tokenOf(GUEST)).status, 202)
    assert.equal((await moderate({ action: 'admit', userId: GUEST.id })).status, 200)
    assert.equal((await tokenOf(GUEST)).status, 200)
  })

  test("la salle d'attente : l'entrée attend, l'organisateur voit la demande, puis admet", async () => {
    assert.equal((await moderate({ action: 'waiting-room', enabled: true })).status, 200)
    const w = await tokenOf(THIRD)
    assert.equal(w.status, 202)
    assert.deepEqual(w.body, { status: 'waiting' })
    const live = (await HOST.get(`${base()}/live`)).body
    assert.equal(live.settings.waitingRoom, true)
    assert.ok(live.waiting.some(p => p.id === THIRD.id), "la demande est visible de l'organisateur")
    assert.deepEqual((await GUEST.get(`${base()}/live`)).body.waiting, [], "un participant ne voit pas la file d'attente")
    assert.equal((await moderate({ action: 'admit', userId: THIRD.id })).status, 200)
    assert.equal((await tokenOf(THIRD)).status, 200)
  })

  test("refus : la personne en attente reçoit un refus explicite et peut redemander", async () => {
    await setWaiting(THIRD.id)
    const denied = await moderate({ action: 'deny', userId: THIRD.id })
    assert.equal(denied.status, 200)
    assert.equal(denied.body.affected, 1, 'une demande en attente a bien été refusée')
    const r = await tokenOf(THIRD)
    assert.equal(r.status, 403)
    assert.equal(r.body.data?.code, 'DENIED')
    assert.equal((await THIRD.post(`${base()}/admission`)).status, 200)
    assert.equal((await tokenOf(THIRD)).status, 202)
  })

  test('annuler sa demande supprime la ligne en attente', async () => {
    assert.equal((await THIRD.del(`${base()}/admission`)).status, 200)
    assert.equal((await admissionRow(THIRD.id)).length, 0)
  })

  test("verrouillage : aucune nouvelle entrée, mais un participant déjà admis peut revenir", async () => {
    assert.equal((await moderate({ action: 'waiting-room', enabled: false })).status, 200)
    assert.equal((await moderate({ action: 'lock', enabled: true })).status, 200)
    const r = await tokenOf(FOURTH)
    assert.equal(r.status, 423)
    assert.equal(r.body.data?.code, 'LOCKED')
    assert.equal((await FOURTH.post(`${base()}/admission`)).status, 423, 'demander à entrer est refusé aussi')
    assert.equal((await tokenOf(GUEST)).status, 200, 'GUEST était admis avant le verrou')
    assert.equal((await HOST.get(`${base()}/live`)).body.settings.locked, true)
    assert.equal((await moderate({ action: 'lock', enabled: false })).status, 200)
    assert.equal((await tokenOf(FOURTH)).status, 200, "déverrouillé, salle d'attente désactivée : entrée directe")
  })

  test('tout admettre : toutes les demandes en attente passent', async () => {
    await moderate({ action: 'waiting-room', enabled: true })
    await setWaiting(THIRD.id)
    const r = await moderate({ action: 'admit-all' })
    assert.equal(r.body.affected, 1, 'la demande de THIRD est admise')
    assert.equal((await tokenOf(THIRD)).status, 200)
    await moderate({ action: 'waiting-room', enabled: false })
  })
})

describe('modération', () => {
  test("seul l'organisateur peut modérer", async () => {
    const r = await moderate({ action: 'mute-all' }, GUEST)
    assert.equal(r.status, 403)
  })

  test("l'organisateur ne peut pas se viser lui-même", async () => {
    assert.equal((await moderate({ action: 'remove', userId: HOST.id })).status, 400)
  })

  test('coupure de micro : un participant absent de la salle est accepté sans erreur', async () => {
    const r = await moderate({ action: 'mute', userId: GUEST.id })
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, true)
  })

  test("coupure de tous les micros : les autres participants sont comptés", async () => {
    const r = await moderate({ action: 'mute-all' })
    assert.equal(r.status, 200)
    assert.equal(typeof r.body.affected, 'number')
  })

  test('une action de modération est journalisée', async () => {
    const rows = await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.org_id', ${org}, true)`
      return tx`SELECT action FROM audit_log WHERE target = ${call.id} AND action LIKE 'call.%'`
    })
    assert.ok(rows.some(r => r.action === 'call.remove'))
    assert.ok(rows.some(r => r.action === 'call.lock'))
  })

  test('une réunion terminée ne se modère plus', async () => {
    const c = (await HOST.post(`/api/orgs/${org}/calls`, { title: 'Brève' })).body
    assert.equal((await HOST.post(`/api/orgs/${org}/calls/${c.id}/end`)).status, 200)
    const r = await HOST.post(`/api/orgs/${org}/calls/${c.id}/moderate`, { action: 'mute-all' })
    assert.equal(r.status, 410, "une réunion terminée n'accepte plus aucune action")
  })
})
