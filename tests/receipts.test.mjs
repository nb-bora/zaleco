// Tests d'intégration : remise, lecture, présence et confidentialité des messages.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('messages : remis, lu, en ligne', () => {
  let A, B, C, org, conv, group
  const base = (c = conv) => `/api/orgs/${org}/conversations/${c}`
  const send = async (who, body, c = conv) => (await who.post(`${base(c)}/messages`, { clientMsgId: randomUUID(), body })).body.message
  /** Ce que A voit des autres participants de la conversation. */
  const receiptsOf = async (who, c = conv) => (await who.get(`${base(c)}/messages?after=0`)).body
  const row = async (who, c) => (await who.get(`/api/orgs/${org}/conversations`)).body.find(x => x.id === c)

  before(async () => {
    A = await register('rcpA', run); B = await register('rcpB', run); C = await register('rcpC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    conv = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    group = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `Groupe ${run}`, memberIds: [B.id, C.id] })).body.id
  })

  test('un message envoyé n’est ni remis ni lu tant que le destinataire n’a rien synchronisé', async () => {
    const m = await send(A, 'Bonjour')
    const r = (await receiptsOf(A)).receipts
    assert.equal(r.length, 1)
    assert.equal(r[0].id, B.id)
    assert.ok(r[0].deliveredSeq < m.seq, 'pas encore remis')
    assert.ok(r[0].readSeq < m.seq, 'pas encore lu')
  })

  test('remis : dès que le destinataire synchronise sa liste de conversations (sans ouvrir la conversation)', async () => {
    const m = await send(A, 'Tu es là ?')
    await B.get(`/api/orgs/${org}/conversations`) // la liste vaut remise
    const r = (await receiptsOf(A)).receipts[0]
    assert.ok(r.deliveredSeq >= m.seq, 'remis')
    assert.ok(r.readSeq < m.seq, 'mais pas lu')
  })

  test('lu : quand le destinataire marque la conversation lue', async () => {
    const m = await send(A, 'Message à lire')
    assert.equal((await B.post(`${base()}/read`, { seq: m.seq })).status, 200)
    const r = (await receiptsOf(A)).receipts[0]
    assert.ok(r.readSeq >= m.seq && r.deliveredSeq >= m.seq)
  })

  test('liste des conversations : seuils « remis à tous » et « lu par tous » (groupe : le plus en retard décide)', async () => {
    const m = await send(A, 'À tout le groupe', group)
    await B.get(`/api/orgs/${org}/conversations`)
    let x = await row(A, group)
    assert.ok(x.peersDelivered < m.seq, 'C n’a pas synchronisé : pas remis à tous')
    await C.get(`/api/orgs/${org}/conversations`)
    x = await row(A, group)
    assert.ok(x.peersDelivered >= m.seq, 'remis à tous')
    assert.ok(x.peersRead < m.seq, 'pas lu')
    await B.post(`${base(group)}/read`, { seq: m.seq })
    x = await row(A, group)
    assert.ok(x.peersRead < m.seq, 'C n’a pas lu : pas lu par tous')
    await C.post(`${base(group)}/read`, { seq: m.seq })
    x = await row(A, group)
    assert.ok(x.peersRead >= m.seq, 'lu par tous')
  })

  test('présence : « en ligne » après une activité, avec dernière connexion', async () => {
    await B.get('/api/auth/me')
    const p = (await receiptsOf(A)).presence[0]
    assert.equal(p.id, B.id)
    assert.equal(p.online, true)
    assert.ok(p.lastSeenAt && Date.now() - new Date(p.lastSeenAt).getTime() < 60_000)
    const member = (await row(A, conv)).members.find(m => m.id === B.id)
    assert.equal(member.online, true)
  })

  test('confidentialité des confirmations de lecture : masquer les siennes empêche aussi de voir celles des autres', async () => {
    const m = await send(A, 'Secret de lecture')
    assert.equal((await B.patch('/api/auth/me', { shareReceipts: false })).status, 200)
    await B.post(`${base()}/read`, { seq: m.seq })
    const seenByA = (await receiptsOf(A)).receipts[0]
    assert.equal(seenByA.readSeq, null, 'B ne révèle pas sa lecture')
    assert.ok(seenByA.deliveredSeq >= m.seq, 'la remise reste visible')
    assert.equal((await row(A, conv)).peersRead, null)
    // Réciprocité : B ne voit pas non plus quand A lit.
    const mb = await send(B, 'Réponse de B')
    await A.post(`${base()}/read`, { seq: mb.seq })
    assert.equal((await receiptsOf(B)).receipts[0].readSeq, null)
    assert.equal((await B.patch('/api/auth/me', { shareReceipts: true })).status, 200)
    assert.ok((await receiptsOf(A)).receipts[0].readSeq >= m.seq, 'rétabli : la lecture est de nouveau visible')
  })

  test('confidentialité de la présence : masquée, ni « en ligne » ni dernière connexion, et réciproque', async () => {
    assert.equal((await B.patch('/api/auth/me', { sharePresence: false })).status, 200)
    const p = (await receiptsOf(A)).presence[0]
    assert.equal(p.online, false)
    assert.equal(p.lastSeenAt, null)
    const q = (await receiptsOf(B)).presence[0]
    assert.equal(q.online, false, 'B qui masque sa présence ne voit pas celle de A')
    assert.equal(q.lastSeenAt, null)
    assert.equal((await row(A, conv)).members.find(m => m.id === B.id).online, false)
    assert.equal((await B.patch('/api/auth/me', { sharePresence: true })).status, 200)
  })

  test('profil : les réglages sont exposés et la mise à jour vide est refusée', async () => {
    const me = (await B.get('/api/auth/me')).body.user
    assert.equal(me.sharePresence, true)
    assert.equal(me.shareReceipts, true)
    assert.equal((await B.patch('/api/auth/me', {})).status, 400)
    assert.equal((await B.patch('/api/auth/me', { sharePresence: 'oui' })).status, 400)
  })

  test('hors ligne : sans activité récente la personne n’est plus « en ligne », sa dernière connexion reste connue', async () => {
    const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} })
    try {
      const old = new Date(Date.now() - 3 * 3600_000)
      await sql`UPDATE users SET last_seen_at = ${old} WHERE id = ${C.id}`
      const p = (await receiptsOf(A, group)).presence.find(x => x.id === C.id)
      assert.equal(p.online, false)
      assert.equal(new Date(p.lastSeenAt).getTime(), old.getTime())
      assert.equal((await row(A, group)).members.find(m => m.id === C.id).online, false)
    } finally { await sql.end() }
  })
})
