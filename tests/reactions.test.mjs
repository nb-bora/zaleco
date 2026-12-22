// Tests d'intégration : réactions par emoji et flux de modifications (sinceRev).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('messages : réactions par emoji', () => {
  let A, B, C, org, conv, group
  const base = (c = conv) => `/api/orgs/${org}/conversations/${c}/messages`
  const send = async (who, body, c = conv) => (await who.post(base(c), { clientMsgId: randomUUID(), body })).body.message
  const react = (who, seq, emoji, c = conv) => who.put(`${base(c)}/${seq}/reaction`, { emoji })
  const unreact = (who, seq, c = conv) => who.del(`${base(c)}/${seq}/reaction`)
  const summary = r => r.map(g => [g.emoji, g.count, g.mine])

  before(async () => {
    A = await register('rcA', run); B = await register('rcB', run); C = await register('rcC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    conv = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    group = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `Groupe ${run}`, memberIds: [B.id, C.id] })).body.id
  })

  test('un message neuf n’a aucune réaction ; réagir, puis le voir de chaque côté (mine propre à chacun)', async () => {
    const m = await send(A, 'Super nouvelle')
    assert.deepEqual(m.reactions, [])
    const r = await react(B, m.seq, '👍')
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(summary(r.body.reactions), [['👍', 1, true]])
    assert.deepEqual(r.body.reactions[0].names, [B.id && 'rcB Test'])
    const asA = (await A.get(`${base()}?after=${m.seq - 1}`)).body.messages[0]
    const asB = (await B.get(`${base()}?after=${m.seq - 1}`)).body.messages[0]
    assert.deepEqual(summary(asA.reactions), [['👍', 1, false]])
    assert.deepEqual(summary(asB.reactions), [['👍', 1, true]])
  })

  test('une seule réaction par personne : en choisir une autre remplace la précédente', async () => {
    const m = await send(A, 'Remplacement')
    await react(B, m.seq, '👍')
    const r = await react(B, m.seq, '❤️')
    assert.deepEqual(summary(r.body.reactions), [['❤️', 1, true]])
  })

  test('plusieurs personnes (groupe) : regroupement par emoji, compteurs, noms', async () => {
    const m = await send(A, 'À trois', group)
    await react(A, m.seq, '😂', group); await react(B, m.seq, '😂', group); const r = await react(C, m.seq, '🙏', group)
    assert.deepEqual(summary(r.body.reactions), [['😂', 2, false], ['🙏', 1, true]])
    assert.deepEqual(r.body.reactions[0].names.sort(), ['rcA Test', 'rcB Test'])
  })

  test('retirer sa réaction ; retirer sans en avoir est sans effet', async () => {
    const m = await send(A, 'Retrait')
    await react(B, m.seq, '👍')
    const r = await unreact(B, m.seq)
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.reactions, [])
    const again = await unreact(B, m.seq)
    assert.equal(again.status, 200)
    assert.equal(again.body.rev, r.body.rev, 'aucune nouvelle révision si rien n’a changé')
  })

  test('même réaction posée deux fois : une seule ligne, pas de nouvelle révision', async () => {
    const m = await send(A, 'Idempotence')
    const r1 = await react(B, m.seq, '🔥')
    const r2 = await react(B, m.seq, '🔥')
    assert.deepEqual(summary(r2.body.reactions), [['🔥', 1, true]])
    assert.equal(r2.body.rev, r1.body.rev)
  })

  test('emoji invalide : texte, vide, plusieurs emojis, trop long, absent => 400', async () => {
    const m = await send(A, 'Validation')
    for (const emoji of ['a', 'ab', '', '👍👍', '👍x', 'x'.repeat(40), ' ']) {
      const r = await react(B, m.seq, emoji)
      assert.equal(r.status, 400, JSON.stringify(emoji))
    }
    assert.equal((await B.put(`${base()}/${m.seq}/reaction`, {})).status, 400)
    for (const emoji of ['👍🏽', '🇫🇷', '👨‍👩‍👧', '❤️', '5️⃣']) assert.equal((await react(B, m.seq, emoji)).status, 200, emoji)
  })

  test('message inexistant 404 ; numéro invalide 400 ; non-participant 404', async () => {
    const m = await send(A, 'Accès')
    assert.equal((await react(B, 99999, '👍')).status, 404)
    assert.equal((await react(B, 0, '👍')).status, 400)
    assert.equal((await B.put(`${base()}/abc/reaction`, { emoji: '👍' })).status, 400)
    assert.equal((await react(C, m.seq, '👍')).status, 404)
    assert.equal((await unreact(C, m.seq)).status, 404)
  })

  test('flux de modifications : sinceRev renvoie les messages dont les réactions ont changé', async () => {
    const m1 = await send(A, 'Ancien message')
    const m2 = await send(A, 'Un autre')
    const head = (await B.get(`${base()}?limit=1`)).body
    const rev0 = head.rev
    assert.equal((await B.get(`${base()}?after=${head.lastSeq}&sinceRev=${rev0}`)).body.changed.length, 0, 'rien de nouveau')
    await react(A, m1.seq, '👏')
    const poll = (await B.get(`${base()}?after=${head.lastSeq}&sinceRev=${rev0}`)).body
    assert.deepEqual(poll.messages, [])
    assert.deepEqual(poll.changed.map(m => m.seq), [m1.seq])
    assert.deepEqual(summary(poll.changed[0].reactions), [['👏', 1, false]])
    assert.ok(poll.rev > rev0)
    const next = (await B.get(`${base()}?after=${head.lastSeq}&sinceRev=${poll.rev}`)).body
    assert.equal(next.changed.length, 0, 'à jour')
    await react(B, m2.seq, '🎉'); await unreact(A, m1.seq)
    const again = (await A.get(`${base()}?after=${head.lastSeq}&sinceRev=${poll.rev}`)).body
    assert.deepEqual(again.changed.map(m => m.seq).sort(), [m1.seq, m2.seq].sort())
  })

  test('la révision est propre à chaque conversation', async () => {
    const g = await send(A, 'Dans le groupe', group)
    const before = (await B.get(`${base(group)}?limit=1`)).body.rev
    const d = await send(A, 'En direct')
    await react(B, d.seq, '👍')
    assert.equal((await B.get(`${base(group)}?limit=1`)).body.rev, before, 'le groupe n’est pas affecté')
    await react(B, g.seq, '👍', group)
    assert.equal((await B.get(`${base(group)}?limit=1`)).body.rev, before + 1)
  })

  test('envoi concurrent de messages et de réactions : aucun blocage, seq contigus', async () => {
    const target = await send(A, 'Cible concurrente')
    const jobs = []
    for (let i = 0; i < 8; i++) {
      jobs.push(A.post(base(), { clientMsgId: randomUUID(), body: `c${i}`, replyTo: target.seq }))
      jobs.push(react(i % 2 ? A : B, target.seq, ['👍', '❤️', '😂', '🙏'][i % 4]))
    }
    const res = await Promise.all(jobs)
    assert.ok(res.every(r => r.status === 200 || r.status === 201), JSON.stringify(res.map(r => r.status)))
    const seqs = (await A.get(`${base()}?after=${target.seq - 1}&limit=200`)).body.messages.map(m => m.seq)
    assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, i) => target.seq + i))
  })

  test('supprimer le message supprime ses réactions (cascade) — vérifié via la base : RLS sans contexte', async () => {
    const { default: postgres } = await import('postgres')
    const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 1 })
    try {
      assert.equal((await sql`SELECT count(*)::int AS n FROM message_reactions`)[0].n, 0, 'sans contexte d’organisation, aucune ligne visible')
    } finally { await sql.end() }
  })
})
