// Tests d'intégration : ordre du jour et compte rendu d'une réunion (droits, dates d'ouverture, fin, annulation).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('ordre du jour et compte rendu', () => {
  let A, B, C, org, meetingId

  before(async () => {
    A = await register('notesorga', run)
    B = await register('notesinv', run)
    C = await register('notesout', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
    await addMember(A, org, C)
    // Réunion à venir (2027) : l'ordre du jour est ouvert, le compte rendu ne l'est pas encore.
    const r = await A.post(`/api/orgs/${org}/calls`, { title: `Notes ${run}`, scheduledAt: '2027-04-20T09:00:00Z', durationMin: 60, inviteeIds: [B.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    meetingId = r.body.id
  })

  const notes = (client, id = meetingId) => client.get(`/api/orgs/${org}/calls/${id}/notes`)
  const put = (client, body, id = meetingId) => client.put(`/api/orgs/${org}/calls/${id}/notes`, body)

  test('un invité lit les notes mais ne peut pas les rédiger', async () => {
    const r = await notes(B)
    assert.equal(r.status, 200)
    assert.equal(r.body.canEdit, false)
    assert.equal(r.body.started, false)
    assert.equal(r.body.agenda, null)
    assert.equal((await put(B, { agenda: 'Je modifie' })).status, 403)
  })

  test('l\'organisateur rédige l\'ordre du jour, que l\'invité lit', async () => {
    const r = await put(A, { agenda: '1. Budget\n2. Recrutement' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const seen = await notes(B)
    assert.equal(seen.body.agenda, '1. Budget\n2. Recrutement')
    assert.equal((await notes(A)).body.canEdit, true)
  })

  test('le compte rendu ne s\'ouvre qu\'au début de la réunion', async () => {
    const r = await put(A, { minutes: 'Décision : on embauche.' })
    assert.equal(r.status, 409)
    assert.match(r.body.message ?? r.body.data?.message ?? '', /début/)
  })

  test('un texte trop long, ou une requête vide, est refusé', async () => {
    assert.equal((await put(A, { agenda: 'x'.repeat(5001) })).status, 400)
    assert.equal((await put(A, {})).status, 400)
  })

  test('une personne hors de la réunion n\'y a pas accès', async () => {
    assert.equal((await notes(C)).status, 404)
  })

  test('une fois la réunion terminée : l\'ordre du jour est figé, le compte rendu s\'ouvre', async () => {
    const ended = await A.post(`/api/orgs/${org}/calls/${meetingId}/end`, {})
    assert.equal(ended.status, 200, JSON.stringify(ended.body))

    const locked = await put(A, { agenda: 'Trop tard' })
    assert.equal(locked.status, 409)

    const minutes = await put(A, { minutes: 'Décision : on embauche deux personnes.' })
    assert.equal(minutes.status, 200, JSON.stringify(minutes.body))
    const seen = await notes(B)
    assert.equal(seen.body.minutes, 'Décision : on embauche deux personnes.')
    assert.equal(seen.body.started, true)
    assert.ok(seen.body.minutesUpdatedAt)
  })

  test('effacer le compte rendu remet le champ à vide', async () => {
    assert.equal((await put(A, { minutes: null })).status, 200)
    assert.equal((await notes(B)).body.minutes, null)
  })

  test('une réunion annulée ne se rédige plus', async () => {
    const m = await A.post(`/api/orgs/${org}/calls`, { title: `Annulée ${run}`, scheduledAt: '2027-05-03T09:00:00Z', durationMin: 30, inviteeIds: [B.id] })
    assert.equal(m.status, 201)
    await A.del(`/api/orgs/${org}/calls/${m.body.id}`)
    assert.equal((await put(A, { agenda: 'Après annulation' }, m.body.id)).status, 409)
  })
})
