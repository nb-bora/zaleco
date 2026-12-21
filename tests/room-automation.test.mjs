// Tests d'intégration : remplacement automatique, libération des salles inutilisées, planning quotidien, statistiques d'usage.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, inbox, register, BASE } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const at = (day, hh, mm = 0) => `2027-${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`
const SECRET = process.env.NUXT_CRON_SECRET ?? 'testsecret'
const cron = (q = '') => fetch(`${BASE}/api/cron/meeting-reminders${q}`, { headers: { authorization: `Bearer ${SECRET}` } }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }))

async function world(tag, n = 3) {
  const A = await register(`${tag}adm`, run)
  const users = []
  for (let i = 0; i < n; i++) users.push(await register(`${tag}u${i}`, run))
  const org = (await A.get('/api/auth/me')).body.orgs[0].id
  for (const u of users) await addMember(A, org, u)
  const building = async (code, floors = ['1']) => (await A.post(`/api/orgs/${org}/buildings`, { code: `${code}-${run}`, addressLines: ['1 rue'], country: 'CM', floors })).body
  const room = async (name, b, capacity, extra = {}) => {
    const r = await A.post(`/api/orgs/${org}/resources`, { name, category: 'conference_room', buildingId: b.id, floorName: '1', capacity, ...extra })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body
  }
  const settings = (r, over = {}) => A.put(`/api/orgs/${org}/resources/${r.id}/booking-settings`, { autoAccept: 'conflict_free', shareLevel: 'free_busy', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, notifyDaily: false, exemptRelease: false, managerIds: [], ...over })
  const meet = (c, over = {}) => c.post(`/api/orgs/${org}/calls`, { title: `Réu ${tag} ${run}`, scheduledAt: at('03-02', 9), durationMin: 60, ...over })
  return { A, users, org, building, room, settings, meet }
}

