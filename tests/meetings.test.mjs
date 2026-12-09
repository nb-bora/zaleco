// Tests d'intégration du module Réunions : planification, enregistrement, salles de groupe.
// Serveur réellement démarré (BASE_URL) + base réelle (NUXT_DATABASE_URL, rôle applicatif soumis à la RLS) + Mailpit.
// Le serveur doit connaître NUXT_CRON_SECRET (= CRON_SECRET ci-dessous) et la migration 010 doit être appliquée.
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const ORIGIN = new URL(BASE).origin
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const CRON_SECRET = process.env.NUXT_CRON_SECRET ?? 'testsecret'
const run = Date.now().toString(36)
const wait = ms => new Promise(r => setTimeout(r, ms))
const LOCAL_IPS = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })

async function inbox(to, subject, { min = 1, timeout = 8000 } = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const r = await fetch(`${MAILPIT}/api/v1/search?limit=50&query=${encodeURIComponent(`to:"${to}"`)}`).then(r => r.json())
    const list = (r.messages ?? []).filter(m => !subject || subject.test(m.Subject))
    if (list.length >= min || Date.now() > end) return list
    await wait(150)
  }
}
const rawMail = async id => (await fetch(`${MAILPIT}/api/v1/message/${id}/raw`)).text()
const noMail = async (to, subject) => (await inbox(to, subject, { timeout: 1200 })).length === 0

class Client {
  jar = {}
  get cookie() { return Object.entries(this.jar).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ') }
  async req(method, path, body, headers = {}, raw = false) {
    const res = await fetch(BASE + path, {
      method,
      headers: { ...(raw ? {} : { 'content-type': 'application/json' }), origin: ORIGIN, cookie: this.cookie, 'user-agent': 'zaleko-tests', ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
      const k = pair.slice(0, i)
      if (k === 'zk_session' || k === 'zk_device' || k === 'zk_login') this.jar[k] = pair.slice(i + 1)
    }
    const buf = Buffer.from(await res.arrayBuffer())
    let json
    try { json = JSON.parse(buf.toString('utf8')) } catch { json = buf.toString('utf8') }
    return { status: res.status, body: json, buf, headers: res.headers }
  }
  get(p, h) { return this.req('GET', p, undefined, h) }
  post(p, b) { return this.req('POST', p, b ?? {}) }
  patch(p, b) { return this.req('PATCH', p, b ?? {}) }
  del(p) { return this.req('DELETE', p) }
  putRaw(p, buf) { return this.req('PUT', p, buf, { 'content-type': 'application/octet-stream' }, true) }
}

async function lastCode(to, re) {
  const [m] = await inbox(to, re)
  assert.ok(m, `aucun e-mail « ${re} » pour ${to}`)
  return /^(\d{6}) /.exec(m.Subject)[1]
}
async function register(name) {
  const c = new Client()
  c.email = `${name}.${run}@test.zaleko.local`
  c.password = `Tamarin-${randomUUID().slice(0, 8)}-Lagune!`
  c.name = `${name} Test`
  const r = await c.post('/api/auth/register', { email: c.email, displayName: c.name, password: c.password })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal((await c.post('/api/auth/verify', { code: await lastCode(c.email, /code de vérification/) })).status, 200)
  const me = await c.get('/api/auth/me')
  c.id = me.body.user.id
  return c
}
async function addMember(owner, org, guest) {
  const inv = await owner.post(`/api/orgs/${org}/invitations`, { email: guest.email, role: 'member' })
  assert.equal(inv.status, 201, JSON.stringify(inv.body))
  assert.equal((await guest.post(`/api/invitations/${inv.body.id}/accept`)).status, 200)
}

const inMs = ms => new Date(Date.now() + ms).toISOString()
const H = 3600_000
let A, B, C, D, org
const calls = () => `/api/orgs/${org}/calls`
// Lecture/écriture directe dans le contexte de l'organisation de test (le rôle applicatif est soumis à la RLS).
const inOrg = fn => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; return fn(tx) })
const jwtRoom = t => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).video.room

