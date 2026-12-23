// Tests d'intégration : espace « Fichiers » (dossiers, envoi par morceaux, lecture, droits, corbeille, quotas, isolement entre organisations).
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import postgres from 'postgres'
import { BASE, addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const CHUNK = 3 * 1024 * 1024
const MB = 1024 * 1024
const sha = b => createHash('sha256').update(b).digest('hex')
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)])
const ZIP = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), randomBytes(500)])

describe('espace Fichiers', () => {
  let A, B, C, X, org, orgX
  const u = (path = '', o = org) => `/api/orgs/${o}/drive${path}`
  const raw = (c, method, path, body, headers = {}) => fetch(BASE + path, { method, headers: { origin: new URL(BASE).origin, cookie: c.cookie, 'content-type': 'application/octet-stream', ...headers }, body })
  const list = async (c, qs = '', o = org) => (await c.get(u(`/items${qs}`, o))).body
  const names = async (c, qs) => (await list(c, qs)).items.map(i => i.name)
  const folder = async (c, name, parentId = null) => {
    const r = await c.post(u('/folders'), { name, parentId }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body
  }
  const send = async (c, name, buf, { parentId = null, mode = 'ask', o = org } = {}) => {
    const s = await c.post(u('/uploads', o), { name, size: buf.length, parentId, mode })
    if (s.status !== 201) return s
    for (let n = 0; n * CHUNK < buf.length; n++) {
      const r = await raw(c, 'PUT', u(`/uploads/${s.body.uploadId}/chunks/${n}`, o), buf.subarray(n * CHUNK, (n + 1) * CHUNK))
      assert.equal(r.status, 200, await r.text())
    }
    return c.post(u(`/uploads/${s.body.uploadId}/complete`, o))
  }
  const put = async (...a) => { const r = await send(...a); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body }
  const share = (c, id, shares) => c.put(u(`/items/${id}/shares`), { shares })
  const patch = (c, id, b) => c.patch(u(`/items/${id}`), b)
  const code = r => r.body?.data?.code

  before(async () => {
    A = await register('drA', run); B = await register('drB', run); C = await register('drC', run); X = await register('drX', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    orgX = (await X.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
  })

  describe('dossiers et noms', () => {
    test('création, contenu, fil d\'Ariane ; noms invalides ou déjà pris refusés', async () => {
      const f = await folder(A, `Projets ${run}`)
      const g = await folder(A, 'Alpha', f.id)
      for (const name of ['', '  ', 'a/b', '..', 'x'.repeat(121)]) assert.equal((await A.post(u('/folders'), { name })).status, 400, name)
      const dup = await A.post(u('/folders'), { name: `PROJETS ${run}` })
      assert.equal(dup.status, 409); assert.equal(code(dup), 'NAME_TAKEN'); assert.equal(dup.body.data.existing.id, f.id)
      assert.equal((await B.post(u('/folders'), { name: `Projets ${run}` })).status, 201, 'chacun sa racine')
      const l = await list(A, `?parent=${g.id}`)
      assert.deepEqual(l.path.map(p => p.name), [`Projets ${run}`, 'Alpha']); assert.equal(l.mine, true); assert.equal(l.folder.role, 'owner')
      assert.equal((await list(A)).items.find(i => i.id === f.id).children, 1)
    })
    test('renommer et déplacer : pas dans soi-même, pas de doublon, profondeur limitée', async () => {
      const a = await folder(A, `Dep ${run}`); const b = await folder(A, 'Dedans', a.id); const c = await folder(A, `Autre ${run}`)
      assert.equal((await patch(A, b.id, { name: 'Renommé' })).body.name, 'Renommé')
      assert.equal(code(await patch(A, a.id, { parentId: b.id })), 'INTO_ITSELF')
      assert.equal((await patch(A, a.id, { parentId: a.id })).status, 400)
      assert.equal(code(await patch(A, a.id, { name: `autre ${run}` })), 'NAME_TAKEN')
      await folder(A, 'Renommé', c.id)
      const m = await patch(A, b.id, { parentId: c.id })
      assert.equal(m.body.name, 'Renommé (2)', 'numéro ajouté à l\'arrivée'); assert.equal(m.body.parentId, c.id)
      assert.equal((await patch(A, a.id, {})).status, 400)
      let p = (await folder(A, `Prof ${run}`)).id
      for (let i = 2; i <= 20; i++) p = (await folder(A, `n${i}`, p)).id
      assert.equal(code(await A.post(u('/folders'), { name: 'trop', parentId: p })), 'TOO_DEEP')
      assert.equal(code(await patch(A, c.id, { parentId: p })), 'TOO_DEEP')
    })
    test('deux déplacements croisés simultanés ne créent jamais de boucle', async () => {
      const a = await folder(A, `Croix1 ${run}`); const b = await folder(A, `Croix2 ${run}`)
      const r = await Promise.all([patch(A, a.id, { parentId: b.id }), patch(A, b.id, { parentId: a.id })])
      assert.deepEqual(r.map(x => x.status).sort(), [200, 400])
    })
  })

  describe('envoi et lecture', () => {
    test('8 Mo en 3 morceaux, dans le désordre et avec renvoi : contenu identique, plages exactes', async () => {
      const buf = Buffer.concat([ZIP, randomBytes(8 * MB)])
      const s = await A.post(u('/uploads'), { name: `Rapport ${run}.docx`, size: buf.length })
      assert.equal(s.status, 201); assert.equal(s.body.chunkBytes, CHUNK)
      const up = u(`/uploads/${s.body.uploadId}`)
      const part = n => buf.subarray(n * CHUNK, (n + 1) * CHUNK)
      assert.equal((await raw(A, 'PUT', `${up}/chunks/2`, part(2))).status, 200)
      const early = await A.post(`${up}/complete`)
      assert.equal(early.status, 409); assert.deepEqual(early.body.data.missing, [0, 1])
      assert.equal((await raw(A, 'PUT', `${up}/chunks/0`, part(0))).status, 200)
      assert.equal((await (await raw(A, 'PUT', `${up}/chunks/0`, part(0))).json()).duplicate, true)
      assert.equal((await raw(A, 'PUT', `${up}/chunks/1`, part(1).subarray(5))).status, 400, 'taille inattendue')
      assert.equal((await raw(A, 'PUT', `${up}/chunks/3`, part(2))).status, 400, 'morceau hors du fichier')
      assert.equal((await raw(A, 'PUT', `${up}/chunks/1`, Buffer.alloc(CHUNK + 1))).status, 413)
      assert.equal((await raw(B, 'PUT', `${up}/chunks/1`, part(1))).status, 404, 'envoi d\'une autre personne')
      assert.equal((await raw(A, 'PUT', `${up}/chunks/1`, part(1))).status, 200)
      const it = (await A.post(`${up}/complete`)).body
      assert.equal(it.mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'); assert.equal(it.size, buf.length)
      assert.equal((await A.post(`${up}/complete`)).body.id, it.id, 'terminer deux fois : même fichier')
      const full = await raw(A, 'GET', u(`/items/${it.id}/content`))
      assert.match(full.headers.get('content-disposition'), /^attachment; /)
      assert.equal(full.headers.get('content-length'), String(buf.length))
      assert.equal(sha(Buffer.from(await full.arrayBuffer())), sha(buf))
      for (const [range, from, to] of [[`bytes=${CHUNK - 10}-${CHUNK + 9}`, CHUNK - 10, CHUNK + 10], ['bytes=-7', buf.length - 7, buf.length], [`bytes=${2 * CHUNK}-`, 2 * CHUNK, buf.length]]) {
        const r = await raw(A, 'GET', u(`/items/${it.id}/content`), undefined, { range })
        assert.equal(r.status, 206); assert.equal(sha(Buffer.from(await r.arrayBuffer())), sha(buf.subarray(from, to)), range)
      }
      assert.equal((await raw(A, 'GET', u(`/items/${it.id}/content`), undefined, { range: `bytes=${buf.length}-` })).status, 416)
      const again = await raw(A, 'GET', u(`/items/${it.id}/content`), undefined, { 'if-none-match': full.headers.get('etag') })
      assert.equal(again.status, 304)
    })
    test('type reconnu par le contenu ; formats dangereux, vides ou trop gros refusés', async () => {
      const png = await put(A, `image ${run}.txt`, PNG)
      assert.equal(png.mime, 'image/png')
      const r = await raw(A, 'GET', u(`/items/${png.id}/content`))
      assert.match(r.headers.get('content-disposition'), /^inline; /); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.match(r.headers.get('content-security-policy'), /sandbox/)
      assert.match((await raw(A, 'GET', u(`/items/${png.id}/content?download=1`))).headers.get('content-disposition'), /^attachment; /)
      const fr = Buffer.from('é'.repeat(6000)); assert.equal((await put(A, `accents ${run}.txt`, Buffer.concat([Buffer.from('a'), fr]))).mime, 'text/plain')
      for (const name of ['virus.exe', 'page.html', 'dessin.SVG']) assert.equal(code(await send(A, name, PNG)), 'BLOCKED_TYPE')
      assert.equal(code(await patch(A, png.id, { name: 'image.exe' })), 'BLOCKED_TYPE', 'pas de contournement par renommage')
      assert.equal(code(await send(A, 'vide.txt', Buffer.alloc(0))), 'EMPTY_FILE')
      assert.equal(code(await A.post(u('/uploads'), { name: 'gros.zip', size: 50 * MB + 1 })), 'TOO_BIG')
    })
    test('nom déjà pris : demander, garder les deux ou nouvelle version (5 conservées)', async () => {
      const f = await folder(A, `Versions ${run}`)
      const v1 = await put(A, 'notes.txt', Buffer.from('version 1'), { parentId: f.id })
      const ask = await send(A, 'NOTES.txt', Buffer.from('x'), { parentId: f.id })
      assert.equal(ask.status, 409); assert.equal(ask.body.data.existing.id, v1.id)
      assert.equal((await put(A, 'notes.txt', Buffer.from('autre'), { parentId: f.id, mode: 'rename' })).name, 'notes (2).txt')
      for (let i = 2; i <= 7; i++) assert.equal((await put(A, 'notes.txt', Buffer.from(`version ${i}`), { parentId: f.id, mode: 'replace' })).id, v1.id)
      const d = (await A.get(u(`/items/${v1.id}`))).body
      assert.deepEqual(d.versions.map(v => [v.n, v.current]), [[7, true], [6, false], [5, false], [4, false], [3, false]])
      const read = async q => (await raw(A, 'GET', u(`/items/${v1.id}/content${q}`))).text()
      assert.equal(await read(''), 'version 7'); assert.equal(await read(`?v=${d.versions[4].id}`), 'version 3')
      const other = (await A.get(u(`/items/${(await list(A, `?parent=${f.id}`)).items[0].id}`))).body
      assert.equal((await raw(A, 'GET', u(`/items/${v1.id}/content?v=${other.versions[0].id}`))).status, 404, 'version d\'un autre fichier')
      const sub = await folder(A, 'données.txt', f.id)
      assert.equal(code(await send(A, 'données.txt', Buffer.from('x'), { parentId: f.id, mode: 'replace' })), 'NAME_TAKEN', `un fichier ne remplace pas un dossier (${sub.id})`)
    })
    test('annuler un envoi libère la place', async () => {
      const before = (await A.get(u('/usage'))).body.used
      const s = await A.post(u('/uploads'), { name: `annulé ${run}.bin`, size: 5 * MB })
      assert.equal((await A.get(u('/usage'))).body.used, before + 5 * MB, 'place réservée')
      assert.equal((await A.del(u(`/uploads/${s.body.uploadId}`))).status, 200)
      assert.equal((await A.get(u('/usage'))).body.used, before)
      assert.equal(code(await A.post(u(`/uploads/${s.body.uploadId}/complete`))), 'NO_UPLOAD')
    })
  })

  describe('droits', () => {
    let f, doc, sub
    before(async () => {
      f = await folder(A, `Partagé ${run}`); sub = await folder(A, 'Sous', f.id)
      doc = await put(A, 'plan.txt', Buffer.from('secret'), { parentId: sub.id })
    })
    test('privé par défaut : invisible des collègues, y compris en recherche et par identifiant', async () => {
      for (const c of [B, C]) {
        assert.equal((await c.get(u(`/items/${doc.id}`))).status, 404); assert.equal((await raw(c, 'GET', u(`/items/${doc.id}/content`))).status, 404)
        assert.equal((await c.get(u(`/items?parent=${f.id}`))).status, 404); assert.deepEqual(await names(c, '?view=shared'), [])
        assert.equal((await list(c, '?q=plan')).items.length, 0)
        for (const r of [await patch(c, doc.id, { name: 'x' }), await c.post(u(`/items/${doc.id}/trash`)), await c.del(u(`/items/${doc.id}`)), await share(c, doc.id, []), await c.post(u('/folders'), { name: 'x', parentId: f.id }), await send(c, 'x.txt', Buffer.from('x'), { parentId: f.id })]) assert.equal(r.status, 404)
      }
    })
    test('un administrateur n\'ouvre pas les fichiers privés des membres : il ne voit que la place occupée', async () => {
      const p = await put(B, `privé ${run}.txt`, Buffer.from('à moi'))
      assert.equal((await A.get(u(`/items/${p.id}`))).status, 404)
      const us = (await A.get(u('/usage'))).body
      assert.ok(us.members.find(m => m.id === B.id).bytes >= 5); assert.equal((await B.get(u('/usage'))).body.members, null)
    })
    test('lecteur : lit tout le contenu du dossier, ne modifie rien', async () => {
      assert.equal((await share(A, f.id, [{ type: 'user', id: B.id, role: 'viewer' }])).status, 200)
      assert.deepEqual(await names(B, '?view=shared'), [`Partagé ${run}`])
      assert.equal(await (await raw(B, 'GET', u(`/items/${doc.id}/content`))).text(), 'secret')
      const d = (await B.get(u(`/items/${doc.id}`))).body
      assert.equal(d.role, 'viewer'); assert.equal(d.shares, null); assert.deepEqual(d.path.map(p => p.name), [`Partagé ${run}`, 'Sous'])
      assert.equal((await list(B, '?q=PLAN')).items.length, 1)
      for (const r of [await patch(B, doc.id, { name: 'x.txt' }), await B.post(u(`/items/${doc.id}/trash`)), await share(B, doc.id, []), await B.post(u('/folders'), { name: 'x', parentId: f.id }), await send(B, 'x.txt', Buffer.from('x'), { parentId: f.id })]) assert.equal(r.status, 403)
      assert.equal((await C.get(u(`/items/${doc.id}`))).status, 404, 'les autres ne voient toujours rien')
    })
    test('éditeur : ajoute, renomme, remplace, supprime dans le dossier, mais ne change pas les accès ni ne sort un fichier', async () => {
      await share(A, f.id, [{ type: 'user', id: B.id, role: 'editor' }])
      const mine = await put(B, 'de B.txt', Buffer.from('b'), { parentId: sub.id })
      assert.equal(mine.owner.id, B.id); assert.equal((await A.get(u(`/items/${mine.id}`))).body.role, 'owner', 'le propriétaire du dossier garde tous les droits')
      assert.equal((await patch(B, doc.id, { name: 'plan v2.txt' })).status, 200)
      assert.equal((await put(B, 'plan v2.txt', Buffer.from('v2'), { parentId: sub.id, mode: 'replace' })).id, doc.id)
      assert.equal((await share(B, doc.id, [{ type: 'everyone', role: 'viewer' }])).status, 403)
      const open = await folder(B, `À tous ${run}`); await share(B, open.id, [{ type: 'everyone', role: 'viewer' }])
      assert.equal(code(await patch(B, doc.id, { parentId: open.id })), 'OTHER_TREE')
      assert.equal(code(await patch(B, doc.id, { parentId: null })), 'NOT_YOURS')
      assert.equal(code(await patch(A, mine.id, { parentId: null })), 'NOT_YOURS')
      assert.equal((await patch(B, doc.id, { parentId: f.id })).status, 200, 'à l\'intérieur du dossier partagé')
      assert.equal((await B.post(u(`/items/${f.id}/trash`))).status, 403, 'pas le dossier partagé lui-même')
      assert.equal((await B.post(u(`/items/${doc.id}/trash`))).status, 200)
      assert.equal((await B.del(u(`/items/${doc.id}`))).status, 403, 'suppression définitive : propriétaire seulement')
      assert.ok((await names(A, '?view=trash')).includes('plan v2.txt'))
      assert.equal((await B.post(u(`/items/${doc.id}/restore`))).status, 200)
    })
    test('groupe et toute l\'organisation ; retirer l\'accès est immédiat, chacun retrouve ce qu\'il a déposé', async () => {
      const g = (await A.post(`/api/orgs/${org}/groups`, { name: `Drive ${run}`, timezone: 'Europe/Paris', visibility: 'members', memberIds: [C.id] })).body
      assert.equal((await share(A, f.id, [{ type: 'group', id: g.id, role: 'viewer' }])).status, 200)
      assert.equal((await C.get(u(`/items/${doc.id}`))).body.role, 'viewer'); assert.equal((await B.get(u(`/items/${doc.id}`))).status, 404)
      assert.ok((await names(B)).includes('de B.txt'), 'le fichier de B reste joignable à sa racine')
      const o = await folder(B, `Grp ${run}`)
      assert.equal(code(await share(B, o.id, [{ type: 'group', id: g.id, role: 'viewer' }])), 'NO_GROUP', 'groupe privé dont B ne fait pas partie')
      await share(A, f.id, [{ type: 'everyone', role: 'viewer' }, { type: 'user', id: B.id, role: 'editor' }])
      assert.equal((await C.get(u(`/items/${doc.id}`))).body.role, 'viewer'); assert.equal((await B.get(u(`/items/${doc.id}`))).body.role, 'editor', 'le droit le plus élevé l\'emporte')
      const d = (await A.get(u(`/items/${doc.id}`))).body
      assert.deepEqual(d.shares.map(s => [s.type, s.role, s.inheritedFrom]), [['everyone', 'viewer', `Partagé ${run}`], ['user', 'editor', `Partagé ${run}`]])
    })
    test('partages invalides refusés', async () => {
      for (const s of [[{ type: 'user', id: A.id, role: 'viewer' }], [{ type: 'user', id: X.id, role: 'viewer' }], [{ type: 'user', id: B.id, role: 'owner' }], [{ type: 'user', role: 'viewer' }], [{ type: 'group', id: B.id, role: 'viewer' }]]) assert.equal((await share(A, f.id, s)).status, 400, JSON.stringify(s))
    })
  })

  describe('corbeille', () => {
    test('le contenu suit son dossier ; restauration à sa place, ou à la racine si le dossier est supprimé', async () => {
      const f = await folder(A, `Corb ${run}`); const d = await put(A, 'a.txt', Buffer.from('a'), { parentId: f.id }); const e = await put(A, 'b.txt', Buffer.from('b'), { parentId: f.id })
      assert.equal(code(await A.del(u(`/items/${d.id}`))), 'NOT_TRASHED')
      await A.post(u(`/items/${e.id}/trash`)); await A.post(u(`/items/${f.id}/trash`))
      assert.equal((await A.get(u(`/items/${d.id}`))).status, 404); assert.equal((await raw(A, 'GET', u(`/items/${d.id}/content`))).status, 404)
      assert.equal((await list(A, `?q=${encodeURIComponent('Corb')}`)).items.length, 0)
      const back = (await A.post(u(`/items/${e.id}/restore`))).body
      assert.equal(back.moved, true); assert.ok((await names(A)).includes('b.txt'))
      await folder(A, `Corb ${run}`)
      assert.equal((await A.post(u(`/items/${f.id}/restore`))).body.name, `Corb ${run} (2)`)
      assert.equal((await A.get(u(`/items/${d.id}`))).status, 200)
    })
    test('supprimer définitivement libère la place ; vider ne touche pas aux éléments des autres', async () => {
      const f = await folder(A, `Purge ${run}`); await put(A, 'gros.bin', randomBytes(2 * MB), { parentId: f.id })
      const used = (await A.get(u('/usage'))).body.used
      await A.post(u(`/items/${f.id}/trash`))
      const us = (await A.get(u('/usage'))).body; assert.equal(us.used, used, 'la corbeille compte'); assert.ok(us.trash >= 2 * MB)
      assert.equal((await A.del(u(`/items/${f.id}`))).status, 200)
      assert.equal((await A.get(u('/usage'))).body.used, used - 2 * MB)
      const b = await put(B, `corbeille B ${run}.txt`, Buffer.from('b')); await B.post(u(`/items/${b.id}/trash`))
      assert.equal((await A.del(u('/trash'))).status, 200)
      assert.deepEqual((await list(A, '?view=trash')).items, []); assert.ok((await names(B, '?view=trash')).includes(`corbeille B ${run}.txt`))
    })
  })

  describe('quotas', () => {
    after(() => A.put(u('/settings'), { memberLimit: null }))
    test('limite par personne : réservée aux administrateurs, bloque les nouveaux envois seulement', async () => {
      assert.equal((await B.put(u('/settings'), { memberLimit: 10 * MB })).status, 403)
      assert.equal((await A.put(u('/settings'), { memberLimit: 5 })).status, 400); assert.equal(code(await A.put(u('/settings'), { memberLimit: 10 ** 13 })), 'ABOVE_ORG')
      assert.equal((await A.put(u('/settings'), { memberLimit: 3 * MB })).status, 200)
      assert.equal(code(await send(C, 'c.bin', randomBytes(3 * MB + 1))), 'MEMBER_QUOTA')
      const r = await Promise.all([1, 2, 3].map(i => C.post(u('/uploads'), { name: `course ${i}.bin`, size: 2 * MB })))
      assert.deepEqual(r.map(x => x.status).sort(), [201, 507, 507], 'envois simultanés : la limite tient')
    })
    test('limite de l\'organisation', async () => {
      const { limit } = (await X.get(u('/usage', orgX))).body
      const n = Math.floor(limit / (50 * MB))
      for (let i = 0; i < n; i++) assert.equal((await X.post(u('/uploads', orgX), { name: `r${i}.bin`, size: 50 * MB })).status, 201)
      assert.equal(code(await X.post(u('/uploads', orgX), { name: 'trop.bin', size: Math.min(50 * MB, limit - n * 50 * MB + 1) })), 'ORG_QUOTA')
    })
  })

  describe('isolement entre organisations', () => {
    test('une organisation ne voit, ne lit et ne modifie jamais les fichiers d\'une autre', async () => {
      const f = await folder(A, `Iso ${run}`); const d = await put(A, 'iso.txt', Buffer.from('confidentiel'), { parentId: f.id })
      await share(A, f.id, [{ type: 'everyone', role: 'editor' }])
      const v = (await A.get(u(`/items/${d.id}`))).body.versions[0].id
      // Par l'adresse de l'organisation de A (dont X n'est pas membre), puis par celle de X avec les identifiants de A.
      for (const o of [org, orgX]) {
        for (const r of [
          await X.get(u(`/items/${d.id}`, o)), await X.get(u(`/items?parent=${f.id}`, o)), await X.patch(u(`/items/${d.id}`, o), { name: 'x' }), await X.post(u(`/items/${d.id}/trash`, o)), await X.post(u(`/items/${d.id}/restore`, o)),
          await X.del(u(`/items/${d.id}`, o)), await X.put(u(`/items/${d.id}/shares`, o), { shares: [] }), await X.post(u('/folders', o), { name: 'x', parentId: f.id }), await X.post(u('/uploads', o), { name: 'x.txt', size: 1, parentId: f.id }), await X.post(u(`/uploads/${v}/complete`, o)),
        ]) assert.equal(r.status, 404, `${o === org ? 'adresse de A' : 'adresse de X'} : ${JSON.stringify(r.body)}`)
        assert.equal((await raw(X, 'GET', u(`/items/${d.id}/content?v=${v}`, o))).status, 404)
      }
      for (const p of ['/items', '/items?view=shared', '/items?view=trash', '/items?q=iso', '/usage']) assert.equal((await X.get(u(p))).status, 404)
      for (const p of ['', '?view=shared', '?view=trash', '?q=iso']) assert.deepEqual((await list(X, p, orgX)).items, [])
      assert.equal(await (await raw(A, 'GET', u(`/items/${d.id}/content`))).text(), 'confidentiel')
      const anon = await fetch(BASE + u(`/items/${d.id}/content`)); assert.equal(anon.status, 401)
    })
    test('dans la base : sans contexte d\'organisation, le rôle applicatif ne voit rien et ne peut rien écrire', async (t) => {
      const url = process.env.NUXT_DATABASE_URL
      if (!url) return t.skip('NUXT_DATABASE_URL absente')
      const sql = postgres(url, { max: 1, prepare: false })
      try {
        for (const table of ['drive_items', 'drive_versions', 'drive_chunks', 'drive_shares', 'drive_settings']) {
          assert.equal((await sql`SELECT count(*)::int AS n FROM ${sql(table)}`)[0].n, 0, table)
          const seen = await sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${orgX}, true)`; return tx`SELECT DISTINCT org_id FROM ${tx(table)}` })
          assert.ok(seen.every(r => r.org_id === orgX), table)
        }
        await assert.rejects(sql.begin(async (tx) => {
          await tx`SELECT set_config('app.org_id', ${orgX}, true)`
          await tx`INSERT INTO drive_items (org_id, kind, name, owner_id, updated_by) VALUES (${org}, 'folder', 'intrus', ${A.id}, ${A.id})`
        }), /row-level security/)
      } finally { await sql.end() }
    })
  })
})