describe('remplacement automatique d\'une salle refusée', () => {
  let w, B, C, R1, R2, R3, R4, R5, R6, vc
  before(async () => {
    w = await world('rep', 3); [B, C] = w.users
    const h1 = await w.building('H1'); const h2 = await w.building('H2')
    vc = (await w.A.post(`/api/orgs/${w.org}/features`, { name: `Visio ${run}`, kind: 'videoconference' })).body
    const f = { featureIds: [vc.id] }
    R1 = await w.room('Petite', h1, 4, f); R2 = await w.room('Moyenne', h1, 6, f)
    R3 = await w.room('SansVisio', h1, 6); R4 = await w.room('Manuelle', h1, 5, f)
    R5 = await w.room('Grande', h1, 10, f); R6 = await w.room('AutreBatiment', h2, 6, f)
    await w.settings(R4, { autoAccept: 'manual' })
  })

  test('même bâtiment, mêmes équipements audio/vidéo, assez de places, taille raisonnable : la plus petite convenable', async () => {
    const m1 = await w.meet(B, { resourceIds: [R1.id] })
    assert.equal(m1.body.bookings[0].outcomes[0].status, 'accepted')
    const m2 = await w.meet(C, { resourceIds: [R1.id], inviteeIds: [B.id, w.A.id], title: `Remplacée ${run}` })
    assert.equal(m2.status, 201, JSON.stringify(m2.body))
    const out = m2.body.bookings[0].outcomes[0]
    assert.equal(out.status, 'declined'); assert.match(out.replacedBy, /Moyenne/, 'ni la salle sans visio, ni la salle « sur approbation », ni la trop grande, ni l\'autre bâtiment')
    const list = await C.get(`/api/orgs/${w.org}/meetings?from=${encodeURIComponent(at('03-01', 0))}&to=${encodeURIComponent(at('03-04', 0))}`)
    const mine = list.body.find(m => m.id === m2.body.id)
    assert.equal(mine.bookings.length, 1, 'la salle refusée disparaît, seule la salle de remplacement reste')
    assert.equal(mine.bookings[0].resourceId, R2.id); assert.equal(mine.bookings[0].status, 'accepted')
    assert.equal(mine.bookings[0].autoAction, 'replaced'); assert.match(mine.bookings[0].replacedName, /Petite/)
    const [mail] = await inbox(C.email, /Salle remplacée/)
    assert.ok(mail, "l'organisateur est prévenu du remplacement")
  })

  test('aucune salle convenable (la seule candidate est déjà prise) : refusée, pas remplacée', async () => {
    const m3 = await w.meet(B, { resourceIds: [R1.id], inviteeIds: [C.id, w.A.id], title: `Sans remplaçante ${run}` })
    const out = m3.body.bookings[0].outcomes[0]
    assert.equal(out.status, 'declined'); assert.equal(out.replacedBy, undefined)
  })

  test('assez de places : avec 7 participants, la salle de 6 est trop petite, celle de 10 convient', async () => {
    const day = at('03-03', 9)
    assert.equal((await w.meet(B, { scheduledAt: day, resourceIds: [R1.id] })).body.bookings[0].outcomes[0].status, 'accepted')
    const guests = await Promise.all([1, 2, 3, 4].map(i => register(`repg${i}`, run)))
    for (const g of guests) await addMember(w.A, w.org, g)
    const m = await w.meet(C, { scheduledAt: day, resourceIds: [R1.id], inviteeIds: [B.id, w.A.id, ...guests.map(g => g.id)], title: `Sept ${run}` })
    assert.equal(m.status, 201, JSON.stringify(m.body))
    assert.match(m.body.bookings[0].outcomes[0].replacedBy, /Grande/)
  })

  test('désactivé dans les réglages de l\'organisation : refus simple', async () => {
    assert.equal((await B.put(`/api/orgs/${w.org}/calendar-settings`, { releaseUnused: false, autoreplace: false })).status, 403)
    assert.equal((await w.A.put(`/api/orgs/${w.org}/calendar-settings`, { releaseUnused: false, autoreplace: false })).status, 200)
    const cs = (await B.get(`/api/orgs/${w.org}/calendar-settings`)).body; assert.equal(cs.releaseUnused, false); assert.equal(cs.autoreplace, false)
    const a = await w.meet(B, { scheduledAt: at('03-04', 9), resourceIds: [R1.id] })
    const b = await w.meet(C, { scheduledAt: at('03-04', 9), resourceIds: [R1.id] })
    assert.equal(b.body.bookings[0].outcomes[0].status, 'declined'); assert.equal(b.body.bookings[0].outcomes[0].replacedBy, undefined)
    assert.equal(a.body.bookings[0].outcomes[0].status, 'accepted')
  })
})

