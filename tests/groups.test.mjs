// Tests d'intégration : agendas de groupe (création, droits, membres, réunions rattachées, suppression).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const at = (day, hh) => `2027-${day}T${String(hh).padStart(2, '0')}:00:00Z`

describe('agendas de groupe', () => {
  let A, B, C, D, F, org, G, P
  const g = (c, path = '', ...r) => c.get(`/api/orgs/${org}/groups${path}`, ...r)
  const meet = (c, over = {}) => c.post(`/api/orgs/${org}/calls`, { title: `Groupe ${run}`, scheduledAt: at('06-07', 9), ...over })

  before(async () => {
    A = await register('grA', run); B = await register('grB', run); C = await register('grC', run); D = await register('grD', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    F = await register('grF', run)
    for (const u of [B, C, D, F]) await addMember(A, org, u)
  })

  test('création : le créateur devient gestionnaire ; validations ; nom unique', async () => {
    for (const bad of [{ name: '' }, { name: 'x'.repeat(101) }, { name: 'A', visibility: 'x' }, { name: 'A', timezone: 'Mars/Phobos' }, { name: 'A', description: 'x'.repeat(501) },
      { name: 'A', memberIds: ['00000000-0000-4000-8000-000000000000'] }]) assert.equal((await B.post(`/api/orgs/${org}/groups`, bad)).status, 400, JSON.stringify(bad).slice(0, 60))
    const r = await B.post(`/api/orgs/${org}/groups`, { name: `Équipe ${run}`, description: 'Notre équipe', timezone: 'Europe/Paris', visibility: 'members', memberIds: [C.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body)); G = r.body.id
    const d = (await g(B, `/${G}`)).body
    assert.deepEqual({ n: d.name, tz: d.timezone, v: d.visibility, m: d.canManage }, { n: `Équipe ${run}`, tz: 'Europe/Paris', v: 'members', m: true })
    assert.deepEqual(d.members.map(m => [m.id, m.role]), [[B.id, 'manager'], [C.id, 'member']])
    assert.equal((await B.post(`/api/orgs/${org}/groups`, { name: `ÉQUIPE ${run}` })).status, 409, 'nom unique sans tenir compte de la casse')
    const pub = await C.post(`/api/orgs/${org}/groups`, { name: `Ouvert ${run}`, visibility: 'org' })
    assert.equal(pub.status, 201); P = pub.body.id
  })

  test('visibilité : groupe privé invisible aux non-membres (404), ouvert visible de tous ; administrateurs voient tout', async () => {
    const names = async c => (await g(c)).body.map(x => x.name)
    assert.deepEqual((await names(B)).filter(n => n.endsWith(run)).sort(), [`Équipe ${run}`, `Ouvert ${run}`].sort())
    assert.deepEqual((await names(D)).filter(n => n.endsWith(run)), [`Ouvert ${run}`])
    assert.equal((await g(D, `/${G}`)).status, 404)
    assert.equal((await D.get(`/api/orgs/${org}/groups/${G}/meetings?from=${at('06-01', 0)}&to=${at('06-30', 0)}`)).status, 404)
    assert.equal((await g(A, `/${G}`)).status, 200)
    const mine = (await g(B)).body.find(x => x.id === G)
    assert.deepEqual({ r: mine.myRole, m: mine.canManage, a: mine.canAdd, n: mine.memberCount }, { r: 'manager', m: true, a: true, n: 2 })
    const open = (await g(D)).body.find(x => x.id === P)
    assert.deepEqual({ r: open.myRole, m: open.canManage, a: open.canAdd }, { r: null, m: false, a: false })
  })

  test('modification et membres : réservées aux gestionnaires du groupe (et administrateurs)', async () => {
    assert.equal((await C.patch(`/api/orgs/${org}/groups/${G}`, { name: 'Pirate' })).status, 403)
    assert.equal((await D.patch(`/api/orgs/${org}/groups/${G}`, { name: 'Pirate' })).status, 404)
    assert.equal((await B.patch(`/api/orgs/${org}/groups/${G}`, {})).status, 400)
    assert.equal((await B.patch(`/api/orgs/${org}/groups/${G}`, { name: `Ouvert ${run}` })).status, 409)
    assert.equal((await B.patch(`/api/orgs/${org}/groups/${G}`, { description: null, visibility: 'org' })).status, 200)
    assert.equal((await g(D, `/${G}`)).status, 200, 'devenu ouvert')
    assert.equal((await B.patch(`/api/orgs/${org}/groups/${G}`, { visibility: 'members' })).status, 200)
    const put = (c, members) => c.put(`/api/orgs/${org}/groups/${G}/members`, { members })
    assert.equal((await put(C, [{ userId: C.id, role: 'manager' }])).status, 403)
    assert.equal((await put(B, [{ userId: B.id, role: 'member' }])).status, 400, 'au moins un gestionnaire')
    assert.equal((await put(B, [{ userId: B.id, role: 'manager' }, { userId: '00000000-0000-4000-8000-000000000000', role: 'member' }])).status, 400)
    assert.equal((await put(B, [{ userId: B.id, role: 'manager' }, { userId: D.id, role: 'member' }])).status, 200)
    assert.deepEqual((await g(B, `/${G}`)).body.members.map(m => m.id).sort(), [B.id, D.id].sort(), 'C retiré, D ajouté')
    assert.equal((await g(C, `/${G}`)).status, 404, 'C ne voit plus ce groupe privé')
    assert.equal((await put(B, [{ userId: B.id, role: 'manager' }, { userId: C.id, role: 'member' }, { userId: D.id, role: 'manager' }])).status, 200)
    assert.equal((await put(D, [{ userId: D.id, role: 'manager' }, { userId: B.id, role: 'manager' }, { userId: C.id, role: 'member' }])).status, 200, 'un second gestionnaire peut gérer')
  })

  test('réunion rattachée : membres (et administrateurs) seulement ; visible dans l\'agenda du groupe ; la liste porte le groupe', async () => {
    const range = c => g(c, `/${G}/meetings?from=${encodeURIComponent(at('06-01', 0))}&to=${encodeURIComponent(at('06-30', 0))}`)
    assert.equal((await meet(D, { groupId: P })).status, 403, 'membre de l\'organisation, pas du groupe ouvert')
    assert.equal((await meet(D, { groupId: '00000000-0000-4000-8000-000000000000' })).status, 404)
    assert.equal((await meet(B, { groupId: G, scheduledAt: undefined, title: undefined })).status, 400, 'réunion instantanée : pas de groupe')
    const m = await meet(C, { groupId: G, inviteeIds: [B.id] }); assert.equal(m.status, 201, JSON.stringify(m.body))
    const adm = await meet(A, { groupId: P }); assert.equal(adm.status, 201, 'un administrateur peut rattacher à tout groupe')
    const r = (await range(B)).body
    assert.deepEqual(r.map(x => [x.id, x.title, x.durationMin, x.cancelled]), [[m.body.id, `Groupe ${run}`, 60, false]])
    assert.equal((await range(F)).status, 404)
    assert.equal((await g(D, `/${P}/meetings?from=${encodeURIComponent(at('06-01', 0))}&to=${encodeURIComponent(at('06-30', 0))}`)).body.length, 1, 'groupe ouvert : visible de tous')
    assert.equal((await g(B, `/${G}/meetings?from=${at('06-30', 0)}&to=${at('06-01', 0)}`)).status, 400)
    const list = (await B.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('06-01', 0))}&to=${encodeURIComponent(at('06-30', 0))}`)).body.find(x => x.id === m.body.id)
    assert.deepEqual({ id: list.groupId, n: list.groupName }, { id: G, n: `Équipe ${run}` })
    // annulée : toujours listée, barrée
    assert.equal((await C.del(`/api/orgs/${org}/calls/${m.body.id}`)).status, 200)
    assert.equal((await range(B)).body[0].cancelled, true)
  })

  test('modifier le groupe d\'une réunion : changer, retirer (null) ; droits vérifiés', async () => {
    const m = await meet(C, { groupId: G, scheduledAt: at('06-09', 9) }); assert.equal(m.status, 201)
    const url = `/api/orgs/${org}/calls/${m.body.id}`
    assert.equal((await C.patch(url, { groupId: P })).status, 200)
    const grp = async () => (await C.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('06-09', 0))}&to=${encodeURIComponent(at('06-10', 0))}`)).body.find(x => x.id === m.body.id).groupId
    assert.equal(await grp(), P)
    assert.equal((await C.patch(url, { groupId: '00000000-0000-4000-8000-000000000000' })).status, 404)
    assert.equal((await C.patch(url, { groupId: null })).status, 200)
    assert.equal(await grp(), null)
  })

  test('série : toutes les occurrences rejoignent le groupe ; modifiable pour la suite', async () => {
    const s = await meet(B, { groupId: G, scheduledAt: at('07-05', 9), recurrence: { freq: 'weekly', count: 3 } })
    assert.equal(s.status, 201, JSON.stringify(s.body))
    const inG = async () => (await g(B, `/${G}/meetings?from=${encodeURIComponent(at('07-01', 0))}&to=${encodeURIComponent(at('07-31', 0))}`)).body.filter(x => x.seriesId === s.body.seriesId).length
    assert.equal(await inG(), 3)
    assert.equal((await B.patch(`/api/orgs/${org}/series/${s.body.seriesId}`, { groupId: null })).status, 200)
    assert.equal(await inG(), 0)
    assert.equal((await B.patch(`/api/orgs/${org}/series/${s.body.seriesId}`, { groupId: P })).status, 403, 'B n\'est pas membre du groupe ouvert')
    assert.equal((await B.patch(`/api/orgs/${org}/series/${s.body.seriesId}`, { groupId: G })).status, 200)
    assert.equal((await g(B, `/${G}/meetings?from=${encodeURIComponent(at('07-01', 0))}&to=${encodeURIComponent(at('07-31', 0))}`)).body.filter(x => x.seriesId === s.body.seriesId).length, 3)
  })

  test('suppression : réservée aux gestionnaires ; les réunions restent, sans groupe', async () => {
    const m = await meet(B, { groupId: G, scheduledAt: at('06-11', 9) }); assert.equal(m.status, 201)
    assert.equal((await C.del(`/api/orgs/${org}/groups/${G}`)).status, 403)
    assert.equal((await D.del(`/api/orgs/${org}/groups/${G}`)).status, 200, 'second gestionnaire')
    assert.equal((await g(B, `/${G}`)).status, 404)
    const still = (await B.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('06-11', 0))}&to=${encodeURIComponent(at('06-12', 0))}`)).body.find(x => x.id === m.body.id)
    assert.deepEqual({ ok: !!still, g: still.groupId }, { ok: true, g: null })
    assert.equal((await B.del(`/api/orgs/${org}/groups/${G}`)).status, 404, 'déjà supprimé')
  })

  test('60 agendas de groupe au plus par personne', async () => {
    const E = await register('grE', run)
    const org2 = (await E.get('/api/auth/me')).body.orgs[0].id
    const made = []
    for (let i = 0; i < 60; i++) made.push((await E.post(`/api/orgs/${org2}/groups`, { name: `G${i} ${run}` })).status)
    assert.deepEqual([...new Set(made)], [201])
    assert.equal((await E.post(`/api/orgs/${org2}/groups`, { name: `G60 ${run}` })).status, 409)
  })
})
