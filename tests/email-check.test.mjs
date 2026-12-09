// Tests unitaires du contrôle d'adresses (sans serveur) : format, domaines jetables, MX / A / MX nul, pannes DNS.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { checkEmail, isDisposableDomain, parseEmail } from '../server/utils/email-check.ts'

const notFound = Object.assign(new Error('x'), { code: 'ENOTFOUND' })
const noData = Object.assign(new Error('x'), { code: 'ENODATA' })
const servfail = Object.assign(new Error('x'), { code: 'ESERVFAIL' })
const resolver = ({ mx, a }) => ({
  mx: async () => { if (mx instanceof Error) throw mx; return mx ?? [] },
  a: async () => { if (a instanceof Error) throw a; return a ?? [] },
})

describe('format', () => {
  test('adresses valides normalisées', () => {
    assert.equal(parseEmail('  Awa.Ngono+zaleko@Example.CM ').address, 'awa.ngono+zaleko@example.cm')
    assert.equal(parseEmail("o'brien@exemple.fr").domain, 'exemple.fr')
    assert.equal(parseEmail('a@b.co.uk').domain, 'b.co.uk')
  })
  test('adresses invalides refusées', () => {
    for (const bad of ['', 'a', 'a@b', 'a@@b.com', 'a b@c.com', '@c.com', 'a@', 'a@-x.com', 'a@x-.com', 'a@x..com', '.a@c.com', 'a.@c.com', 'a..b@c.com',
      'a@c.c', 'a@c.123', 'a@[127.0.0.1]', '"a b"@c.com', `${'x'.repeat(65)}@c.com`, `a@${'x'.repeat(250)}.com`, 'a@c_d.com'])
      assert.equal(parseEmail(bad), null, JSON.stringify(bad))
  })
})

describe('domaines jetables', () => {
  test('détection du domaine et de ses sous-domaines', () => {
    assert.ok(isDisposableDomain('mailinator.com'))
    assert.ok(isDisposableDomain('x.y.Mailinator.com'))
    assert.ok(isDisposableDomain('yopmail.fr'))
    assert.ok(!isDisposableDomain('gmail.com'))
    assert.ok(!isDisposableDomain('notmailinator.com'), 'pas de correspondance par suffixe de texte')
    assert.ok(!isDisposableDomain('com'))
  })
  test('liste complémentaire configurable', () => {
    assert.ok(!isDisposableDomain('perso.example'))
    assert.ok(isDisposableDomain('mail.perso.example', [' PERSO.example ', '']))
  })
  test('refusé avant toute requête DNS', async () => {
    let called = false
    const r = await checkEmail('x@mailinator.com', { resolver: { mx: async () => { called = true; return [] }, a: async () => [] } })
    assert.deepEqual([r.ok, r.code], [false, 'DISPOSABLE_DOMAIN'])
    assert.equal(called, false)
  })
})

describe('DNS (résolveur simulé)', () => {
  test('MX présent => ok', async () => {
    const r = await checkEmail('a@mx-ok.testdns', { resolver: resolver({ mx: [{ exchange: 'mail.mx-ok.testdns', priority: 10 }] }) })
    assert.deepEqual([r.ok, r.dns], [true, 'checked'])
  })
  test('sans MX mais avec A/AAAA => ok (repli RFC 5321)', async () => {
    const r = await checkEmail('a@a-seul.testdns', { resolver: resolver({ mx: noData, a: ['192.0.2.1'] }) })
    assert.equal(r.ok, true)
  })
  test('domaine inexistant => NO_MAIL_SERVER', async () => {
    const r = await checkEmail('a@inconnu.testdns', { resolver: resolver({ mx: notFound, a: notFound }) })
    assert.deepEqual([r.ok, r.code], [false, 'NO_MAIL_SERVER'])
  })
  test('MX nul (RFC 7505) => NO_MAIL_SERVER même si le domaine a une adresse A', async () => {
    const r = await checkEmail('a@mx-nul.testdns', { resolver: resolver({ mx: [{ exchange: '', priority: 0 }], a: ['192.0.2.1'] }) })
    assert.deepEqual([r.ok, r.code], [false, 'NO_MAIL_SERVER'])
  })
  test('panne DNS temporaire => l\'invitation reste possible (dns: unavailable), le lien fera foi', async () => {
    const r = await checkEmail('a@panne.testdns', { resolver: resolver({ mx: servfail, a: servfail }) })
    assert.deepEqual([r.ok, r.dns], [true, 'unavailable'])
  })
  test('délai dépassé => unavailable, et une panne n\'est pas mise en cache', async () => {
    let calls = 0
    const slow = { mx: () => { calls++; return new Promise(() => {}) }, a: async () => [] }
    const t = Date.now()
    const r = await checkEmail('a@lent.testdns', { resolver: slow })
    assert.equal(r.dns, 'unavailable')
    assert.ok(Date.now() - t < 5000)
    await checkEmail('a@lent.testdns', { resolver: slow })
    assert.equal(calls, 2)
  })
  test('résultat positif mis en cache', async () => {
    let calls = 0
    const rs = { mx: async () => { calls++; return [{ exchange: 'm.cache.testdns', priority: 1 }] }, a: async () => [] }
    await checkEmail('a@cache.testdns', { resolver: rs })
    await checkEmail('b@cache.testdns', { resolver: rs })
    assert.equal(calls, 1)
  })
  test('domaines réservés et DNS désactivé : aucune requête', async () => {
    const boom = { mx: async () => { throw new Error('ne doit pas être appelé') }, a: async () => { throw new Error('non') } }
    assert.equal((await checkEmail('a@test.zaleko.local', { resolver: boom, skipDns: true })).dns, 'skipped')
    assert.equal((await checkEmail('a@exemple.cm', { resolver: boom, dns: false })).dns, 'skipped')
  })
  test('format invalide => INVALID_FORMAT', async () => {
    assert.equal((await checkEmail('nope')).code, 'INVALID_FORMAT')
  })
})

describe('DNS réel (réseau requis)', () => {
  test('gmail.com a un serveur de messagerie ; un domaine inexistant non', async (t) => {
    const ok = await checkEmail('a@gmail.com')
    if (ok.dns === 'unavailable') return t.skip('DNS indisponible dans cet environnement')
    assert.equal(ok.ok, true)
    assert.equal((await checkEmail(`a@zaleko-inexistant-${Date.now()}.com`)).code, 'NO_MAIL_SERVER')
  })
})
