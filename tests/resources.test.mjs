// Tests d'intégration : bâtiments, équipements et ressources (droits, isolation, validations, filtres, CSV tout-ou-rien).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const bld = (code, extra = {}) => ({ code, name: `Siège ${code}`, addressLines: ['1 rue de la Paix'], locality: 'Douala', country: 'CM', floors: ['RDC', '1', '2'], ...extra })

describe('ressources : bâtiments, équipements, salles', () => {
  let A, B, O, org, orgO, b1, wb, vc

  before(async () => {
    A = await register('resadm', run)
    B = await register('resmem', run)
    O = await register('resother', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    orgO = (await O.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
  })

  test('droits : un membre lit mais ne crée rien ; un étranger à l\'organisation reçoit 404', async () => {
    const created = await A.post(`/api/orgs/${org}/buildings`, bld(`B1-${run}`, { description: 'secret admin' }))
    assert.equal(created.status, 201, JSON.stringify(created.body))
    b1 = created.body
    assert.equal((await B.post(`/api/orgs/${org}/buildings`, bld(`B2-${run}`))).status, 403)
    const seen = await B.get(`/api/orgs/${org}/buildings`)
    assert.equal(seen.status, 200)
    assert.equal(seen.body.find(x => x.id === b1.id).description, undefined, 'la description du bâtiment reste réservée aux administrateurs')
    assert.equal((await A.get(`/api/orgs/${org}/buildings`)).body.find(x => x.id === b1.id).description, 'secret admin')
    assert.equal((await O.get(`/api/orgs/${org}/buildings`)).status, 404)
  })

  test('isolation : une autre organisation ne voit pas ces bâtiments', async () => {
    const mine = await O.get(`/api/orgs/${orgO}/buildings`)
    assert.equal(mine.body.some(x => x.id === b1.id), false)
  })

  test('bâtiment : identifiant unique (sans tenir compte de la casse), adresse, étages, coordonnées', async () => {
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`b1-${run}`))).status, 409)
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`X1-${run}`, { addressLines: ['a', 'b', 'c', 'd', 'e', 'f'] }))).status, 400, '6 lignes')
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`X2-${run}`, { addressLines: ['x'.repeat(81)] }))).status, 400, 'ligne de 81 caractères')
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`X3-${run}`, { floors: ['1', '1'] }))).status, 400, 'étage répété')
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`X4-${run}`, { floors: [] }))).status, 400, 'aucun étage')
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`X5-${run}`, { latitude: 4.05 }))).status, 400, 'latitude sans longitude')
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`X6-${run}`, { latitude: 91, longitude: 0 }))).status, 400)
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld('', {}))).status, 400, 'identifiant vide')
    assert.equal((await A.post(`/api/orgs/${org}/buildings`, bld(`OK-${run}`, { latitude: 4.0511, longitude: 9.7679 }))).status, 201)
  })

  test('équipements : type, doublon (casse ignorée), nom sans virgule', async () => {
    const f1 = await A.post(`/api/orgs/${org}/features`, { name: `Tableau blanc ${run}`, kind: 'other' })
    assert.equal(f1.status, 201, JSON.stringify(f1.body))
    wb = f1.body
    const f2 = await A.post(`/api/orgs/${org}/features`, { name: `Zoom ${run}`, kind: 'videoconference' })
    vc = f2.body
    assert.equal((await A.post(`/api/orgs/${org}/features`, { name: `zoom ${run}` })).status, 409)
    assert.equal((await A.post(`/api/orgs/${org}/features`, { name: 'a,b' })).status, 400)
    assert.equal((await A.post(`/api/orgs/${org}/features`, { name: 'x', kind: 'magie' })).status, 400)
    assert.equal((await B.post(`/api/orgs/${org}/features`, { name: 'Pirate' })).status, 403)
  })

  test('limite : 100 équipements au plus par organisation', async () => {
    const X = await register('reslimit', run)
    const o = (await X.get('/api/auth/me')).body.orgs[0].id
    for (let i = 0; i < 100; i++) {
      const r = await X.post(`/api/orgs/${o}/features`, { name: `Eq ${i}` })
      assert.equal(r.status, 201, `création ${i}`)
    }
    assert.equal((await X.post(`/api/orgs/${o}/features`, { name: 'Eq 100' })).status, 409)
  })

  test('ressource : nom généré, étage du bâtiment obligatoire, capacité positive', async () => {
    const room = await A.post(`/api/orgs/${org}/resources`, {
      name: 'Aspen', category: 'conference_room', buildingId: b1.id, floorName: '2', capacity: 10, featureIds: [wb.id, vc.id],
      userDescription: 'Vue sur le port', description: 'Clé à l\'accueil',
    })
    assert.equal(room.status, 201, JSON.stringify(room.body))
    assert.equal(room.body.autoName, `Siège B1-${run}-2 Aspen (10) [Zoom ${run}]`, 'seuls les équipements audio/vidéo figurent dans le nom')
    assert.equal(room.body.features.length, 2)
    const bad = (extra) => A.post(`/api/orgs/${org}/resources`, { name: 'X', category: 'conference_room', buildingId: b1.id, floorName: '2', capacity: 4, ...extra })
    assert.equal((await bad({ floorName: '9' })).status, 400, 'étage inexistant')
    assert.equal((await bad({ capacity: 0 })).status, 400)
    assert.equal((await bad({ capacity: 2.5 })).status, 400)
    assert.equal((await bad({ resourceType: 'Vélo' })).status, 400, 'type réservé aux ressources « autres »')
    assert.equal((await bad({ buildingId: '00000000-0000-4000-8000-000000000000' })).status, 400)
    assert.equal((await bad({ featureIds: ['00000000-0000-4000-8000-000000000000'] })).status, 400)
    const long = await bad({ name: 'N'.repeat(60) })
    assert.equal(long.status, 201)
    assert.ok(long.body.warnings.some(w => /45/.test(w)), 'nom au-delà de 45 caractères : avertissement, pas un refus')
    assert.equal((await B.post(`/api/orgs/${org}/resources`, { name: 'Pirate', category: 'other', buildingId: b1.id, floorName: '1', capacity: 1 })).status, 403)
  })

  test('catalogue : filtres, recherche, visibilité de la description', async () => {
    const other = await A.post(`/api/orgs/${org}/resources`, { name: 'Vélo 1', category: 'other', resourceType: 'Vélo', buildingId: b1.id, floorName: 'RDC', capacity: 1 })
    assert.equal(other.status, 201)
    assert.equal(other.body.autoName, `(Vélo)-Siège B1-${run}-RDC-Vélo 1 (1)`)
    const all = (await B.get(`/api/orgs/${org}/resources`)).body
    assert.ok(all.length >= 3)
    assert.equal(all.every(r => r.description === undefined), true, 'un membre ne voit pas la description réservée aux administrateurs')
    assert.ok((await A.get(`/api/orgs/${org}/resources`)).body.some(r => r.description === 'Clé à l\'accueil'))
    const big = (await B.get(`/api/orgs/${org}/resources?minCapacity=10`)).body
    assert.ok(big.length >= 1 && big.every(r => r.capacity >= 10))
    assert.deepEqual((await B.get(`/api/orgs/${org}/resources?category=other`)).body.map(r => r.name), ['Vélo 1'])
    assert.ok((await B.get(`/api/orgs/${org}/resources?features=${wb.id},${vc.id}`)).body.every(r => r.features.length === 2), 'tous les équipements demandés')
    assert.equal((await B.get(`/api/orgs/${org}/resources?floor=RDC`)).body.length, 1)
    assert.equal((await B.get(`/api/orgs/${org}/resources?q=aspen`)).body.length, 1)
    assert.equal((await B.get(`/api/orgs/${org}/resources?features=pas-un-uuid`)).status, 400)
  })

  test('modifier : renommer, déplacer ; retirer un étage utilisé est refusé ; supprimer un bâtiment non vide est refusé', async () => {
    const list = (await A.get(`/api/orgs/${org}/resources`)).body
    const aspen = list.find(r => r.name === 'Aspen')
    const patched = await A.patch(`/api/orgs/${org}/resources/${aspen.id}`, {
      name: 'Aspen bis', category: 'conference_room', buildingId: b1.id, floorName: '1', capacity: 12, featureIds: [wb.id],
    })
    assert.equal(patched.status, 200, JSON.stringify(patched.body))
    assert.equal(patched.body.autoName, `Siège B1-${run}-1 Aspen bis (12)`)
    const noFloor = await A.patch(`/api/orgs/${org}/buildings/${b1.id}`, bld(`B1-${run}`, { floors: ['RDC', '2'] }))
    assert.equal(noFloor.status, 409, 'l\'étage 1 est utilisé par Aspen bis')
    assert.equal((await A.del(`/api/orgs/${org}/buildings/${b1.id}`)).status, 409)
  })

  test('supprimer une ressource est définitif ; un bâtiment vide se supprime', async () => {
    const mk = await A.post(`/api/orgs/${org}/buildings`, bld(`DEL-${run}`))
    const r = await A.post(`/api/orgs/${org}/resources`, { name: 'Tmp', category: 'other', buildingId: mk.body.id, floorName: '1', capacity: 1 })
    assert.equal((await B.del(`/api/orgs/${org}/resources/${r.body.id}`)).status, 403)
    assert.equal((await A.del(`/api/orgs/${org}/resources/${r.body.id}`)).status, 200)
    assert.equal((await A.del(`/api/orgs/${org}/resources/${r.body.id}`)).status, 404)
    assert.equal((await A.del(`/api/orgs/${org}/buildings/${mk.body.id}`)).status, 200)
  })

  test('supprimer un équipement le retire des ressources', async () => {
    assert.equal((await A.del(`/api/orgs/${org}/features/${wb.id}`)).status, 200)
    const aspen = (await A.get(`/api/orgs/${org}/resources`)).body.find(r => r.name === 'Aspen bis')
    assert.equal(aspen.features.length, 0)
  })
})

