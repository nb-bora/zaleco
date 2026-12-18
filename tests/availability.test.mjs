// Tests d'intégration : disponibilité des invités (plages occupées uniquement, aucun titre révélé).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const DAY = '2027-04-05'

describe('disponibilité des invités', () => {
  let A, B, C, org, meetingId

  before(async () => {
    A = await register('avaorga', run)
    B = await register('avainv', run)
    C = await register('avafree', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
    await addMember(A, org, C)
    // Réunion de B de 09:00 à 10:00 UTC.
    const r = await A.post(`/api/orgs/${org}/calls`, { title: `Occupé ${run}`, scheduledAt: `${DAY}T09:00:00Z`, durationMin: 60, inviteeIds: [B.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    meetingId = r.body.id
  })

  const check = (from, to, ids, extra = '', who = A) => {
    const qs = new URLSearchParams({ from, to, userIds: ids.join(',') })
    return who.get(`/api/orgs/${org}/availability?${qs}${extra}`)
  }

  test('une réunion qui chevauche le créneau rend l\'invité occupé, sans titre', async () => {
    // Vu par un simple membre : sans titre (partage par défaut « libre/occupé »).
    const r = await check(`${DAY}T09:30:00Z`, `${DAY}T10:30:00Z`, [B.id, C.id], '', C)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body.busy, [{ userId: B.id, start: `${DAY}T09:00:00.000Z`, end: `${DAY}T10:00:00.000Z` }])
    assert.equal(JSON.stringify(r.body).includes(run), false, 'le titre de la réunion n\'est pas révélé')
  })

  test('un créneau qui commence à la fin de la réunion est libre (bornes non incluses)', async () => {
    const r = await check(`${DAY}T10:00:00Z`, `${DAY}T11:00:00Z`, [B.id])
    assert.deepEqual(r.body.busy, [])
  })

  test('la réunion en cours de modification peut être exclue', async () => {
    const r = await check(`${DAY}T09:30:00Z`, `${DAY}T10:30:00Z`, [B.id], `&exclude=${meetingId}`)
    assert.deepEqual(r.body.busy, [])
  })

  test('l\'organisateur est occupé par les réunions qu\'il organise', async () => {
    const r = await check(`${DAY}T09:30:00Z`, `${DAY}T10:30:00Z`, [A.id])
    assert.equal(r.body.busy.length, 1)
  })

  test('une réunion annulée ne rend plus occupé', async () => {
    const m = await A.post(`/api/orgs/${org}/calls`, { title: `Annulée ${run}`, scheduledAt: `${DAY}T14:00:00Z`, durationMin: 60, inviteeIds: [C.id] })
    assert.equal(m.status, 201)
    const before = await check(`${DAY}T14:00:00Z`, `${DAY}T15:00:00Z`, [C.id])
    assert.equal(before.body.busy.length, 1)
    await A.del(`/api/orgs/${org}/calls/${m.body.id}`)
    const after = await check(`${DAY}T14:00:00Z`, `${DAY}T15:00:00Z`, [C.id])
    assert.deepEqual(after.body.busy, [])
  })

  test('personne demandée : liste vide ou identifiant inconnu n\'ont aucun effet', async () => {
    assert.deepEqual((await check(`${DAY}T09:00:00Z`, `${DAY}T10:00:00Z`, [])).body, { busy: [], hidden: [] })
    const unknown = await check(`${DAY}T09:00:00Z`, `${DAY}T10:00:00Z`, ['00000000-0000-4000-8000-000000000000'])
    assert.deepEqual(unknown.body, { busy: [], hidden: [] })
  })

  test('plage invalide ou identifiant mal formé : 400', async () => {
    assert.equal((await check(`${DAY}T10:00:00Z`, `${DAY}T09:00:00Z`, [B.id])).status, 400, 'fin avant début')
    assert.equal((await check(`${DAY}T00:00:00Z`, '2027-04-09T23:00:00Z', [B.id])).status, 400, 'plus de 48 h')
    assert.equal((await check(`${DAY}T09:00:00Z`, `${DAY}T10:00:00Z`, ['pas-un-uuid'])).status, 400)
  })
})
