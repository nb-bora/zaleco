// Tests d'intégration : reprise de l'agenda d'une personne qui part, limites d'usage.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { addMember, inbox, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })
after(() => sql.end())
const at = (day, hh) => `2027-${day}T${String(hh).padStart(2, '0')}:00:00Z`
const inOrg = (org, fn) => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; return fn(tx) })

describe('reprise de l\'agenda', () => {
  let A, B, C, D, org, ids = {}
  const mk = (c, over) => c.post(`/api/orgs/${org}/calls`, { title: `Reprise ${run}`, scheduledAt: at('08-03', 9), durationMin: 30, ...over })
  const list = async (c, from = '08-01', to = '09-30') => (await c.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at(from, 0))}&to=${encodeURIComponent(at(to, 0))}`)).body
  const handover = (c, userId, body = {}) => c.post(`/api/orgs/${org}/members/${userId}/calendar-handover`, body)

  before(async () => {
    A = await register('hvA', run); B = await register('hvB', run); C = await register('hvC', run); D = await register('hvD', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    for (const u of [B, C, D]) await addMember(A, org, u)
    const bld = (await A.post(`/api/orgs/${org}/buildings`, { code: 'HV', name: 'Siège', addressLines: ['1 rue X'], country: 'CM', floors: ['1'] })).body
    const room = (await A.post(`/api/orgs/${org}/resources`, { name: 'Salle', category: 'conference_room', buildingId: bld.id, floorName: '1', capacity: 6 })).body
    const r = async (key, p) => { const x = await p; assert.equal(x.status, 201, `${key}: ${JSON.stringify(x.body)}`); ids[key] = x.body.id; ids[`${key}Series`] = x.body.seriesId }
    await r('withGuest', mk(B, { scheduledAt: at('08-03', 9), inviteeIds: [D.id] }))
    await r('solo', mk(B, { scheduledAt: at('08-03', 11) }))
    await r('roomOnly', mk(B, { scheduledAt: at('08-04', 9), resourceIds: [room.id] }))
    await r('soloSeries', mk(B, { scheduledAt: at('08-10', 9), recurrence: { freq: 'weekly', count: 3 } }))
    await r('guestSeries', mk(B, { scheduledAt: at('08-11', 9), recurrence: { freq: 'weekly', count: 3 }, inviteeIds: [D.id] }))
    await r('others', mk(D, { scheduledAt: at('08-05', 9), inviteeIds: [B.id] }))
    await r('past', mk(B, { scheduledAt: at('08-06', 9), inviteeIds: [D.id] }))
    await inOrg(org, tx => tx`UPDATE calls SET scheduled_at = now() - interval '2 days' WHERE id = ${ids.past}`)
    await A.put(`/api/orgs/${org}/resources/${room.id}/booking-settings`, { autoAccept: 'conflict_free', shareLevel: 'free_busy', notifyScheduled: true, notifyChanged: true, notifyCancelled: true, managerIds: [B.id] })
    ids.group = (await B.post(`/api/orgs/${org}/groups`, { name: `Seul ${run}`, memberIds: [D.id] })).body.id
    await B.post(`/api/orgs/${org}/status-blocks`, { kind: 'ooo', startsAt: new Date(Date.now() - 3600_000).toISOString(), endsAt: new Date(Date.now() + 3 * 3600_000).toISOString() })
  })

  test('droits et validations', async () => {
    assert.equal((await handover(C, B.id)).status, 403, 'membre ordinaire')
    assert.equal((await handover(A, '00000000-0000-4000-8000-000000000000')).status, 404)
    assert.equal((await handover(A, A.id, { transferTo: C.id })).status, 409, 'propriétaire')
    assert.equal((await handover(A, B.id, { transferTo: B.id })).status, 400, 'vers soi-même')
    assert.equal((await handover(A, B.id, { transferTo: '00000000-0000-4000-8000-000000000000' })).status, 400, 'destinataire inconnu')
    assert.equal((await handover(A, B.id, { transferTo: 'nope' })).status, 400)
  })

  test('réunions à venir : avec invités ou salle confiées, les autres annulées ; séries entières ; passé intact', async () => {
    const r = await handover(A, B.id, { transferTo: C.id })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body, { transferred: 5, cancelled: 4, series: 2, left: 1, managedResources: 1, groups: 1 })
    const mine = await list(C)
    const get = id => mine.find(x => x.id === id)
    for (const k of ['withGuest', 'roomOnly']) assert.deepEqual({ k, c: get(ids[k])?.creatorName, mine: get(ids[k])?.mine }, { k, c: C.displayName ?? get(ids[k])?.creatorName, mine: true })
    assert.equal(get(ids.withGuest).cancelledAt, null)
    assert.deepEqual(get(ids.withGuest).invitees.map(i => i.id), [D.id], 'les invités restent')
    assert.equal(mine.filter(x => x.seriesId === ids.guestSeriesSeries && x.mine && !x.cancelledAt).length, 3, 'série confiée entière')
    const bView = await list(B)
    assert.equal(bView.filter(x => x.id === ids.solo)[0].cancelledAt !== null, true, 'sans invité : annulée')
    assert.equal(bView.filter(x => x.seriesId === ids.soloSeriesSeries).every(x => x.cancelledAt), true, 'série seule annulée entière')
    const [past] = await inOrg(org, tx => tx`SELECT created_by, cancelled_at FROM calls WHERE id = ${ids.past}`)
    assert.deepEqual({ by: past.created_by, c: past.cancelled_at }, { by: B.id, c: null }, 'passé : reste à la personne, non annulé')
    const dView = await list(D)
    assert.deepEqual(dView.find(x => x.id === ids.others).invitees.map(i => i.id), [], 'retirée des réunions des autres')
  })

  test('salles, groupes et statuts de la personne', async () => {
    const [m] = await inOrg(org, tx => tx`SELECT count(*)::int AS n FROM resource_managers WHERE user_id = ${B.id}`)
    assert.equal(m.n, 0)
    const members = (await C.get(`/api/orgs/${org}/groups/${ids.group}`)).body.members
    assert.deepEqual(members.map(x => [x.id, x.role]).sort(), [[C.id, 'manager'], [D.id, 'member']].sort(), 'le groupe passe au nouvel organisateur')
    assert.equal((await B.get(`/api/orgs/${org}/status-blocks`)).body.length, 0)
  })

  test('e-mail au nouvel organisateur ; deuxième reprise sans effet', async () => {
    const mail = await inbox(C.email, /reprenez/i)
    assert.ok(mail, 'le nouvel organisateur est prévenu')
    const r = await handover(A, B.id, { transferTo: C.id })
    assert.deepEqual(r.body, { transferred: 0, cancelled: 0, series: 0, left: 0, managedResources: 0, groups: 0 })
  })

  test('par défaut, le demandeur reprend les réunions', async () => {
    const m = await mk(D, { scheduledAt: at('09-07', 9), inviteeIds: [C.id] })
    assert.equal((await handover(A, D.id)).body.transferred >= 1, true)
    const mine = await list(A, '09-01', '09-30')
    assert.equal(mine.find(x => x.id === m.body.id).mine, true)
  })
})

describe('limites d\'usage', () => {
  let A, org
  test('au-delà de 1000 réunions par 24 h : 429 ; l\'usage est lisible', async () => {
    A = await register('hvQ', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    const uid = A.id
    await inOrg(org, tx => tx`
      INSERT INTO calls (org_id, code, created_by, created_at)
      SELECT ${org}, chr(97 + i % 26) || chr(97 + i / 26 % 26) || chr(97 + i / 676 % 26) || '-zzzz-zzz', ${uid}, now() FROM generate_series(1, 998) AS i`)
    const u = (await A.get(`/api/orgs/${org}/my-usage`)).body
    assert.deepEqual({ w: u.windowHours, e: u.events, i: u.invitations }, { w: 24, e: { used: 998, limit: 1000 }, i: { used: 0, limit: 2000 } })
    const mk = over => A.post(`/api/orgs/${org}/calls`, { title: 'Q', scheduledAt: at('10-04', 9), ...over })
    const tooMany = await mk({ recurrence: { freq: 'daily', count: 3 } })
    assert.equal(tooMany.status, 429, JSON.stringify(tooMany.body)); assert.match(tooMany.body.message ?? tooMany.body.statusMessage ?? '', /1000/)
    assert.equal((await mk({ scheduledAt: at('10-05', 9) })).status, 201)
    assert.equal((await mk({ scheduledAt: at('10-06', 9) })).status, 201, '1000 atteintes exactement')
    assert.equal((await mk({ scheduledAt: at('10-07', 9) })).status, 429)
    assert.equal((await A.post(`/api/orgs/${org}/calls`, {})).status, 429, 'réunion instantanée comprise')
  })
})