describe('ressources : import et export CSV', () => {
  let A, B, org, bid
  const csv = (...lines) => lines.join('\r\n') + '\r\n'
  const importRes = (c, text) => c.post(`/api/orgs/${org}/resources/import`, { csv: text })

  before(async () => {
    A = await register('csvadm', run)
    B = await register('csvmem', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
    bid = (await A.post(`/api/orgs/${org}/buildings`, bld(`CSV-${run}`))).body.id
    await A.post(`/api/orgs/${org}/features`, { name: 'Projecteur', kind: 'other' })
  })

  test('réservé aux administrateurs', async () => {
    assert.equal((await B.get(`/api/orgs/${org}/resources/export`)).status, 403)
    assert.equal((await importRes(B, csv('Resource Name,Building Id'))).status, 403)
  })

  test('import : création, avertissement de longueur, équipement par colonne #, BOM toléré', async () => {
    const r = await importRes(A, '﻿' + csv(
      'Resource Name,Building Id,Resource Category,Floor Name,Capacity,#Projecteur',
      `Salle A,CSV-${run},CONFERENCE_ROOM,1,8,TRUE`,
      `${'Très long nom '.repeat(5)},CSV-${run},CONFERENCE_ROOM,2,4,FALSE`,
      `"Vélo, rouge",CSV-${run},OTHER,RDC,1,`,
    ))
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.created, 3)
    assert.ok(r.body.warnings.some(w => w.line === 3 && /45/.test(w.message)))
    const list = (await A.get(`/api/orgs/${org}/resources`)).body
    assert.equal(list.find(x => x.name === 'Salle A').features[0].name, 'Projecteur')
    assert.ok(list.some(x => x.name === 'Vélo, rouge'), 'virgule dans un champ entre guillemets')
  })

  test('export puis réimport : les lignes existantes sont mises à jour, pas dupliquées', async () => {
    const exp = await A.get(`/api/orgs/${org}/resources/export`)
    assert.equal(exp.status, 200)
    const text = typeof exp.body === 'string' ? exp.body : exp.raw
    assert.match(text.split('\r\n')[0], /^Resource Id,Resource Name,Building Id,Resource Category,Resource Type,Floor Name,Capacity,Floor Section,User Visible Description,Description,#Projecteur,Autogenerated name$/)
    const before = (await A.get(`/api/orgs/${org}/resources`)).body.length
    const edited = text.replace('Salle A', 'Salle Alpha')
    const r = await importRes(A, edited)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.created, 0)
    assert.equal(r.body.updated, before)
    const list = (await A.get(`/api/orgs/${org}/resources`)).body
    assert.equal(list.length, before)
    assert.ok(list.some(x => x.name === 'Salle Alpha'))
    assert.equal(list.find(x => x.name === 'Salle Alpha').features.length, 1, 'les équipements survivent à l\'aller-retour')
  })

  test('tout ou rien : une erreur à la ligne 3 n\'écrit pas la ligne 2, et toutes les erreurs sont listées avec leur ligne', async () => {
    const before = (await A.get(`/api/orgs/${org}/resources`)).body.length
    const r = await importRes(A, csv(
      'Resource Name,Building Id,Resource Category,Floor Name,Capacity',
      `Valide,CSV-${run},OTHER,1,2`,
      `Mauvais bâtiment,NOPE,OTHER,1,2`,
      `Mauvais étage,CSV-${run},OTHER,99,2`,
      `Capacité,CSV-${run},OTHER,1,0`,
      `Catégorie,CSV-${run},UNKNOWN,1,2`,
    ))
    assert.equal(r.status, 422)
    const errs = r.body.data.errors
    assert.deepEqual(errs.map(e => e.line), [3, 4, 5, 6])
    assert.match(errs[0].message, /Bâtiment inconnu/)
    assert.match(errs[1].message, /étage/)
    assert.match(errs[3].message, /CONFERENCE_ROOM ou OTHER/)
    assert.equal((await A.get(`/api/orgs/${org}/resources`)).body.length, before, 'rien n\'a été écrit')
  })

  test('en-têtes : colonne obligatoire absente, colonne inconnue, colonne répétée, équipement inconnu', async () => {
    const miss = await importRes(A, csv('Resource Name,Building Id', 'x,y'))
    assert.equal(miss.status, 422)
    assert.ok(miss.body.data.errors.some(e => /Colonne obligatoire absente/.test(e.message)))
    const unknown = await importRes(A, csv('Resource Name,Building Id,Resource Category,Floor Name,Capacity,Couleur', 'x,y,OTHER,1,1,rouge'))
    assert.ok(unknown.body.data.errors.some(e => /Colonne inconnue/.test(e.message)))
    const dup = await importRes(A, csv('Resource Name,Building Id,Resource Category,Floor Name,Capacity,Capacity', 'x,y,OTHER,1,1,1'))
    assert.ok(dup.body.data.errors.some(e => /double/.test(e.message)))
    const feat = await importRes(A, csv('Resource Name,Building Id,Resource Category,Floor Name,Capacity,#Inexistant', `x,CSV-${run},OTHER,1,1,TRUE`))
    assert.ok(feat.body.data.errors.some(e => /Équipement inconnu/.test(e.message)))
    const bool = await importRes(A, csv('Resource Name,Building Id,Resource Category,Floor Name,Capacity,#Projecteur', `x,CSV-${run},OTHER,1,1,PEUT-ETRE`))
    assert.ok(bool.body.data.errors.some(e => /TRUE ou FALSE/.test(e.message)))
  })

  test('identifiant de ressource : inconnu = création avec avertissement ; répété = erreur', async () => {
    const ghost = '11111111-1111-4111-8111-111111111111'
    const ok = await importRes(A, csv('Resource Id,Resource Name,Building Id,Resource Category,Floor Name,Capacity', `${ghost},Fantôme,CSV-${run},OTHER,1,1`))
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.created, 1)
    assert.ok(ok.body.warnings.some(w => /nouvelle ressource/.test(w.message)))
    assert.equal((await A.get(`/api/orgs/${org}/resources`)).body.some(x => x.id === ghost), false, 'l\'identifiant inconnu n\'est pas réutilisé')
    const dup = await importRes(A, csv('Resource Id,Resource Name,Building Id,Resource Category,Floor Name,Capacity', `${ghost},A,CSV-${run},OTHER,1,1`, `${ghost},B,CSV-${run},OTHER,1,1`))
    assert.equal(dup.status, 422)
    const bad = await importRes(A, csv('Resource Id,Resource Name,Building Id,Resource Category,Floor Name,Capacity', `pas-un-uuid,A,CSV-${run},OTHER,1,1`))
    assert.equal(bad.status, 422)
  })

  test('bâtiments : export, import (création et mise à jour), erreurs avec ligne', async () => {
    const exp = await A.get(`/api/orgs/${org}/buildings/export`)
    const text = typeof exp.body === 'string' ? exp.body : exp.raw
    assert.match(text.split('\r\n')[0], /^Building Id,Building Name,Address Line 1,/)
    const r = await A.post(`/api/orgs/${org}/buildings/import`, { csv: csv(
      'Building Id,Address Line 1,Country or Region,Floors,Locality',
      `CSV-${run},"2 avenue, centrale",CM,"RDC,1,2,3",Yaoundé`,
      `NEW-${run},3 rue X,CM,"1,2",Douala`,
    ) })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual([r.body.created, r.body.updated], [1, 1])
    const bad = await A.post(`/api/orgs/${org}/buildings/import`, { csv: csv('Building Id,Address Line 1,Country or Region,Floors', `Z-${run},x,CM,"1,1"`, `Y-${run},,CM,2`) })
    assert.equal(bad.status, 422)
    assert.deepEqual(bad.body.data.errors.map(e => e.line), [2, 3])
    const keep = await A.post(`/api/orgs/${org}/buildings/import`, { csv: csv('Building Id,Address Line 1,Country or Region,Floors', `CSV-${run},x,CM,"2,3"`) })
    assert.equal(keep.status, 422, 'retirer des étages encore utilisés par des ressources est refusé')
  })
})
