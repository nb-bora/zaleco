// Tests d'intégration : lieu de travail, rappel, statuts (absence, concentration), disponibilités et suggestions de salles.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })
const D1 = '2027-05-04', D2 = '2027-05-05'
const at = (day, hh) => `${day}T${String(hh).padStart(2, '0')}:00:00Z`

import { after } from 'node:test'
after(() => sql.end())
describe('lieu de travail et statuts', () => {
  let A, B, C, org, HQ, ANX, wl
  const set = over => A.put(`/api/orgs/${org}/calendar-settings`, over)
  const put = (c, body) => c.put(`/api/orgs/${org}/working-locations`, body)
  const list = (c, from, to, ids = []) => c.get(`/api/orgs/${org}/working-locations?from=${from}&to=${to}${ids.length ? `&userIds=${ids.join(',')}` : ''}`)

  before(async () => {
    A = await register('wlA', run); B = await register('wlB', run); C = await register('wlC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    HQ = (await A.post(`/api/orgs/${org}/buildings`, { code: 'HQ', name: 'Siège', addressLines: ['1 rue X'], country: 'CM', floors: ['1'] })).body
    ANX = (await A.post(`/api/orgs/${org}/buildings`, { code: 'AN', name: 'Annexe', addressLines: ['2 rue Y'], country: 'CM', floors: ['1'] })).body
  })

  test('désactivé par défaut : lecture vide, écriture refusée (409)', async () => {
    assert.deepEqual((await list(B, D1, D1)).body, { enabled: false, days: [] })
    assert.equal((await put(B, { days: [D1], kind: 'home' })).status, 409)
    assert.equal((await B.get(`/api/orgs/${org}/working-locations/banner?today=${D1}`)).body.show, false)
  })

  test('réglages : réservés aux administrateurs, validés', async () => {
    assert.equal((await B.put(`/api/orgs/${org}/calendar-settings`, { workingLocation: true })).status, 403)
    for (const bad of [{ wlRepeatDays: 0 }, { wlRepeatDays: 181 }, { wlBanner: 'x' }, { wlBannerText: 'x'.repeat(101) }]) assert.equal((await set(bad)).status, 400, JSON.stringify(bad))
    const ok = await set({ workingLocation: true, wlBanner: 'repeat', wlRepeatDays: 180, wlBannerText: '  Où êtes-vous ?  ' })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    const s = (await B.get(`/api/orgs/${org}/calendar-settings`)).body
    assert.deepEqual({ w: s.workingLocation, b: s.wlBanner, d: s.wlRepeatDays, t: s.wlBannerText }, { w: true, b: 'repeat', d: 180, t: 'Où êtes-vous ?' })
    assert.equal((await set({ wlBannerText: '' })).body.wlBannerText, null)
    await set({ wlBanner: 'until_set', wlRepeatDays: 7 })
  })

  test('déclarer, lire, modifier, effacer son lieu ; validations', async () => {
    assert.equal((await put(B, { days: [D1, D2], kind: 'office', buildingId: HQ.id })).status, 200)
    let r = (await list(B, D1, D2)).body
    assert.equal(r.enabled, true)
    assert.deepEqual(r.days.map(d => [d.day, d.kind, d.buildingName]), [[D1, 'office', 'Siège'], [D2, 'office', 'Siège']])
    assert.equal((await put(B, { days: [D2], kind: 'other', label: 'Chez un client' })).status, 200)
    r = (await list(B, D1, D2)).body
    assert.deepEqual(r.days.map(d => [d.kind, d.buildingId, d.label]), [['office', HQ.id, null], ['other', null, 'Chez un client']])
    assert.equal((await put(B, { days: [D1], kind: 'home', buildingId: HQ.id })).status, 400, 'bâtiment seulement pour le bureau')
    assert.equal((await put(B, { days: ['2027-02-30'], kind: 'home' })).status, 400, 'date inexistante')
    assert.equal((await put(B, { days: [D1], kind: 'office', buildingId: '00000000-0000-4000-8000-000000000000' })).status, 404)
    assert.equal((await put(B, { days: [D1], kind: 'other', label: 'x'.repeat(101) })).status, 400)
    assert.equal((await put(B, { days: [], kind: 'home' })).status, 400)
    assert.equal((await list(B, D2, D1)).status, 400, 'plage inversée')
    assert.equal((await list(B, '2027-01-01', '2027-04-01')).status, 400, 'plage trop longue')
    assert.equal((await put(B, { days: [D1, D2], kind: null })).status, 200)
    assert.deepEqual((await list(B, D1, D2)).body.days, [])
  })

  test('rappel : visible tant que le lieu du jour manque ; fermeture selon le mode', async () => {
    const banner = c => c.get(`/api/orgs/${org}/working-locations/banner?today=${D1}`)
    await set({ wlBanner: 'until_set', wlBannerText: null })
    let r = (await banner(C)).body
    assert.deepEqual({ s: r.show, t: r.text }, { s: true, t: 'Où travaillez-vous aujourd\'hui ?' })
    assert.equal((await C.post(`/api/orgs/${org}/working-locations/banner-dismiss`, {})).status, 200)
    assert.equal((await banner(C)).body.show, true, 'mode « jusqu\'à renseigné » : la fermeture ne suffit pas')
    await set({ wlBanner: 'until_dismissed', wlBannerText: 'Indiquez votre lieu' })
    r = (await banner(C)).body
    assert.deepEqual({ s: r.show, t: r.text }, { s: false, t: 'Indiquez votre lieu' })
    await set({ wlBanner: 'repeat', wlRepeatDays: 3 })
    assert.equal((await banner(C)).body.show, false)
    await sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; await tx`UPDATE user_calendar_prefs SET wl_dismissed_at = now() - interval '4 days' WHERE user_id = ${C.id}` })
    assert.equal((await banner(C)).body.show, true, 'répétition : 3 jours écoulés')
    await put(C, { days: [D1], kind: 'home' })
    assert.equal((await banner(C)).body.show, false, 'lieu renseigné : plus de rappel')
    assert.equal((await B.get(`/api/orgs/${org}/working-locations/banner`)).status, 400, 'date requise')
    await put(C, { days: [D1], kind: null })
  })

  test('partage : « ne pas partager » masque le lieu aux membres, pas aux administrateurs ni à soi', async () => {
    await put(B, { days: [D1], kind: 'office', buildingId: HQ.id })
    assert.equal((await list(C, D1, D1, [B.id])).body.days.length, 1)
    assert.equal((await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: 'none' })).status, 200)
    assert.equal((await list(C, D1, D1, [B.id])).body.days.length, 0)
    assert.equal((await list(A, D1, D1, [B.id])).body.days.length, 1)
    assert.equal((await list(B, D1, D1)).body.days.length, 1)
    assert.equal((await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: null })).status, 200)
  })

  test('suggestions de salles : bâtiment le plus fréquenté d\'abord ; ignore le non-bureau et les non-partageurs', async () => {
    const mk = async (b, name, cap) => (await A.post(`/api/orgs/${org}/resources`, { name, category: 'conference_room', buildingId: b.id, floorName: '1', capacity: cap })).body
    const rHQ = await mk(HQ, `Salle HQ ${run}`, 6); const rAN = await mk(ANX, `Salle AN ${run}`, 6)
    await put(A, { days: [D1], kind: 'office', buildingId: ANX.id })
    await put(B, { days: [D1], kind: 'office', buildingId: HQ.id })
    await put(C, { days: [D1], kind: 'office', buildingId: HQ.id })
    const sg = d => C.get(`/api/orgs/${org}/resources/suggestions?day=${d}&userIds=${[A.id, B.id].join(',')}`)
    let r = (await sg(D1)).body
    assert.deepEqual(r.buildings.map(b => [b.code, b.people]), [['HQ', 2], ['AN', 1]])
    assert.deepEqual([r.resourceIds.indexOf(rHQ.id) < r.resourceIds.indexOf(rAN.id), r.resourceIds.length], [true, 2])
    await put(C, { days: [D1], kind: 'home' })
    await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: 'none' })
    r = (await sg(D1)).body
    assert.deepEqual(r.buildings.map(b => [b.code, b.people]), [['AN', 1]], 'B ne partage pas, C est à domicile')
    await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: null })
    assert.deepEqual((await sg(D2)).body, { buildings: [], resourceIds: [] })
    assert.equal((await C.get(`/api/orgs/${org}/resources/suggestions?day=demain`)).status, 400)
  })

  test('suppression d\'un bâtiment : les lieux déclarés restent « Au bureau » sans bâtiment', async () => {
    const del = await A.del(`/api/orgs/${org}/buildings/${ANX.id}`)
    assert.equal(del.status, 409, 'il contient une salle')
    for (const r of (await A.get(`/api/orgs/${org}/resources?buildingId=${ANX.id}`)).body) await A.del(`/api/orgs/${org}/resources/${r.id}`)
    assert.equal((await A.del(`/api/orgs/${org}/buildings/${ANX.id}`)).status, 200)
    const d = (await list(A, D1, D1)).body.days[0]
    assert.deepEqual({ k: d.kind, b: d.buildingId }, { k: 'office', b: null })
  })

  test('statuts : absent / concentration comptent comme occupé ; titre selon le partage ; suppression', async () => {
    const mk = (c, body) => c.post(`/api/orgs/${org}/status-blocks`, body)
    for (const bad of [
      { kind: 'x', startsAt: at(D1, 8), endsAt: at(D1, 9) }, { kind: 'ooo', startsAt: at(D1, 9), endsAt: at(D1, 8) },
      { kind: 'ooo', startsAt: '2020-01-01T08:00:00Z', endsAt: '2020-01-02T08:00:00Z' }, { kind: 'ooo', startsAt: at(D1, 8), endsAt: '2029-01-01T00:00:00Z' },
      { kind: 'ooo', startsAt: at(D1, 8), endsAt: at(D1, 9), message: 'x'.repeat(201) },
    ]) assert.equal((await mk(B, bad)).status, 400, JSON.stringify(bad))
    const ooo = await mk(B, { kind: 'ooo', startsAt: at(D1, 8), endsAt: at(D1, 12), message: 'Congé' })
    assert.equal(ooo.status, 201, JSON.stringify(ooo.body))
    const focus = await mk(B, { kind: 'focus', startsAt: at(D1, 14), endsAt: at(D1, 15) })
    assert.equal(focus.status, 201)
    const mine = (await B.get(`/api/orgs/${org}/status-blocks`)).body
    assert.deepEqual(mine.map(x => x.kind), ['ooo', 'focus'])
    assert.equal((await C.get(`/api/orgs/${org}/status-blocks`)).body.length, 0, 'chacun ne voit que ses statuts')
    const av = (c) => c.get(`/api/orgs/${org}/availability?from=${at(D1, 7)}&to=${at(D1, 16)}&userIds=${B.id}`)
    let r = (await av(C)).body
    assert.deepEqual(r.busy.map(b => [b.start.slice(11, 13), b.end.slice(11, 13)]), [['08', '12'], ['14', '15']])
    assert.equal(JSON.stringify(r).includes('Congé'), false)
    assert.equal(r.busy.some(b => 'title' in b), false, 'libre/occupé par défaut : pas de libellé')
    r = (await av(A)).body
    assert.deepEqual(r.busy.map(b => b.title), ['Absent du bureau', 'Temps de concentration'])
    await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: 'all' })
    assert.deepEqual((await av(C)).body.busy.map(b => b.title), ['Absent du bureau', 'Temps de concentration'])
    await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: null })
    assert.equal((await C.del(`/api/orgs/${org}/status-blocks/${ooo.body.id}`)).status, 404, 'pas celui d\'un autre')
    assert.equal((await B.del(`/api/orgs/${org}/status-blocks/${ooo.body.id}`)).status, 200)
    assert.equal((await av(C)).body.busy.length, 1)
    assert.equal((await B.del(`/api/orgs/${org}/status-blocks/${ooo.body.id}`)).status, 404)
    await B.del(`/api/orgs/${org}/status-blocks/${focus.body.id}`)
  })

  test('statut actuel : absence, concentration, en réunion ; masqué si non partagé', async () => {
    const now = Date.now()
    const iso = h => new Date(now + h * 3600_000).toISOString()
    // Les statuts doivent pouvoir démarrer dans le passé proche : on les place directement (l'API accepte un début passé tant que la fin est à venir).
    const a = await B.post(`/api/orgs/${org}/status-blocks`, { kind: 'focus', startsAt: iso(-1), endsAt: iso(1), message: 'Rédaction' })
    assert.equal(a.status, 201)
    const st = ids => C.get(`/api/orgs/${org}/status?userIds=${ids.join(',')}`)
    let r = (await st([B.id, A.id])).body
    assert.deepEqual(r.map(x => [x.userId, x.kind]), [[B.id, 'focus']])
    const o = await B.post(`/api/orgs/${org}/status-blocks`, { kind: 'ooo', startsAt: iso(-2), endsAt: iso(48) })
    r = (await st([B.id])).body
    assert.equal(r[0].kind, 'ooo', 'l\'absence l\'emporte sur la concentration')
    assert.equal((await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: 'none' })).status, 200)
    assert.deepEqual((await st([B.id])).body, [])
    assert.equal((await A.get(`/api/orgs/${org}/status?userIds=${B.id}`)).body.length, 1)
    await B.put(`/api/orgs/${org}/calendar-prefs`, { shareLevel: null })
    await B.del(`/api/orgs/${org}/status-blocks/${o.body.id}`); await B.del(`/api/orgs/${org}/status-blocks/${a.body.id}`)
    // En réunion : une réunion planifiée dont l'heure de début est passée (antidatée en base, l'API refuse le passé).
    const m = await A.post(`/api/orgs/${org}/calls`, { title: `Statut ${run}`, scheduledAt: at('2027-06-01', 9), durationMin: 60, inviteeIds: [C.id] })
    assert.equal(m.status, 201, JSON.stringify(m.body))
    await sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; await tx`UPDATE calls SET scheduled_at = now() - interval '10 minutes', duration_min = 60 WHERE id = ${m.body.id}` })
    r = (await B.get(`/api/orgs/${org}/status?userIds=${C.id},${A.id}`)).body
    assert.deepEqual(r.map(x => x.kind).sort(), ['meeting', 'meeting'])
    assert.equal((await B.get(`/api/orgs/${org}/status?userIds=pas-un-uuid`)).status, 400)
  })
})
