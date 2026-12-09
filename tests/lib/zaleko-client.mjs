// Client HTTP minimal pour les tests d'intégration : cookies de session, en-tête Origin, comptes de test vérifiés par e-mail.
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

export const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const wait = ms => new Promise(r => setTimeout(r, ms))

export async function inbox(to, subject, { timeout = 8000 } = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const r = await fetch(`${MAILPIT}/api/v1/search?limit=50&query=${encodeURIComponent(`to:"${to}"`)}`).then(r => r.json())
    const list = (r.messages ?? []).filter(m => !subject || subject.test(m.Subject))
    if (list.length || Date.now() > end) return list
    await wait(150)
  }
}

export class Client {
  jar = {}
  get cookie() { return Object.entries(this.jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ') }
  async req(method, path, body) {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', origin: new URL(BASE).origin, cookie: this.cookie, 'user-agent': 'zaleko-tests' },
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
    return { status: res.status, body: json, text, headers: res.headers }
  }
  get(p) { return this.req('GET', p) }
  post(p, b) { return this.req('POST', p, b ?? {}) }
  patch(p, b) { return this.req('PATCH', p, b) }
  put(p, b) { return this.req('PUT', p, b) }
  del(p) { return this.req('DELETE', p) }
}

/** Crée un compte vérifié (inscription + code e-mail). */
export async function register(name, run) {
  const c = new Client()
  c.email = `${name}.${run}@test.zaleko.local`
  c.password = `Tamarin-${randomUUID().slice(0, 8)}-Lagune!`
  const r = await c.post('/api/auth/register', { email: c.email, displayName: `${name} Test`, password: c.password })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  const [m] = await inbox(c.email, /code de vérification/)
  assert.ok(m, 'code de vérification reçu')
  assert.equal((await c.post('/api/auth/verify', { code: /^(\d{6}) /.exec(m.Subject)[1] })).status, 200)
  c.id = (await c.get('/api/auth/me')).body.user.id
  return c
}

export async function addMember(owner, org, guest) {
  const inv = await owner.post(`/api/orgs/${org}/invitations`, { email: guest.email, role: 'member' })
  assert.equal(inv.status, 201, JSON.stringify(inv.body))
  assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 200)
}

export const LOCAL_IPS = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
