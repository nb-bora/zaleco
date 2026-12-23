// Tests d'intégration : modification en ligne. Un faux serveur de documents joue le protocole d'ONLYOFFICE (adresses signées, retours, conversion, commandes).
// Serveur lancé avec NUXT_PUBLIC_OFFICE_URL / NUXT_OFFICE_INTERNAL_URL vers ce faux serveur et NUXT_OFFICE_JWT_SECRET.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { BASE, addMember, register } from './lib/zaleko-client.mjs'
import { signJwt, verifyJwt } from '../server/utils/office.ts'

const SECRET = process.env.NUXT_OFFICE_JWT_SECRET
const OFFICE = process.env.NUXT_OFFICE_INTERNAL_URL || process.env.NUXT_PUBLIC_OFFICE_URL
const FAKE = process.env.OFFICE_TEST_FAKE === '1' && SECRET && OFFICE
const run = Date.now().toString(36)
const CHUNK = 3 * 1024 * 1024
const zip = (label, size = 0) => Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from(label), randomBytes(size)])
const wait = ms => new Promise(r => setTimeout(r, ms))

describe('modification en ligne', { skip: FAKE ? false : 'faux serveur de documents non configuré (OFFICE_TEST_FAKE=1)' }, () => {
  let A, B, C, X, org, orgX, srv
  const files = new Map(); const commands = []; const conversions = []; let fail = false
  const u = (path = '', o = org) => `/api/orgs/${o}/drive${path}`
  const code = r => r.body?.data?.code
  const raw = (c, path) => fetch(BASE + path, { headers: { cookie: c.cookie } })
  const content = async (c, id, q = '') => Buffer.from(await (await raw(c, u(`/items/${id}/content${q}`))).arrayBuffer())
  const create = async (c, name, ext = 'docx', parentId = null) => { const r = await c.post(u('/documents'), { name, ext, parentId }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body }
  const upload = async (c, name, buf, mode = 'ask') => {
    const s = await c.post(u('/uploads'), { name, size: buf.length, mode }); if (s.status !== 201) return s
    for (let n = 0; n * CHUNK < buf.length; n++) assert.equal((await fetch(BASE + u(`/uploads/${s.body.uploadId}/chunks/${n}`), { method: 'PUT', headers: { origin: new URL(BASE).origin, cookie: c.cookie }, body: buf.subarray(n * CHUNK, (n + 1) * CHUNK) })).status, 200)
    return c.post(u(`/uploads/${s.body.uploadId}/complete`))
  }
  const edit = async (c, id) => { const r = await c.post(u(`/items/${id}/editor`), {}); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body }
  const detail = async (c, id) => (await c.get(u(`/items/${id}`))).body
  /** Retour du serveur de documents, signé comme le fait ONLYOFFICE (en-tête Authorization, contenu sous « payload »). */
  const callback = (cfg, p, { secret = SECRET, key = cfg.document.key, headers } = {}) => fetch(cfg.editorConfig.callbackUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'authorization': `Bearer ${signJwt({ payload: { key, ...p } }, secret, 60)}`, ...headers }, body: '{}' })
  const saved = (cfg, status, users, buf) => { const n = `/cache/files/${files.size}.docx`; files.set(n, buf); return callback(cfg, { status, users, url: `${OFFICE}${n}?md5=x` }) }

  before(async () => {
    srv = createServer(async (req, res) => {
      const path = req.url.split('?')[0]
      if (req.method === 'GET' && files.has(path)) { res.writeHead(fail ? 500 : 200); return res.end(fail ? '' : files.get(path)) }
      let body = ''; for await (const c of req) body += c
      const p = body ? verifyJwt(JSON.parse(body).token, SECRET) : null
      const json = v => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
      if (!p) { res.writeHead(404); return res.end() }
      if (path === '/command') { commands.push(p); return json({ error: 0, key: p.key }) }
      if (path === '/converter') {
        const src = Buffer.from(await (await fetch(p.url)).arrayBuffer()); conversions.push(p)
        if (src.includes('illisible')) return json({ error: -3 })
        files.set('/cache/conv', zip(`converti:${src.length}`)); return json({ endConvert: true, fileType: p.outputtype, fileUrl: `${OFFICE}/cache/conv`, percent: 100 })
      }
      res.writeHead(404); res.end()
    })
    await new Promise((ok, ko) => { srv.once('error', ko); srv.listen(Number(new URL(OFFICE).port), ok) })
    A = await register('ofA', run); B = await register('ofB', run); C = await register('ofC', run); X = await register('ofX', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id; orgX = (await X.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
  })
  after(() => srv?.close())

  test('créer un document texte, un classeur, une présentation : vrais fichiers, nom et droits contrôlés', async () => {
    for (const ext of ['docx', 'xlsx', 'pptx']) {
      const d = await create(A, `Neuf ${run}`, ext)
      assert.equal(d.name, `Neuf ${run}.${ext}`); assert.match(d.mime, /openxmlformats/)
      const b = await content(A, d.id); assert.equal(b.length, d.size); assert.ok(b.includes('[Content_Types].xml'))
    }
    assert.equal(code(await A.post(u('/documents'), { name: `Neuf ${run}.docx`, ext: 'docx' })), 'NAME_TAKEN')
    for (const b of [{ name: ' ', ext: 'docx' }, { name: 'a/b', ext: 'docx' }, { name: 'a', ext: 'exe' }]) assert.equal((await A.post(u('/documents'), b)).status, 400, JSON.stringify(b))
    const f = (await A.post(u('/folders'), { name: `Privé ${run}` })).body
    assert.equal((await B.post(u('/documents'), { name: 'x', ext: 'docx', parentId: f.id })).status, 404)
  })

  test('ouvrir : configuration signée, session commune aux éditeurs, contenu servi au serveur de documents seulement', async () => {
    const d = await create(A, `Commun ${run}`); await A.put(u(`/items/${d.id}/shares`), { shares: [{ type: 'user', id: B.id, role: 'editor' }, { type: 'user', id: C.id, role: 'viewer' }] })
    const [a, b] = await Promise.all([edit(A, d.id), edit(B, d.id)])
    assert.equal(a.config.document.key, b.config.document.key, 'même session, même en ouvrant au même instant')
    const signed = verifyJwt(a.config.token, SECRET); assert.equal(signed.document.key, a.config.document.key); assert.equal(signed.document.permissions.edit, true)
    assert.equal(b.config.editorConfig.user.id, B.id); assert.equal(a.editing, true)
    const c = await edit(C, d.id)
    assert.equal(c.editing, false); assert.equal(c.config.editorConfig.mode, 'view'); assert.equal(c.config.document.permissions.edit, false); assert.equal(c.config.document.key, a.config.document.key, 'le lecteur suit la session en direct')
    const m = (await A.post(u(`/items/${d.id}/editor`), { mobile: true })).body; assert.deepEqual([m.editing, m.readOnlyReason, m.config.type, m.config.editorConfig.mode], [false, 'mobile', 'mobile', 'view'], 'téléphone : lecture seule')
    const got = await fetch(a.config.document.url); assert.equal(got.status, 200); assert.ok(Buffer.from(await got.arrayBuffer()).equals(await content(A, d.id)))
    for (const bad of [a.config.document.url.slice(0, -3), a.config.document.url.replace(/t=.*/, ''), a.config.editorConfig.callbackUrl.replace('callback', 'content')]) assert.equal((await fetch(bad)).status, 403)
    assert.equal((await X.post(u(`/items/${d.id}/editor`), {})).status, 404); assert.equal((await X.post(u(`/items/${d.id}/editor`, orgX), {})).status, 404, 'autre organisation')
    const t = (await upload(A, `t ${run}.txt`, Buffer.from('texte'))).body; assert.equal(code(await A.post(u(`/items/${t.id}/editor`), {})), 'NOT_OFFICE')
  })

  test('enregistrer : une version par session, clé renouvelée ensuite, 8 Mo sans limite de requête', async () => {
    const d = await create(A, `Sauve ${run}`); const s1 = (await edit(A, d.id)).config
    assert.equal((await callback(s1, { status: 1, users: [A.id] })).status, 200)
    assert.deepEqual((await detail(A, d.id)).editors, ['ofA Test'])
    const v2 = zip('v2'); assert.deepEqual(await (await saved(s1, 6, [A.id], v2)).json(), { error: 0 })
    assert.ok((await content(A, d.id)).equals(v2)); assert.equal((await edit(A, d.id)).config.document.key, s1.document.key, 'la session continue')
    const big = zip('v2 final', 8 * 1024 * 1024); await saved(s1, 6, [A.id], zip('v2 bis')); assert.equal((await saved(s1, 2, [A.id], big)).status, 200)
    let x = await detail(A, d.id)
    assert.deepEqual(x.versions.map(v => v.n), [2, 1], 'trois enregistrements, une seule nouvelle version'); assert.deepEqual(x.editors, []); assert.equal(x.size, big.length); assert.ok((await content(A, d.id)).equals(big))
    await saved(s1, 2, [A.id], big); assert.equal((await detail(A, d.id)).versions.length, 2, 'retour rejoué : pas de doublon')
    const s2 = (await edit(A, d.id)).config; assert.notEqual(s2.document.key, s1.document.key); assert.ok(Buffer.from(await (await fetch(s2.document.url)).arrayBuffer()).equals(big))
    await saved(s2, 2, [A.id], zip('v3')); await saved(s1, 2, [A.id], zip('vieux retour'))
    x = await detail(A, d.id); assert.deepEqual(x.versions.map(v => v.n), [3, 2, 1]); assert.ok((await content(A, d.id)).equals(zip('v3')), 'un vieux retour n\'écrase jamais une version plus récente')
    const s3 = (await edit(A, d.id)).config; await callback(s3, { status: 4 }); assert.equal((await detail(A, d.id)).versions.length, 3, 'fermé sans changement'); assert.notEqual((await edit(A, d.id)).config.document.key, s3.document.key)
  })

  test('enregistrement régulier : demandé au serveur de documents pour la session ouverte, par les seules personnes qui modifient', async () => {
    const d = await create(A, `Régulier ${run}`); await A.put(u(`/items/${d.id}/shares`), { shares: [{ type: 'user', id: C.id, role: 'viewer' }] }); commands.length = 0
    assert.equal((await A.post(u(`/items/${d.id}/save`))).status, 202); assert.equal(commands.length, 0, 'aucune session : rien à demander')
    const s = (await edit(A, d.id)).config; assert.equal((await A.post(u(`/items/${d.id}/save`))).status, 202); assert.deepEqual(commands.map(c => [c.c, c.key]), [['forcesave', s.document.key]])
    assert.equal((await C.post(u(`/items/${d.id}/save`))).status, 403); assert.equal((await B.post(u(`/items/${d.id}/save`))).status, 404); assert.equal((await X.post(u(`/items/${d.id}/save`))).status, 404); assert.equal(commands.length, 1)
  })

  test('échec d\'enregistrement : erreur renvoyée pour que l\'éditeur réessaie, session et document intacts', async () => {
    const d = await create(A, `Panne ${run}`); const s = (await edit(A, d.id)).config; const before = await content(A, d.id)
    fail = true; try { assert.ok((await saved(s, 2, [A.id], zip('perdu ?'))).status >= 500) } finally { fail = false }
    assert.ok((await content(A, d.id)).equals(before)); assert.equal((await edit(A, d.id)).config.document.key, s.document.key)
    assert.equal((await saved(s, 2, [A.id], zip('repris'))).status, 200); assert.ok((await content(A, d.id)).equals(zip('repris')))
  })

  test('faux retours refusés : sans jeton, mauvaise signature, autre session, configuration rejouée ; adresse étrangère jamais appelée', async () => {
    const d = await create(A, `Pirate ${run}`); const e = await create(A, `Autre ${run}`); const s = (await edit(A, d.id)).config; const t = (await edit(A, e.id)).config; const before = await content(A, d.id)
    files.set('/x', zip('pirate')); const p = { status: 2, users: [A.id], url: `${OFFICE}/x` }
    const post = (url, headers, body = '{}') => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })
    const statuses = [
      (await post(s.editorConfig.callbackUrl, {}, JSON.stringify({ key: s.document.key, ...p }))).status,
      (await callback(s, p, { secret: 'autre-secret' })).status,
      (await callback(s, p, { key: t.document.key })).status,
      (await post(s.editorConfig.callbackUrl, { authorization: `Bearer ${s.token}` })).status,
      (await post(s.editorConfig.callbackUrl.replace(/\?t=.*/, ''), { authorization: `Bearer ${signJwt({ payload: { key: s.document.key, ...p } }, SECRET, 60)}` })).status,
      (await post(s.document.url.replace('content', 'callback'), { authorization: `Bearer ${signJwt({ payload: { key: s.document.key, ...p } }, SECRET, 60)}` })).status,
    ]
    assert.deepEqual(statuses, [403, 403, 403, 403, 403, 403]); assert.ok((await content(A, d.id)).equals(before))
    let hit = false; const evil = createServer((q, r) => { hit = true; r.end(zip('ailleurs')) }); await new Promise(r => evil.listen(0, r))
    const r = await callback(s, { ...p, url: `http://localhost:${evil.address().port}/inconnu` }); evil.close()
    assert.ok(r.status >= 500); assert.equal(hit, false, 'seul le serveur de documents configuré est contacté')
    assert.equal((await fetch(BASE + u('/folders'), { method: 'POST', headers: { 'content-type': 'application/json', 'cookie': A.cookie }, body: '{"name":"csrf"}' })).status, 403, 'la protection CSRF reste active ailleurs')
  })

  test('accès retiré, corbeille ou renommage pendant la modification : l\'éditeur est prévenu, rien n\'est perdu', async () => {
    const f = (await A.post(u('/folders'), { name: `Équipe ${run}` })).body; const d = await create(A, 'plan', 'docx', f.id)
    const shares = r => A.put(u(`/items/${f.id}/shares`), { shares: r }); await shares([{ type: 'user', id: B.id, role: 'editor' }])
    const s = (await edit(B, d.id)).config; await callback(s, { status: 1, users: [A.id, B.id] }); commands.length = 0
    await A.patch(u(`/items/${d.id}`), { name: 'plan final.docx' }); assert.deepEqual([commands[0].c, commands[0].meta.title], ['meta', 'plan final.docx'])
    commands.length = 0; await shares([{ type: 'user', id: B.id, role: 'viewer' }]); assert.deepEqual(commands.map(c => [c.c, c.key, c.users]), [['drop', s.document.key, [B.id]]], 'seulement la personne concernée')
    assert.equal((await edit(B, d.id)).editing, false)
    commands.length = 0; await A.post(u(`/items/${f.id}/trash`)); assert.deepEqual(new Set(commands[0].users), new Set([A.id, B.id]), 'dossier supprimé : tout le monde')
    await saved(s, 2, [A.id], zip('avant corbeille')); await A.post(u(`/items/${f.id}/restore`)); assert.ok((await content(A, d.id)).equals(zip('avant corbeille')))
    const g = await create(A, `Purgé ${run}`); const sg = (await edit(A, g.id)).config; await A.post(u(`/items/${g.id}/trash`)); await A.del(u(`/items/${g.id}`)); assert.equal((await saved(sg, 2, [A.id], zip('trop tard'))).status, 200)
  })

  test('remplacer un fichier ouvert est refusé ; après fermeture, l\'éditeur repart du nouveau contenu', async () => {
    const d = await create(A, `Remplace ${run}`); const s = (await edit(A, d.id)).config; await callback(s, { status: 1, users: [A.id] })
    const r = await upload(A, d.name, zip('dehors'), 'replace'); assert.equal(code(r), 'EDITING'); assert.match(r.body.data.message, /ofA Test/)
    await callback(s, { status: 4 }); assert.equal((await upload(A, d.name, zip('dehors'), 'replace')).status, 201)
    assert.ok(Buffer.from(await (await fetch((await edit(A, d.id)).config.document.url)).arrayBuffer()).equals(zip('dehors')))
  })

  test('anciens formats : lecture seule, copie convertie à côté, original intact', async () => {
    const ole = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), randomBytes(600)])
    const d = (await upload(A, `vieux ${run}.doc`, ole)).body; const e = await edit(A, d.id)
    assert.equal(e.editing, false); assert.equal(e.readOnlyReason, 'format'); assert.equal(e.config.document.fileType, 'doc')
    const c = await A.post(u(`/items/${d.id}/convert`)); assert.equal(c.status, 201, JSON.stringify(c.body)); assert.equal(c.body.name, `vieux ${run}.docx`); assert.deepEqual([conversions[0].filetype, conversions[0].outputtype], ['doc', 'docx'])
    assert.equal((await edit(A, c.body.id)).editing, true); assert.ok((await content(A, d.id)).equals(ole)); assert.equal((await A.post(u(`/items/${d.id}/convert`))).body.name, `vieux ${run} (2).docx`)
    const bad = (await upload(A, `casse ${run}.doc`, Buffer.concat([ole, Buffer.from('illisible')]))).body; const r = await A.post(u(`/items/${bad.id}/convert`)); assert.equal(r.status, 422); assert.match(r.body.data.message, /endommagé/)
    assert.equal(code(await A.post(u(`/items/${c.body.id}/convert`))), 'NOT_CONVERTIBLE'); assert.equal((await B.post(u(`/items/${d.id}/convert`))).status, 404)
    await A.put(u(`/items/${d.id}/shares`), { shares: [{ type: 'user', id: B.id, role: 'viewer' }] }); const cb = (await B.post(u(`/items/${d.id}/convert`))).body; assert.equal(cb.owner.id, B.id); assert.equal(cb.parentId, null)
  })

  test('espace plein : ouverture en lecture, mais un travail en cours est toujours enregistré', async () => {
    const own = c => (path = '') => `/api/orgs/${c}/drive${path}`; const ux = own(orgX)
    const d = (await X.post(ux('/documents'), { name: 'plein', ext: 'docx' })).body; const s = (await X.post(ux(`/items/${d.id}/editor`), {})).body; assert.equal(s.editing, true)
    const { used, limit } = (await X.get(ux('/usage'))).body; const MB50 = 50 * 1024 * 1024
    for (let left = limit - used, i = 0; left > 0; left -= MB50, i++) assert.equal((await X.post(ux('/uploads'), { name: `r${i}`, size: Math.min(MB50, left) })).status, 201)
    const full = (await X.post(ux(`/items/${d.id}/editor`), {})).body; assert.equal(full.editing, false); assert.equal(full.readOnlyReason, 'quota')
    assert.equal(code(await X.post(ux('/documents'), { name: 'encore', ext: 'docx' })), 'ORG_QUOTA')
    assert.equal((await saved(s.config, 2, [X.id], zip('travail', 40_000))).status, 200); assert.equal((await X.get(ux(`/items/${d.id}`))).body.versions.length, 2); await wait(0)
  })
})
