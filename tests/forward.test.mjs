// Tests d'intégration : message transféré (mention « Transféré »).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('messages : transférer', () => {
  let A, B, C, org, direct, group
  const url = c => `/api/orgs/${org}/conversations/${c}/messages`
  const post = (who, c, extra) => who.post(url(c), { clientMsgId: randomUUID(), ...extra })

  before(async () => {
    A = await register('fwA', run); B = await register('fwB', run); C = await register('fwC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    direct = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    group = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `Groupe ${run}`, memberIds: [B.id, C.id] })).body.id
  })

  test('un message ordinaire n’est pas « transféré »', async () => {
    const r = await post(A, direct, { body: 'Salut' })
    assert.equal(r.status, 201)
    assert.equal(r.body.message.forwarded, false)
  })

  test('forwarded: true : la mention est enregistrée et vue de tous, dans l’historique comme dans le flux', async () => {
    const r = await post(A, group, { body: 'Salut', forwarded: true })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.message.forwarded, true)
    for (const who of [A, B, C]) {
      const m = (await who.get(`${url(group)}?after=${r.body.message.seq - 1}`)).body.messages[0]
      assert.equal(m.forwarded, true)
      assert.equal(m.body, 'Salut')
    }
  })

  test('renvoi du même clientMsgId : pas de doublon, mention conservée', async () => {
    const clientMsgId = randomUUID()
    const first = await A.post(url(direct), { clientMsgId, body: 'Une fois', forwarded: true })
    const again = await A.post(url(direct), { clientMsgId, body: 'Une fois', forwarded: true })
    assert.equal(again.status, 200)
    assert.equal(again.body.duplicate, true)
    assert.equal(again.body.message.seq, first.body.message.seq)
    assert.equal(again.body.message.forwarded, true)
  })

  test('valeur invalide refusée (400) ; un non-participant ne peut pas transférer vers la conversation (404)', async () => {
    assert.equal((await post(A, direct, { body: 'x', forwarded: 'oui' })).status, 400)
    assert.equal((await post(C, direct, { body: 'x', forwarded: true })).status, 404)
  })

  test('la liste des conversations reflète le message transféré comme dernier message', async () => {
    await post(B, group, { body: 'Dernier transféré', forwarded: true })
    const row = (await A.get(`/api/orgs/${org}/conversations`)).body.find(c => c.id === group)
    assert.equal(row.last.body, 'Dernier transféré')
  })
})
