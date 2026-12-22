// Tests d'intégration : messages favoris (privés).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('messages : favoris', () => {
  let A, B, C, org, conv, other
  const url = (c = conv) => `/api/orgs/${org}/conversations/${c}/messages`
  const send = async (who, body, c = conv) => (await who.post(url(c), { clientMsgId: randomUUID(), body })).body.message
  const star = (who, seq, c = conv) => who.put(`${url(c)}/${seq}/star`)
  const unstar = (who, seq, c = conv) => who.del(`${url(c)}/${seq}/star`)
  const list = async who => (await who.get(`/api/orgs/${org}/starred`)).body
  const read = async (who, seq, c = conv) => (await who.get(`${url(c)}?after=${seq - 1}&limit=1`)).body.messages[0]

  before(async () => {
    A = await register('stA', run); B = await register('stB', run); C = await register('stC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    conv = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    other = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `Groupe ${run}`, memberIds: [B.id, C.id] })).body.id
  })

  test('un message neuf n’est pas favori ; le mettre en favori ne se voit que de soi', async () => {
    const m = await send(B, 'Code : 1234')
    assert.equal((await read(A, m.seq)).starred, false)
    const r = await star(A, m.seq)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body, { seq: m.seq, starred: true })
    assert.equal((await read(A, m.seq)).starred, true)
    assert.equal((await read(B, m.seq)).starred, false, 'l’auteur ne voit pas que A l’a mis en favori')
  })

  test('mettre deux fois / retirer deux fois : sans effet, pas de nouvelle révision', async () => {
    const m = await send(A, 'Idempotent')
    await star(A, m.seq)
    const rev = (await A.get(`${url()}?limit=1`)).body.rev
    assert.equal((await star(A, m.seq)).status, 200)
    assert.equal((await A.get(`${url()}?limit=1`)).body.rev, rev)
    assert.equal((await unstar(A, m.seq)).status, 200)
    const rev2 = (await A.get(`${url()}?limit=1`)).body.rev
    assert.ok(rev2 > rev, 'retirer est une modification (mes autres appareils la reçoivent)')
    assert.equal((await unstar(A, m.seq)).status, 200)
    assert.equal((await A.get(`${url()}?limit=1`)).body.rev, rev2)
    assert.equal((await read(A, m.seq)).starred, false)
  })

  test('le flux de modifications signale le favori à mes autres appareils, pas à autrui comme favori', async () => {
    const m = await send(B, 'Suivi')
    const before = (await A.get(`${url()}?limit=1`)).body.rev
    await star(A, m.seq)
    const feed = (await A.get(`${url()}?after=${m.seq}&sinceRev=${before}`)).body
    assert.deepEqual(feed.changed.map(c => [c.seq, c.starred]), [[m.seq, true]])
    const asB = (await B.get(`${url()}?after=${m.seq}&sinceRev=${before}`)).body
    assert.deepEqual(asB.changed.map(c => [c.seq, c.starred]), [[m.seq, false]])
  })

  test('la liste des favoris : les miens seulement, tous les groupes, du plus récemment ajouté au plus ancien', async () => {
    const x = await send(B, 'Premier favori')
    const y = await send(A, 'Deuxième favori', other)
    await star(A, x.seq)
    await new Promise(r => setTimeout(r, 15))
    await star(A, y.seq, other)
    const mine = await list(A)
    const found = mine.filter(s => (s.conversationId === conv && s.seq === x.seq) || (s.conversationId === other && s.seq === y.seq))
    assert.deepEqual(found.map(s => s.body), ['Deuxième favori', 'Premier favori'])
    assert.equal(found[0].conversationId, other)
    assert.equal(found[1].senderId, B.id)
    assert.equal(found[1].senderName, 'stB Test')
    assert.ok(found[0].starredAt && found[0].createdAt)
    assert.deepEqual((await list(C)).filter(s => s.conversationId === other), [], 'C n’a rien mis en favori')
  })

  test('la liste ignore un message supprimé pour moi ; supprimer pour tous le retire de TOUS les favoris', async () => {
    const m = await send(A, 'Sera effacé')
    const n = await send(B, 'Sera masqué')
    await star(A, m.seq); await star(B, m.seq); await star(A, n.seq)
    await B.del(`${url()}/${m.seq}?scope=all`) // pas l’auteur : refusé
    assert.equal((await A.del(`${url()}/${m.seq}?scope=all`)).status, 200)
    assert.ok(!(await list(A)).some(s => s.seq === m.seq && s.conversationId === conv))
    assert.ok(!(await list(B)).some(s => s.seq === m.seq && s.conversationId === conv))
    assert.ok((await list(A)).some(s => s.seq === n.seq && s.conversationId === conv))
    await A.del(`${url()}/${n.seq}?scope=me`)
    assert.ok(!(await list(A)).some(s => s.seq === n.seq && s.conversationId === conv))
  })

  test('un message supprimé ne peut plus être mis en favori (409)', async () => {
    const m = await send(A, 'Fantôme')
    await A.del(`${url()}/${m.seq}?scope=all`)
    const r = await star(A, m.seq)
    assert.equal(r.status, 409)
    assert.equal(r.body.data?.code, 'MESSAGE_DELETED')
  })

  test('404 : message inexistant ou non-participant ; 400 : numéro invalide', async () => {
    const m = await send(A, 'Entre nous')
    assert.equal((await star(A, 999999)).status, 404)
    assert.equal((await unstar(A, 999999)).status, 404)
    assert.equal((await star(C, m.seq)).status, 404)
    assert.equal((await unstar(C, m.seq)).status, 404)
    assert.equal((await A.put(`${url()}/abc/star`)).status, 400)
  })

  test('la liste exige une session et une appartenance à l’organisation', async () => {
    const res = await fetch(`${process.env.BASE_URL ?? 'http://localhost:3000'}/api/orgs/${org}/starred`)
    assert.ok([401, 403].includes(res.status), String(res.status))
    const D = await register('stD', run)
    const r = await D.get(`/api/orgs/${org}/starred`)
    assert.ok([403, 404].includes(r.status), String(r.status))
  })
})