describe('libération des salles inutilisées', () => {
  let w, B, C, D, rooms, firstId
  before(async () => {
    w = await world('rel', 3); [B, C, D] = w.users
    const b = await w.building('RL')
    rooms = { plain: await w.room('Ordinaire', b, 4), big: await w.room('Grande', b, 20), exempt: await w.room('Exemptée', b, 4), solo: await w.room('Solo', b, 4), longm: await w.room('Longue', b, 4), mixed: await w.room('Mixte', b, 4), soon: await w.room('Proche', b, 4) }
    await w.settings(rooms.exempt, { exemptRelease: true })
    await w.A.put(`/api/orgs/${w.org}/calendar-settings`, { releaseUnused: false, autoreplace: false })
  })
  const decline = async (c, callId) => assert.equal((await c.post(`/api/orgs/${w.org}/calls/${callId}/rsvp`, { rsvp: 'no' })).status, 200)
  const statusOf = async (c, id) => (await c.get(`/api/orgs/${w.org}/meetings?from=${encodeURIComponent(at('04-01', 0))}&to=${encodeURIComponent(at('04-03', 0))}`)).body.find(m => m.id === id).bookings[0]

  test('désactivée par défaut : rien n\'est libéré, même si tout le monde a décliné', async () => {
    const m = await w.meet(B, { scheduledAt: at('04-01', 9), resourceIds: [rooms.plain.id], inviteeIds: [C.id] })
    firstId = m.body.id
    await decline(C, m.body.id)
    const r = await cron()
    assert.equal(r.status, 200)
    assert.equal((await statusOf(B, m.body.id)).status, 'accepted')
  })

  test('cron : refusé sans secret', async () => {
    assert.equal((await fetch(`${BASE}/api/cron/meeting-reminders`)).status, 401)
  })

  test('activée : libérée quand tous les invités ont décliné ; exclusions respectées', async () => {
    assert.equal((await w.A.put(`/api/orgs/${w.org}/calendar-settings`, { releaseUnused: true, autoreplace: false })).status, 200)
    const mk = (room, over = {}) => w.meet(B, { scheduledAt: at('04-02', 9), resourceIds: [room.id], inviteeIds: [C.id], ...over })
    const plain = await w.meet(B, { scheduledAt: at('04-01', 9), resourceIds: [rooms.plain.id], inviteeIds: [C.id] }).catch(() => null)
    const ids = {}
    ids.big = (await mk(rooms.big)).body.id
    ids.exempt = (await mk(rooms.exempt)).body.id
    ids.solo = (await mk(rooms.solo, { inviteeIds: [] })).body.id
    ids.longm = (await mk(rooms.longm, { durationMin: 300 })).body.id
    ids.mixed = (await mk(rooms.mixed, { inviteeIds: [C.id, D.id] })).body.id
    const soon = await w.meet(B, { scheduledAt: new Date(Date.now() + 5 * 60_000).toISOString(), resourceIds: [rooms.soon.id], inviteeIds: [C.id] })
    ids.soon = soon.body.id
    for (const id of [ids.big, ids.exempt, ids.longm, ids.soon]) await decline(C, id)
    await decline(C, ids.mixed) // D n'a pas répondu
    const before = (await statusOf(B, ids.big)).status
    assert.equal(before, 'accepted')
    // Le serveur lance aussi cette tâche chaque minute (plugin reminders) : s'il passe juste avant, ce cron-ci ne libère plus rien.
    // On vérifie donc l'état des réservations, pas le compteur de cet appel.
    const r = await cron()
    assert.equal(r.status, 200)
    // la première réunion (04-01, ordinaire) a été libérée maintenant que l'option est active
    // Recherche par identifiant : une seconde réunion au même titre et au même créneau a été refusée pour conflit.
    const first = await statusOf(C, firstId)
    assert.equal(first.status, 'declined'); assert.equal(first.autoAction, 'released')
    assert.match(first.reason, /Libérée automatiquement/)
    for (const [k, why] of [['big', '20 places ou plus'], ['exempt', 'salle exemptée'], ['solo', 'aucun invité'], ['longm', 'plus de 4 h'], ['mixed', 'un invité n\'a pas répondu']]) {
      assert.equal((await statusOf(B, ids[k])).status, 'accepted', `non libérée : ${why}`)
    }
    const soonRows = (await B.get(`/api/orgs/${w.org}/meetings?from=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 3600_000).toISOString())}`)).body.find(m => m.id === ids.soon)
    assert.equal(soonRows.bookings[0].status, 'accepted', 'non libérée : commence dans moins de 10 minutes')
    const [mail] = await inbox(B.email, /Salle refusée/)
    assert.ok(mail, "l'organisateur est prévenu")
  })

  test('une fois libérée, la salle est de nouveau réservable', async () => {
    const m = await w.meet(D, { scheduledAt: at('04-01', 9), resourceIds: [rooms.plain.id] })
    assert.equal(m.body.bookings[0].outcomes[0].status, 'accepted')
  })

  test('un invité qui change d\'avis avant l\'exécution : rien n\'est libéré', async () => {
    const m = await w.meet(B, { scheduledAt: at('04-02', 14), resourceIds: [rooms.solo.id], inviteeIds: [C.id] })
    await decline(C, m.body.id)
    assert.equal((await C.post(`/api/orgs/${w.org}/calls/${m.body.id}/rsvp`, { rsvp: 'yes' })).status, 200)
    await cron()
    assert.equal((await statusOf(B, m.body.id)).status, 'accepted')
  })
})

