// Tests d'intégration : réservation de salles depuis une réunion (conflits, politiques, approbation, séries, renommage, suppression).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, inbox, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const at = (day, hh, mm = 0) => `2027-${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`

describe('réservation de salles', () => {
  let A, B, C, M, X, org, orgX, building, room, floor = '1'
  const meet = (c, over = {}) => c.post(`/api/orgs/${org}/calls`, { title: `Réu ${run}`, scheduledAt: at('03-06', 9), durationMin: 60, resourceIds: [room.id], ...over })
  const settings = (over = {}) => A.put(`/api/orgs/${org}/resources/${room.id}/booking-settings`, { autoAccept: 'conflict_free', shareLevel: 'free_busy', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [], ...over })
  const newRoom = async (name, over = {}) => {
    const r = await A.post(`/api/orgs/${org}/resources`, { name, category: 'conference_room', buildingId: building.id, floorName: floor, capacity: 8, ...over })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body
  }

  before(async () => {
    A = await register('bkadm', run); B = await register('bkbob', run); C = await register('bkcar', run); M = await register('bkmgr', run); X = await register('bkout', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    orgX = (await X.get('/api/auth/me')).body.orgs[0].id
    for (const u of [B, C, M]) await addMember(A, org, u)
    building = (await A.post(`/api/orgs/${org}/buildings`, { code: `BK-${run}`, addressLines: ['1 rue'], country: 'CM', floors: ['1'] })).body
    room = await newRoom('Baobab')
  })

  test('sans conflit : acceptée ; créneau déjà pris : refusée avec motif, la réunion reste créée, l\'organisateur est prévenu', async () => {
    const a = await meet(B)
    assert.equal(a.status, 201, JSON.stringify(a.body))
    assert.equal(a.body.bookings[0].outcomes[0].status, 'accepted')
    const b = await meet(C, { scheduledAt: at('03-06', 9, 30) })
    assert.equal(b.status, 201, 'la réunion est créée même si la salle est refusée')
    assert.equal(b.body.bookings[0].outcomes[0].status, 'declined')
    assert.match(b.body.bookings[0].outcomes[0].reason, /Déjà réservée/)
    const [mail] = await inbox(C.email, /Salle refusée/)
    assert.ok(mail, "l'organisateur reçoit l'avis de refus")
  })

  test('créneaux contigus : fin = début n\'est pas un conflit', async () => {
    const r = await meet(C, { scheduledAt: at('03-06', 10) })
    assert.equal(r.body.bookings[0].outcomes[0].status, 'accepted')
  })

  test('affichage : la réunion porte ses réservations, avec le nom copié', async () => {
    const list = await B.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('03-06', 0))}&to=${encodeURIComponent(at('03-07', 0))}`)
    const mine = list.body.find(m => m.title === `Réu ${run}`)
    assert.equal(mine.bookings.length, 1)
    assert.match(mine.bookings[0].name, /Baobab/)
    assert.equal(mine.bookings[0].status, 'accepted')
  })

  test('disponibilités : la salle apparaît occupée sur le créneau, libre à côté', async () => {
    const busy = await B.get(`/api/orgs/${org}/resources/availability?start=${encodeURIComponent(at('03-06', 9, 15))}&durationMin=15`)
    assert.deepEqual(busy.body.busy, [room.id])
    const free = await B.get(`/api/orgs/${org}/resources/availability?start=${encodeURIComponent(at('03-06', 14))}&durationMin=30`)
    assert.deepEqual(free.body.busy, [])
  })

  test('déplacer une réunion : la salle est redécidée ; la libérer ; l\'annuler libère le créneau', async () => {
    const r = await meet(B, { scheduledAt: at('03-07', 9), title: `Mobile ${run}` })
    assert.equal(r.body.bookings[0].outcomes[0].status, 'accepted')
    const other = await meet(C, { scheduledAt: at('03-07', 13), title: `Autre ${run}` })
    assert.equal(other.body.bookings[0].outcomes[0].status, 'accepted')
    const moved = await B.patch(`/api/orgs/${org}/calls/${r.body.id}`, { scheduledAt: at('03-07', 13) })
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
    assert.equal(moved.body.bookings[0].status, 'declined', 'le nouvel horaire est en conflit')
    const back = await B.patch(`/api/orgs/${org}/calls/${r.body.id}`, { scheduledAt: at('03-07', 16) })
    assert.equal(back.body.bookings[0].status, 'accepted', 'un horaire libre est de nouveau accepté')
    const dropped = await B.patch(`/api/orgs/${org}/calls/${r.body.id}`, { resourceIds: [] })
    assert.deepEqual(dropped.body.bookings, [])
    assert.equal((await C.del(`/api/orgs/${org}/calls/${other.body.id}`)).status, 200)
    const again = await meet(B, { scheduledAt: at('03-07', 13), title: `Reprise ${run}` })
    assert.equal(again.body.bookings[0].outcomes[0].status, 'accepted', 'la réunion annulée ne bloque plus la salle')
    const added = await B.patch(`/api/orgs/${org}/calls/${r.body.id}`, { resourceIds: [room.id] })
    assert.equal(added.body.bookings[0].status, 'accepted')
  })

  test('politique « tout accepter » : la double réservation est permise', async () => {
    const r2 = await newRoom('Double')
    const put = await A.put(`/api/orgs/${org}/resources/${r2.id}/booking-settings`, { autoAccept: 'all', shareLevel: 'free_busy', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [] })
    assert.equal(put.status, 200)
    const one = await meet(B, { scheduledAt: at('04-03', 9), resourceIds: [r2.id] })
    const two = await meet(C, { scheduledAt: at('04-03', 9), resourceIds: [r2.id] })
    assert.equal(one.body.bookings[0].outcomes[0].status, 'accepted')
    assert.equal(two.body.bookings[0].outcomes[0].status, 'accepted')
  })

  describe('approbation par un gestionnaire', () => {
    let r3
    before(async () => {
      r3 = await newRoom('Sur demande')
      const put = await A.put(`/api/orgs/${org}/resources/${r3.id}/booking-settings`, { autoAccept: 'manual', shareLevel: 'details', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [M.id] })
      assert.equal(put.status, 200, JSON.stringify(put.body))
    })

    test('en attente, le gestionnaire est prévenu, l\'attente ne bloque pas, seul le gestionnaire décide', async () => {
      const r = await meet(B, { scheduledAt: at('05-04', 9), resourceIds: [r3.id], title: `Approb ${run}` })
      assert.equal(r.body.bookings[0].outcomes[0].status, 'pending')
      const [mail] = await inbox(M.email, /À approuver/)
      assert.ok(mail, 'le gestionnaire reçoit la demande')
      const pend = (await M.get(`/api/orgs/${org}/bookings/pending`)).body
      const mine = pend.find(p => p.callId === r.body.id)
      assert.ok(mine)
      assert.equal((await B.get(`/api/orgs/${org}/bookings/pending`)).body.length, 0, 'un simple membre ne voit aucune demande')
      assert.equal((await B.post(`/api/orgs/${org}/bookings/${mine.id}/decision`, { decision: 'accept' })).status, 403)
      assert.equal((await A.post(`/api/orgs/${org}/bookings/${mine.id}/decision`, { decision: 'accept' })).status, 403, 'un gestionnaire est désigné : l\'administrateur ne décide plus à sa place')
      const rival = await meet(C, { scheduledAt: at('05-04', 9), resourceIds: [r3.id], title: `Rival ${run}` })
      assert.equal(rival.body.bookings[0].outcomes[0].status, 'pending', 'une demande en attente ne bloque pas une autre demande')
      const ok = await M.post(`/api/orgs/${org}/bookings/${mine.id}/decision`, { decision: 'accept' })
      assert.equal(ok.status, 200, JSON.stringify(ok.body))
      const [ans] = await inbox(B.email, /Salle acceptée/)
      assert.ok(ans, "l'organisateur est prévenu de la décision")
      assert.equal((await M.post(`/api/orgs/${org}/bookings/${mine.id}/decision`, { decision: 'accept' })).status, 409, 'déjà traitée')
      const rivalRow = (await M.get(`/api/orgs/${org}/bookings/pending`)).body.find(p => p.callId === rival.body.id)
      assert.equal(rivalRow.conflict, true, 'la demande rivale est signalée en conflit')
      assert.equal((await M.post(`/api/orgs/${org}/bookings/${rivalRow.id}/decision`, { decision: 'accept' })).status, 409, 'on n\'accepte pas un créneau déjà pris')
      const no = await M.post(`/api/orgs/${org}/bookings/${rivalRow.id}/decision`, { decision: 'decline', reason: 'Prise par la direction' })
      assert.equal(no.status, 200)
      const [refused] = await inbox(C.email, /Salle refusée.*Sur demande/)
      assert.ok(refused)
    })

    test('sans gestionnaire désigné, les administrateurs décident', async () => {
      const r4 = await newRoom('Sans gestionnaire')
      await A.put(`/api/orgs/${org}/resources/${r4.id}/booking-settings`, { autoAccept: 'manual', shareLevel: 'free_busy', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [] })
      const r = await meet(B, { scheduledAt: at('05-05', 9), resourceIds: [r4.id] })
      const row = (await A.get(`/api/orgs/${org}/bookings/pending`)).body.find(p => p.callId === r.body.id)
      assert.ok(row)
      assert.equal((await A.post(`/api/orgs/${org}/bookings/${row.id}/decision`, { decision: 'accept' })).status, 200)
    })

    test('série en attente : « toute la série » accepte les dates libres et refuse celles en conflit', async () => {
      const r5 = await newRoom('Série manuelle')
      await A.put(`/api/orgs/${org}/resources/${r5.id}/booking-settings`, { autoAccept: 'manual', shareLevel: 'free_busy', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [M.id] })
      // une réunion acceptée en 3e date de la série (via une salle « tout accepter » changée ensuite : on la place par décision directe)
      const blocker = await meet(C, { scheduledAt: at('06-03', 9), resourceIds: [r5.id], title: `Bloc ${run}` })
      const blockRow = (await M.get(`/api/orgs/${org}/bookings/pending`)).body.find(p => p.callId === blocker.body.id)
      await M.post(`/api/orgs/${org}/bookings/${blockRow.id}/decision`, { decision: 'accept' })
      const s = await meet(B, { scheduledAt: at('06-01', 9), recurrence: { freq: 'daily', interval: 1, count: 4 }, resourceIds: [r5.id], title: `Série ${run}` })
      assert.equal(s.status, 201, JSON.stringify(s.body))
      assert.equal(s.body.bookings[0].outcomes.filter(o => o.status === 'pending').length, 4)
      const rows = (await M.get(`/api/orgs/${org}/bookings/pending`)).body.filter(p => p.seriesId === s.body.seriesId)
      assert.equal(rows.length, 4)
      assert.equal(rows.filter(r => r.conflict).length, 1)
      const out = await M.post(`/api/orgs/${org}/bookings/${rows[0].id}/decision`, { decision: 'accept', scope: 'series' })
      assert.deepEqual([out.body.accepted, out.body.declined], [3, 1])
    })
  })

  describe('séries et politique « sans conflit »', () => {
    test('une date en conflit sur 4 : seule cette date est refusée ; plus de la moitié : toute la série', async () => {
      const r6 = await newRoom('Série auto')
      const blocker = await meet(C, { scheduledAt: at('07-03', 9), resourceIds: [r6.id], title: `Occ ${run}` })
      assert.equal(blocker.body.bookings[0].outcomes[0].status, 'accepted')
      const s = await meet(B, { scheduledAt: at('07-01', 9), recurrence: { freq: 'daily', interval: 1, count: 4 }, resourceIds: [r6.id], title: `Quotidienne ${run}` })
      assert.deepEqual(s.body.bookings[0].outcomes.map(o => o.status).sort(), ['accepted', 'accepted', 'accepted', 'declined'])
      for (const d of ['07-11', '07-12', '07-13']) await meet(C, { scheduledAt: at(d, 9), resourceIds: [r6.id], title: `Bloque ${d}` })
      const t = await meet(B, { scheduledAt: at('07-10', 9), recurrence: { freq: 'daily', interval: 1, count: 4 }, resourceIds: [r6.id], title: `Refusée ${run}` })
      assert.equal(t.body.bookings[0].outcomes.every(o => o.status === 'declined'), true, '3 conflits sur 4 : plus de la moitié, toute la série est refusée')
    })
  })

  test('visibilité : libre/occupé masque le titre, « détails » le montre ; administrateur et gestionnaire voient tout', async () => {
    const r7 = await newRoom('Visible')
    await meet(C, { scheduledAt: at('08-03', 9), resourceIds: [r7.id], title: `Secret ${run}` })
    const url = `/api/orgs/${org}/resources/${r7.id}/bookings?from=${encodeURIComponent(at('08-03', 0))}&to=${encodeURIComponent(at('08-04', 0))}`
    const hidden = (await B.get(url)).body
    assert.equal(hidden.length, 1); assert.equal(hidden[0].title, undefined)
    assert.match((await A.get(url)).body[0].title, /Secret/)
    await A.put(`/api/orgs/${org}/resources/${r7.id}/booking-settings`, { autoAccept: 'conflict_free', shareLevel: 'details', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [] })
    assert.match((await B.get(url)).body[0].title, /Secret/)
    assert.equal((await X.get(url)).status, 404, 'hors organisation')
  })

  test('renommer : la réservation garde l\'ancien nom ; supprimer : réservation refusée, historique gardé, organisateur prévenu', async () => {
    const r8 = await newRoom('Ancien nom')
    const mk = await meet(B, { scheduledAt: at('09-04', 9), resourceIds: [r8.id], title: `Nom ${run}` })
    const patched = await A.patch(`/api/orgs/${org}/resources/${r8.id}`, { name: 'Nouveau nom', category: 'conference_room', buildingId: building.id, floorName: floor, capacity: 8, featureIds: [] })
    assert.equal(patched.status, 200, JSON.stringify(patched.body))
    const after = await meet(C, { scheduledAt: at('09-05', 9), resourceIds: [r8.id], title: `Nom2 ${run}` })
    const list = await B.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('09-01', 0))}&to=${encodeURIComponent(at('09-30', 0))}`)
    assert.match(list.body.find(m => m.id === mk.body.id).bookings[0].name, /Ancien nom/)
    const listC = await C.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('09-01', 0))}&to=${encodeURIComponent(at('09-30', 0))}`)
    assert.match(listC.body.find(m => m.id === after.body.id).bookings[0].name, /Nouveau nom/)
    assert.equal((await A.del(`/api/orgs/${org}/resources/${r8.id}`)).status, 200)
    const l2 = await B.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent(at('09-01', 0))}&to=${encodeURIComponent(at('09-30', 0))}`)
    const bk = l2.body.find(m => m.id === mk.body.id).bookings[0]
    assert.equal(bk.status, 'declined'); assert.equal(bk.resourceId, null); assert.match(bk.name, /Ancien nom/); assert.match(bk.reason, /supprimée/)
    const [mail] = await inbox(B.email, /Salle refusée.*Nouveau nom|Salle refusée.*Ancien nom/)
    assert.ok(mail)
  })

  test('avis aux gestionnaires abonnés : réservée, puis annulée', async () => {
    const r9 = await newRoom('Avis')
    await A.put(`/api/orgs/${org}/resources/${r9.id}/booking-settings`, { autoAccept: 'conflict_free', shareLevel: 'free_busy', notifyScheduled: true, notifyChanged: false, notifyCancelled: true, managerIds: [M.id] })
    const mk = await meet(B, { scheduledAt: at('10-02', 9), resourceIds: [r9.id], title: `Avis ${run}` })
    const [m1] = await inbox(M.email, /Réservation réservée : .*Avis/)
    assert.ok(m1, 'avis de réservation')
    await B.del(`/api/orgs/${org}/calls/${mk.body.id}`)
    const [m2] = await inbox(M.email, /Réservation annulée : .*Avis/)
    assert.ok(m2, "avis d'annulation")
  })

  test('concurrence : 6 demandes simultanées du même créneau, une seule est acceptée', async () => {
    const r10 = await newRoom('Course')
    const users = [B, C, M, A, B, C]
    const res = await Promise.all(users.map((u, i) => meet(u, { scheduledAt: at('12-02', 9), resourceIds: [r10.id], title: `Course ${i} ${run}` })))
    assert.equal(res.every(r => r.status === 201), true)
    const st = res.map(r => r.body.bookings[0].outcomes[0].status)
    assert.equal(st.filter(x => x === 'accepted').length, 1, JSON.stringify(st))
    assert.equal(st.filter(x => x === 'declined').length, 5)
  })

  test('validations : ressource inconnue, autre organisation, plus de 20, réunion instantanée', async () => {
    const foreignRoom = (await X.post(`/api/orgs/${orgX}/buildings`, { code: `FX-${run}`, addressLines: ['x'], country: 'CM', floors: ['1'] })).body
    const fr = (await X.post(`/api/orgs/${orgX}/resources`, { name: 'Étrangère', category: 'other', buildingId: foreignRoom.id, floorName: '1', capacity: 2 })).body
    const unknown = await meet(B, { scheduledAt: at('11-01', 9), resourceIds: ['00000000-0000-4000-8000-000000000000'] })
    assert.equal(unknown.status, 400)
    const foreign = await meet(B, { scheduledAt: at('11-01', 9), resourceIds: [fr.id] })
    assert.equal(foreign.status, 400, 'la ressource d\'une autre organisation est invisible')
    const many = await meet(B, { scheduledAt: at('11-01', 9), resourceIds: Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) })
    assert.equal(many.status, 400)
    const inst = await B.post(`/api/orgs/${org}/calls`, { resourceIds: [room.id] })
    assert.equal(inst.status, 400)
    const none = await meet(B, { scheduledAt: at('11-02', 9), resourceIds: undefined })
    assert.equal(none.status, 201); assert.deepEqual(none.body.bookings, [])
  })

  test('réglages : réservés aux administrateurs ; gestionnaire inconnu refusé', async () => {
    const body = { autoAccept: 'manual', shareLevel: 'free_busy', notifyScheduled: false, notifyChanged: false, notifyCancelled: false, managerIds: [] }
    assert.equal((await B.put(`/api/orgs/${org}/resources/${room.id}/booking-settings`, body)).status, 403)
    assert.equal((await X.put(`/api/orgs/${org}/resources/${room.id}/booking-settings`, body)).status, 404)
    assert.equal((await settings({ managerIds: [X.id] })).status, 400)
    assert.equal((await settings({ autoAccept: 'peut-etre' })).status, 400)
    const view = (await B.get(`/api/orgs/${org}/resources`)).body.find(r => r.id === room.id)
    assert.equal(view.autoAccept, 'conflict_free'); assert.equal(view.notify, undefined, 'les avis ne sont visibles que des administrateurs')
  })
})
