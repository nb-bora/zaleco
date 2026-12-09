// Tests d'intégration de la plage de dates des réunions (calendrier) : GET /api/orgs/:orgId/meetings?from&to.
// Serveur réel (BASE_URL), base réelle, Mailpit.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const q = (from, to) => `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`

describe('calendrier : plage de réunions', () => {
  let A, B, org, m1, m3
  before(async () => {
    A = await register('calorga', run)
    B = await register('calinvite', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
    // Mars 2027 : une réunion invitée à B, une annulée (sans invité), et une en avril, hors plage.
    m1 = (await A.post(`/api/orgs/${org}/calls`, { title: `Cal1 ${run}`, scheduledAt: '2027-03-10T10:00:00Z', inviteeIds: [B.id] })).body
    m3 = (await A.post(`/api/orgs/${org}/calls`, { title: `Cal3 ${run}`, scheduledAt: '2027-03-11T09:00:00Z' })).body
    assert.equal((await A.del(`/api/orgs/${org}/calls/${m3.id}`)).status, 200)
    await A.post(`/api/orgs/${org}/calls`, { title: `Cal4 ${run}`, scheduledAt: '2027-04-02T10:00:00Z' })
  })

  test('renvoie les réunions de la plage, annulées comprises, en ordre chronologique', async () => {
    const r = await A.get(`/api/orgs/${org}/meetings${q('2027-03-01T00:00:00Z', '2027-04-01T00:00:00Z')}`)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const ids = r.body.map(m => m.id)
    assert.ok(ids.includes(m1.id))
    assert.ok(ids.includes(m3.id), 'la réunion annulée reste affichée (barrée)')
    assert.ok(!r.body.some(m => m.title === `Cal4 ${run}`), 'hors plage : exclue')
    const times = r.body.map(m => new Date(m.scheduledAt).getTime())
    assert.deepEqual(times, [...times].sort((a, b) => a - b))
    assert.ok(r.body.find(m => m.id === m3.id).cancelledAt, 'marquée annulée')
  })

  test('la borne de fin est exclue, la borne de début incluse', async () => {
    const r = await A.get(`/api/orgs/${org}/meetings${q('2027-03-10T10:00:00Z', '2027-03-10T10:00:01Z')}`)
    assert.deepEqual(r.body.map(m => m.id), [m1.id])
    const none = await A.get(`/api/orgs/${org}/meetings${q('2027-03-10T10:00:01Z', '2027-03-10T12:00:00Z')}`)
    assert.equal(none.body.length, 0)
  })

  test('un invité ne voit que les réunions qui le concernent', async () => {
    const r = await B.get(`/api/orgs/${org}/meetings${q('2027-03-01T00:00:00Z', '2027-04-01T00:00:00Z')}`)
    assert.equal(r.status, 200)
    const ids = r.body.map(m => m.id)
    assert.ok(ids.includes(m1.id))
    assert.ok(!ids.includes(m3.id), 'réunion non invitée : invisible')
  })

  test('paramètres incomplets ou plage invalide : 400', async () => {
    assert.equal((await A.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent('2027-03-01T00:00:00Z')}`)).status, 400)
    assert.equal((await A.get(`/api/orgs/${org}/meetings${q('2027-03-10T00:00:00Z', '2027-03-10T00:00:00Z')}`)).status, 400)
    assert.equal((await A.get(`/api/orgs/${org}/meetings${q('2027-01-01T00:00:00Z', '2027-06-01T00:00:00Z')}`)).status, 400)
    assert.equal((await A.get(`/api/orgs/${org}/meetings${q('pas-une-date', '2027-06-01T00:00:00Z')}`)).status, 400)
  })

  test('la liste « à venir » ne change pas', async () => {
    const r = await A.get(`/api/orgs/${org}/meetings?scope=upcoming`)
    assert.equal(r.status, 200)
    assert.ok(r.body.some(m => m.id === m1.id))
    assert.ok(!r.body.some(m => m.id === m3.id), 'annulée : absente de « à venir »')
  })
})