before(async () => {
  await sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ANY(${LOCAL_IPS})`
  A = await register('awa'); B = await register('bello'); C = await register('chantal'); D = await register('dieudonne')
  const r = await A.post('/api/orgs', { name: `Réunions ${run}` })
  org = r.body.id
  await addMember(A, org, B); await addMember(A, org, C) // D reste hors organisation
})
after(async () => {
  await sql`DELETE FROM auth_attempts WHERE email LIKE '%@test.zaleko.local' OR (kind = 'register' AND ip = ANY(${LOCAL_IPS}))`
  await sql.end()
})

describe('planification', () => {
  test('« en cours » : une réunion planifiée lointaine ne figure pas, une réunion imminente oui, une annulée jamais', async () => {
    const far = (await A.post(calls(), { title: 'Lointaine', scheduledAt: inMs(48 * H), inviteeIds: [B.id] })).body
    const soon = (await A.post(calls(), { title: 'Imminente', scheduledAt: inMs(5 * 60_000), inviteeIds: [B.id] })).body
    const gone = (await A.post(calls(), { title: 'Annulée vite', scheduledAt: inMs(5 * 60_000) })).body
    assert.equal((await A.del(`${calls()}/${gone.id}`)).status, 200)
    const asB = (await B.get(calls())).body.map(c => c.id)
    assert.ok(!asB.includes(far.id), 'la réunion dans 48 h ne doit pas être « en cours »')
    assert.ok(asB.includes(soon.id), 'la réunion qui ouvre dans 5 min doit apparaître')
    assert.ok(!asB.includes(gone.id), 'une réunion annulée ne doit pas apparaître')
    // Non invitée (C est membre mais pas invitée) : une réunion planifiée hors discussion ne lui est pas visible.
    const asC = (await C.get(calls())).body.map(c => c.id)
    assert.ok(!asC.includes(soon.id), 'une réunion planifiée est réservée à ses invités')
  })

  let call
  test('création : titre obligatoire, date passée refusée, invités hors organisation ignorés', async () => {
    assert.equal((await A.post(calls(), { scheduledAt: inMs(2 * H) })).status, 400)
    assert.equal((await A.post(calls(), { title: 'x', scheduledAt: inMs(-2 * H) })).status, 400)
    assert.equal((await A.post(calls(), { title: 'x', scheduledAt: inMs(400 * 24 * H) })).status, 400)
    assert.equal((await A.post(calls(), { title: 'x', description: 'sans date' })).status, 400, 'description sans date')
    const r = await A.post(calls(), { title: 'Point hebdo', description: 'Budget', scheduledAt: inMs(2 * H), durationMin: 45, inviteeIds: [B.id, D.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.invited, 1, 'D (hors organisation) n\'est pas invité')
    assert.equal(r.body.durationMin, 45)
    call = r.body
  })

  test('l\'invité reçoit un e-mail avec invitation d\'agenda (METHOD:REQUEST)', async () => {
    const [m] = await inbox(B.email, /Invitation : Point hebdo/)
    assert.ok(m, 'e-mail d\'invitation')
    const raw = await rawMail(m.ID)
    assert.ok(raw.includes('BEGIN:VCALENDAR') && raw.includes('METHOD:REQUEST') && raw.includes('SUMMARY:Point hebdo'), 'pièce agenda')
    assert.ok(raw.includes(call.code), 'code de la réunion dans le message')
    assert.ok(await noMail(D.email, /Point hebdo/), 'le non-membre ne reçoit rien')
  })

  test('visibilité : organisateur et invité la voient ; C (membre non invité) non', async () => {
    const mine = (await A.get(`/api/orgs/${org}/meetings`)).body
    assert.ok(mine.some(m => m.id === call.id && m.mine && m.invitees.length === 1))
    assert.ok((await B.get(`/api/orgs/${org}/meetings`)).body.some(m => m.id === call.id && m.myRsvp === 'pending'))
    assert.ok(!(await C.get(`/api/orgs/${org}/meetings`)).body.some(m => m.id === call.id))
    assert.equal((await A.get(`/api/orgs/${org}/meetings?scope=past`)).body.some(m => m.id === call.id), false)
  })

  test('réponse de l\'invité (RSVP) ; un non-invité reçoit 404', async () => {
    assert.equal((await B.post(`${calls()}/${call.id}/rsvp`, { rsvp: 'yes' })).status, 200)
    assert.equal((await C.post(`${calls()}/${call.id}/rsvp`, { rsvp: 'yes' })).status, 404)
    assert.equal((await B.post(`${calls()}/${call.id}/rsvp`, { rsvp: 'peut-etre' })).status, 400)
    const seen = (await A.get(`/api/orgs/${org}/meetings`)).body.find(m => m.id === call.id)
    assert.equal(seen.invitees[0].rsvp, 'yes')
  })

  test('fichier .ics : invité oui, non-invité non', async () => {
    const ok = await B.get(`${calls()}/${call.id}/ics`)
    assert.equal(ok.status, 200)
    assert.match(ok.headers.get('content-type'), /text\/calendar/)
    assert.ok(String(ok.body).includes('BEGIN:VEVENT'))
    assert.equal((await C.get(`${calls()}/${call.id}/ics`)).status, 404)
  })

  test('accès avant l\'heure : invité => 425 ; organisateur => jeton ; dans les 10 min => jeton', async () => {
    const early = await B.post(`${calls()}/${call.id}/token`)
    assert.equal(early.status, 425)
    assert.equal(early.body.data.code, 'NOT_STARTED')
    assert.equal((await A.post(`${calls()}/${call.id}/token`)).status, 200)
    const prev = (await B.get(`${calls()}/${call.id}`)).body
    assert.equal(prev.canJoin, false)
    assert.ok(prev.startsInMs > 0)
    const soon = (await A.post(calls(), { title: 'Bientôt', scheduledAt: inMs(5 * 60_000), inviteeIds: [B.id] })).body
    assert.equal((await B.post(`${calls()}/${soon.id}/token`)).status, 200)
  })

  test('modification : seul l\'organisateur ; horaire déplacé => mise à jour aux invités, ajout/retrait gérés', async () => {
    assert.equal((await B.patch(`${calls()}/${call.id}`, { title: 'pirate' })).status, 403)
    assert.equal((await A.patch(`${calls()}/${call.id}`, {})).status, 400)
    const r = await A.patch(`${calls()}/${call.id}`, { scheduledAt: inMs(3 * H), inviteeIds: [C.id] }) // B retiré, C ajouté
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.ok(await inbox(C.email, /Invitation : Point hebdo/), 'C invité')
    const [cancel] = await inbox(B.email, /Annulée : Point hebdo/)
    assert.ok(cancel, 'B retiré reçoit une annulation')
    assert.ok((await rawMail(cancel.ID)).includes('METHOD:CANCEL'))
    assert.ok(!(await B.get(`/api/orgs/${org}/meetings`)).body.some(m => m.id === call.id), 'B ne la voit plus')
    assert.ok((await C.get(`/api/orgs/${org}/meetings`)).body.some(m => m.id === call.id))
  })

  test('annulation : invités prévenus, accès refusé (410), listée dans « passées »', async () => {
    assert.equal((await C.del(`${calls()}/${call.id}`)).status, 403)
    assert.equal((await A.del(`${calls()}/${call.id}`)).status, 200)
    assert.ok((await inbox(C.email, /Annulée : Point hebdo/)).length >= 1)
    const t = await C.post(`${calls()}/${call.id}/token`)
    assert.equal(t.status, 410)
    assert.equal(t.body.data.code, 'CALL_CANCELLED')
    assert.equal((await A.get(`/api/orgs/${org}/meetings`)).body.some(m => m.id === call.id), false)
    assert.ok((await A.get(`/api/orgs/${org}/meetings?scope=past`)).body.some(m => m.id === call.id && m.cancelledAt))
    assert.equal((await A.patch(`${calls()}/${call.id}`, { title: 'zombie' })).status, 409)
  })

  test('rappel 15 min avant : secret exigé, un seul envoi, organisateur + invités', async () => {
    const r = (await A.post(calls(), { title: 'Rappel test', scheduledAt: inMs(10 * 60_000), inviteeIds: [B.id] })).body
    assert.equal((await fetch(`${BASE}/api/cron/meeting-reminders`)).status, 401)
    assert.equal((await fetch(`${BASE}/api/cron/meeting-reminders`, { headers: { authorization: 'Bearer mauvais' } })).status, 401)
    const ok = await fetch(`${BASE}/api/cron/meeting-reminders`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })
    assert.equal(ok.status, 200)
    assert.ok((await ok.json()).reminders >= 2)
    assert.ok((await inbox(B.email, /Dans quelques minutes : Rappel test/)).length === 1)
    assert.ok((await inbox(A.email, /Dans quelques minutes : Rappel test/)).length === 1)
    const again = await (await fetch(`${BASE}/api/cron/meeting-reminders`, { headers: { authorization: `Bearer ${CRON_SECRET}` } })).json()
    assert.equal(again.reminders, 0, 'pas de second rappel')
    assert.equal((await inbox(B.email, /Dans quelques minutes : Rappel test/, { timeout: 500 })).length, 1)
    void r
  })
})

describe('enregistrement', () => {
  let call, rec
  const chunk = n => Buffer.from(Array.from({ length: 1000 + n }, (_, i) => (i * 7 + n * 13) & 255))
  const chunks = [0, 1, 2].map(chunk)
  const all = Buffer.concat(chunks)

  before(async () => {
    call = (await A.post(calls(), { title: 'Réunion enregistrée', scheduledAt: inMs(5 * 60_000), inviteeIds: [B.id] })).body
  })

  test('seul l\'organisateur démarre ; un seul enregistrement actif', async () => {
    assert.equal((await B.post(`${calls()}/${call.id}/recordings`, {})).status, 403)
    const r = await A.post(`${calls()}/${call.id}/recordings`, {})
    assert.equal(r.status, 201, JSON.stringify(r.body))
    rec = r.body.id
    const twice = await A.post(`${calls()}/${call.id}/recordings`, {})
    assert.equal(twice.status, 409)
    assert.equal(twice.body.data.code, 'ALREADY_RECORDING')
  })

  test('tous les participants voient l\'indicateur « enregistrement en cours »', async () => {
    assert.equal((await B.get(`${calls()}/${call.id}/live`)).body.recording?.id, rec)
    assert.equal((await B.get(`${calls()}/${call.id}`)).body.recording, true)
  })

  test('morceaux : idempotents, réservés à celui qui enregistre, bornés', async () => {
    const put = (c, n, buf) => c.putRaw(`${calls()}/${call.id}/recordings/${rec}/chunks/${n}`, buf)
    assert.equal((await put(A, 0, chunks[0])).status, 200)
    assert.equal((await put(A, 1, chunks[1])).status, 200)
    const dup = await put(A, 1, chunks[1])
    assert.equal(dup.body.duplicate, true)
    assert.equal((await put(A, 2, chunks[2])).status, 200)
    assert.equal((await put(B, 3, chunks[0])).status, 404, 'un autre participant ne peut pas écrire')
    assert.equal((await put(A, 3, Buffer.alloc(0))).status, 400)
    assert.equal((await put(A, 4, chunks[0])).status, 200, 'morceau 4 sans le 3 : un trou')
    const [r] = await inOrg(tx => tx`SELECT size, chunk_count FROM call_recordings WHERE id = ${rec}`)
    assert.equal(Number(r.size), all.length + chunks[0].length, 'le doublon n\'est pas compté')
  })

  test('arrêt : seuls les morceaux consécutifs sont conservés (le trou est écarté)', async () => {
    assert.equal((await B.post(`${calls()}/${call.id}/recordings/${rec}/stop`, {})).status, 403)
    const s = await A.post(`${calls()}/${call.id}/recordings/${rec}/stop`, { durationMs: 42_000 })
    assert.equal(s.body.status, 'ready')
    const [r] = await inOrg(tx => tx`SELECT size, chunk_count, duration_ms FROM call_recordings WHERE id = ${rec}`)
    assert.equal(Number(r.size), all.length)
    assert.equal(r.chunk_count, 3)
    assert.equal(r.duration_ms, 42_000)
    assert.equal((await B.get(`${calls()}/${call.id}`)).body.recording, false)
    const late = await A.putRaw(`${calls()}/${call.id}/recordings/${rec}/chunks/9`, chunk(0))
    assert.equal(late.status, 409, "plus de morceau après l'arrêt")
    assert.equal(late.body.data.code, 'RECORDING_CLOSED')
  })

  test('liste : invité oui, membre non invité non', async () => {
    const mine = await B.get(`${calls()}/${call.id}/recordings`)
    assert.equal(mine.status, 200)
    assert.equal(mine.body.length, 1)
    assert.equal(mine.body[0].canDelete, false)
    assert.equal((await C.get(`${calls()}/${call.id}/recordings`)).status, 404)
  })

  test('lecture : fichier complet, plages (206), plage invalide (416), accès refusé', async () => {
    const url = `/api/orgs/${org}/recordings/${rec}/media`
    const full = await B.get(url)
    assert.equal(full.status, 200)
    assert.equal(full.headers.get('accept-ranges'), 'bytes')
    assert.ok(full.buf.equals(all), 'octets identiques à ceux envoyés')
    const part = await B.get(url, { range: 'bytes=500-1500' })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), `bytes 500-1500/${all.length}`)
    assert.ok(part.buf.equals(all.subarray(500, 1501)), 'plage à cheval sur deux morceaux')
    const tail = await B.get(url, { range: 'bytes=-100' })
    assert.ok(tail.buf.equals(all.subarray(all.length - 100)))
    const open = await B.get(url, { range: `bytes=${all.length - 10}-` })
    assert.ok(open.buf.equals(all.subarray(all.length - 10)))
    assert.equal((await B.get(url, { range: `bytes=${all.length + 5}-` })).status, 416)
    assert.equal((await C.get(url)).status, 404)
    assert.equal((await D.get(url)).status, 404)
    assert.match((await B.get(`${url}?download=1`)).headers.get('content-disposition'), /attachment/)
  })

  test('suppression : organisateur seulement ; contenu effacé', async () => {
    assert.equal((await B.del(`${calls()}/${call.id}/recordings/${rec}`)).status, 403)
    assert.equal((await A.del(`${calls()}/${call.id}/recordings/${rec}`)).status, 200)
    assert.equal((await B.get(`/api/orgs/${org}/recordings/${rec}/media`)).status, 404)
    const [{ n }] = await inOrg(tx => tx`SELECT count(*)::int AS n FROM call_recording_chunks WHERE recording_id = ${rec}`)
    assert.equal(n, 0)
  })

  test('un enregistrement abandonné (plus de morceaux depuis 2 min) ne bloque pas le suivant', async () => {
    const r1 = (await A.post(`${calls()}/${call.id}/recordings`, {})).body.id
    await A.putRaw(`${calls()}/${call.id}/recordings/${r1}/chunks/0`, chunk(0))
    await inOrg(tx => tx`UPDATE call_recordings SET last_chunk_at = now() - interval '5 minutes' WHERE id = ${r1}`)
    const r2 = await A.post(`${calls()}/${call.id}/recordings`, {})
    assert.equal(r2.status, 201)
    const [old] = await inOrg(tx => tx`SELECT status FROM call_recordings WHERE id = ${r1}`)
    assert.equal(old.status, 'ready', 'l\'ancien est clos avec ce qui avait été reçu')
    await A.post(`${calls()}/${call.id}/recordings/${r2.body.id}/stop`, {})
  })

  test('terminer la réunion clôt un enregistrement ouvert', async () => {
    const x = (await A.post(calls(), { title: 'Fin', scheduledAt: inMs(5 * 60_000) })).body
    const r = (await A.post(`${calls()}/${x.id}/recordings`, {})).body.id
    await A.putRaw(`${calls()}/${x.id}/recordings/${r}/chunks/0`, chunk(0))
    assert.equal((await A.post(`${calls()}/${x.id}/end`)).status, 200)
    const [row] = await inOrg(tx => tx`SELECT status FROM call_recordings WHERE id = ${r}`)
    assert.equal(row.status, 'ready')
    assert.ok((await A.get(`/api/orgs/${org}/meetings?scope=past`)).body.some(m => m.id === x.id && m.recordings === 1))
  })
})

describe('salles de groupe', () => {
  let call, r1, r2
  const base = () => `${calls()}/${call.id}/breakouts`
  before(async () => { call = (await A.post(calls(), { title: 'Atelier' })).body })

  test('définition : organisateur seulement ; une seule salle par personne ; membres de l\'organisation seulement', async () => {
    const rooms = [{ name: 'Salle 1', memberIds: [B.id] }, { name: 'Salle 2', memberIds: [C.id] }]
    assert.equal((await B.req('PUT', base(), { rooms })).status, 403)
    assert.equal((await A.req('PUT', base(), { rooms: [] })).status, 400)
    assert.equal((await A.req('PUT', base(), { rooms: [{ name: 'a', memberIds: [B.id] }, { name: 'b', memberIds: [B.id] }] })).status, 400)
    assert.equal((await A.req('PUT', base(), { rooms: [{ name: 'a', memberIds: [D.id] }] })).status, 400)
    const ok = await A.req('PUT', base(), { rooms, selfSelect: false })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.status, 'draft')
    ;[r1, r2] = ok.body.rooms.map(r => r.id)
    assert.deepEqual(ok.body.rooms[0].members.map(m => m.id), [B.id])
  })

  test('avant l\'ouverture : aucun jeton de salle de groupe', async () => {
    const t = await B.post(`${base()}/${r1}/token`)
    assert.equal(t.status, 409)
    assert.equal(t.body.data.code, 'BREAKOUTS_CLOSED')
    assert.equal((await B.post(`${base()}/open`)).status, 403)
  })

  test('ouverture : chacun voit SA salle seulement ; l\'organisateur voit tout', async () => {
    const o = await A.post(`${base()}/open`)
    assert.equal(o.status, 200, JSON.stringify(o.body))
    assert.equal(o.body.status, 'open')
    assert.equal((await A.post(`${base()}/open`)).status, 409, 'déjà ouvertes')
    const b = (await B.get(`${calls()}/${call.id}/live`)).body.breakouts
    assert.equal(b.status, 'open')
    assert.equal(b.mine, r1)
    assert.equal(b.rooms.length, 1, 'B ne voit pas la salle des autres')
    assert.equal(b.rooms[0].members, undefined, 'ni la liste des membres')
    const a = (await A.get(`${calls()}/${call.id}/live`)).body.breakouts
    assert.equal(a.rooms.length, 2)
    assert.ok(a.rooms.every(r => Array.isArray(r.members)))
    assert.equal((await A.req('PUT', base(), { rooms: [{ name: 'x', memberIds: [] }] })).status, 409, 'pas de redéfinition à chaud')
  })

  test('jetons : salle assignée seulement, isolée de la salle principale ; l\'organisateur visite toutes les salles', async () => {
    const tb = await B.post(`${base()}/${r1}/token`)
    assert.equal(tb.status, 200)
    assert.equal(jwtRoom(tb.body.token), `${call.id}:${r1}`)
    assert.notEqual(jwtRoom(tb.body.token), call.id)
    assert.equal(tb.body.breakout.name, 'Salle 1')
    assert.equal((await B.post(`${base()}/${r2}/token`)).status, 403)
    assert.equal((await C.post(`${base()}/${r1}/token`)).status, 403)
    assert.equal((await A.post(`${base()}/${r1}/token`)).status, 200)
    assert.equal((await A.post(`${base()}/${r2}/token`)).status, 200)
    assert.equal((await D.post(`${base()}/${r1}/token`)).status, 404, 'hors organisation')
    assert.equal(jwtRoom((await B.post(`${calls()}/${call.id}/token`)).body.token), call.id, 'retour à la salle principale toujours possible')
  })

  test('déplacement à chaud et message de l\'organisateur', async () => {
    assert.equal((await B.post(`${base()}/assign`, { userId: C.id, breakoutId: r1 })).status, 403)
    const m = await A.post(`${base()}/assign`, { userId: C.id, breakoutId: r1 })
    assert.equal(m.status, 200)
    assert.equal((await C.post(`${base()}/${r1}/token`)).status, 200)
    assert.equal((await C.post(`${base()}/${r2}/token`)).status, 403)
    assert.equal((await A.post(`${base()}/assign`, { userId: C.id, breakoutId: randomUUID() })).status, 404)
    assert.equal((await A.post(`${base()}/broadcast`, { message: 'Plus que 5 minutes !' })).status, 200)
    const live = (await B.get(`${calls()}/${call.id}/live`)).body.breakouts
    assert.equal(live.message.text, 'Plus que 5 minutes !')
    assert.equal((await B.post(`${base()}/broadcast`, { message: 'x' })).status, 403)
  })

  test('fermeture : compte à rebours puis retour ; après l\'échéance les jetons sont refusés', async () => {
    const c = await A.post(`${base()}/close`, { graceSec: 30 })
    assert.equal(c.status, 200)
    assert.equal(c.body.status, 'closing')
    assert.ok(new Date(c.body.closingAt).getTime() > Date.now())
    assert.equal((await B.post(`${base()}/${r1}/token`)).status, 200, 'encore ouvertes pendant le compte à rebours')
    await inOrg(tx => tx`UPDATE calls SET breakouts_closing_at = now() - interval '1 second' WHERE id = ${call.id}`)
    const after = (await B.get(`${calls()}/${call.id}/live`)).body.breakouts
    assert.equal(after.status, 'draft')
    assert.equal((await B.post(`${base()}/${r1}/token`)).status, 409)
    assert.equal(after.message, null, 'le message est effacé')
  })

  test('réouverture avec minuterie, puis choix libre', async () => {
    const o = await A.post(`${base()}/open`, { durationMin: 10 })
    assert.equal(o.status, 200)
    const ms = new Date(o.body.closingAt).getTime() - Date.now()
    assert.ok(ms > 9 * 60_000 && ms <= 10 * 60_000)
    await inOrg(tx => tx`UPDATE calls SET breakouts_closing_at = now() - interval '1 second' WHERE id = ${call.id}`)
    await B.get(`${calls()}/${call.id}/live`) // laisse l'échéance refermer les salles
    assert.equal((await A.req('PUT', base(), { selfSelect: true, rooms: [{ name: 'Libre 1', memberIds: [] }, { name: 'Libre 2', memberIds: [] }] })).status, 200)
    await A.post(`${base()}/open`)
    const live = (await C.get(`${calls()}/${call.id}/live`)).body.breakouts
    assert.equal(live.rooms.length, 2, 'en choix libre, les salles sont listées')
    assert.equal(live.mine, null)
    assert.equal((await C.post(`${base()}/${live.rooms[1].id}/token`)).status, 200, 'C choisit sa salle')
    assert.equal((await C.get(`${calls()}/${call.id}/live`)).body.breakouts.mine, live.rooms[1].id)
  })

  test('terminer la réunion : plus aucun accès aux salles', async () => {
    assert.equal((await A.post(`${calls()}/${call.id}/end`)).status, 200)
    assert.equal((await B.get(`${calls()}/${call.id}/live`)).status, 410)
  })
})

describe('isolation (RLS, rôle applicatif sans privilège spécial)', () => {
  test('sans contexte d\'organisation : aucune ligne des nouvelles tables', async () => {
    for (const t of ['call_invitees', 'call_recordings', 'call_recording_chunks', 'call_breakouts', 'call_breakout_members']) {
      const [{ n }] = await sql.unsafe(`SELECT count(*)::int AS n FROM ${t}`)
      assert.equal(n, 0, `${t} visible sans contexte`)
    }
  })
  test('autre organisation : rien de visible ; insertion forcée refusée', async () => {
    const other = (await D.post('/api/orgs', { name: `Autre ${run}` })).body.id
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.org_id', ${other}, true)`
      const [{ n }] = await tx`SELECT (SELECT count(*) FROM call_recordings) + (SELECT count(*) FROM call_breakouts) + (SELECT count(*) FROM call_invitees) AS n`
      assert.equal(Number(n), 0)
    })
    await assert.rejects(sql.begin(async (tx) => {
      await tx`SELECT set_config('app.org_id', ${other}, true)`
      await tx`INSERT INTO call_breakouts (org_id, call_id, position, name) VALUES (${org}, ${randomUUID()}, 1, 'x')`
    }))
  })
  test('portée « rappels » : limitée aux réunions à venir, non annulées, sans fuite hors transaction', async () => {
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.cron', 'on', true)`
      const rows = await tx`SELECT scheduled_at, cancelled_at, ended_at FROM calls`
      assert.ok(rows.every(r => r.scheduled_at && !r.cancelled_at && !r.ended_at), 'seules les réunions à rappeler')
      const msgs = await tx`SELECT 1 FROM messages LIMIT 1`
      assert.equal(msgs.length, 0, 'le mode cron ne donne accès à aucune autre table')
    })
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM calls`
    assert.equal(n, 0, 'le mode cron ne persiste pas après la transaction')
  })
})