describe('planning quotidien', () => {
  test('envoyé une fois par jour aux gestionnaires abonnés', async (t) => {
    if (new Date().getUTCHours() >= 23) return t.skip('trop près de minuit UTC : le « jour » de la réunion pourrait changer')
    const w = await world('day', 2); const [B, M] = w.users
    const b = await w.building('DY'); const room = await w.room('Du jour', b, 6)
    assert.equal((await w.settings(room, { notifyDaily: true, managerIds: [M.id] })).status, 200)
    const mk = await w.meet(B, { scheduledAt: new Date(Date.now() + 3 * 60_000).toISOString(), resourceIds: [room.id], title: `Aujourd'hui ${run}` })
    assert.equal(mk.body.bookings[0].outcomes[0].status, 'accepted')
    const first = await cron('?dailyAfterHour=0')
    assert.ok(first.body.daily >= 1)
    const [mail] = await inbox(M.email, /Planning du jour/)
    assert.ok(mail, 'le gestionnaire reçoit le planning')
    const raw = await (await fetch(`${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1/message/${mail.ID}`)).json()
    assert.match(raw.Text + raw.HTML, /Aujourd/)
    const again = await inbox(M.email, /Planning du jour/, { timeout: 500 })
    await cron('?dailyAfterHour=0')
    assert.equal((await inbox(M.email, /Planning du jour/, { timeout: 800 })).length, again.length, 'pas de second envoi le même jour')
  })
})

describe('statistiques d\'usage', () => {
  let w, B, C, room
  before(async () => {
    w = await world('ins', 2); [B, C] = w.users
    const b = await w.building('IN'); room = await w.room('Mesurée', b, 10)
    await w.A.put(`/api/orgs/${w.org}/calendar-settings`, { releaseUnused: false, autoreplace: false })
  })
  const url = (q = '') => `/api/orgs/${w.org}/resources/insights?from=2027-03-01&to=2027-03-07${q}`

  test('calculs : réservations, heures, taux d\'utilisation, occupation, annulées, refusées', async () => {
    const d = await w.meet(B, { scheduledAt: at('03-01', 9), resourceIds: [room.id], inviteeIds: [C.id, w.A.id] })
    assert.equal(d.body.bookings[0].outcomes[0].status, 'accepted')
    await w.meet(C, { scheduledAt: at('03-01', 9, 30), resourceIds: [room.id] }) // refusée : conflit
    assert.equal((await w.meet(B, { scheduledAt: at('03-02', 9), durationMin: 120, resourceIds: [room.id] })).body.bookings[0].outcomes[0].status, 'accepted')
    const cancelled = await w.meet(B, { scheduledAt: at('03-03', 9), resourceIds: [room.id] })
    await B.del(`/api/orgs/${w.org}/calls/${cancelled.body.id}`)
    await w.meet(B, { scheduledAt: at('03-20', 9), resourceIds: [room.id] }) // hors période
    const r = await w.A.get(url())
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const row = r.body.find(x => x.resourceId === room.id)
    assert.equal(row.bookings, 2)
    assert.equal(row.hoursBooked, 3)
    assert.equal(row.utilizationPct, 7.5, '180 min sur 5 jours ouvrés de 8 h')
    assert.equal(row.avgPeople, 2)         // 3 personnes (organisateur + 2 invités) et 1 (organisateur seul)
    assert.equal(row.avgOccupancyPct, 20)
    assert.equal(row.cancelled, 1)
    assert.equal(row.declined, 1)
    assert.equal(row.released, 0)
  })

  test('export CSV', async () => {
    const r = await w.A.get(url('&format=csv'))
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type'), /text\/csv/)
    const lines = r.text.split('\r\n')
    assert.match(lines[0], /^Resource Id,Autogenerated name,Building Id,Floor Name,Capacity,Bookings,Hours booked,Utilization %/)
    assert.ok(lines.some(l => l.startsWith(room.id)))
  })

  test('réservé aux administrateurs ; période bornée et valide', async () => {
    assert.equal((await B.get(url())).status, 403)
    assert.equal((await w.A.get(`/api/orgs/${w.org}/resources/insights?from=2027-03-07&to=2027-03-01`)).status, 400)
    assert.equal((await w.A.get(`/api/orgs/${w.org}/resources/insights?from=2026-01-01&to=2027-06-01`)).status, 400)
    assert.equal((await w.A.get(`/api/orgs/${w.org}/resources/insights?from=pas&to=2027-06-01`)).status, 400)
  })
})
