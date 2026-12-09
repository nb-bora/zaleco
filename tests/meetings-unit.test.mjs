// Tests unitaires du module Réunions : fichier agenda (RFC 5545). Aucune base ni serveur requis.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIcs, icsDate, icsEscape, icsFold } from '../server/utils/ics.ts'

test('date iCalendar en UTC', () => {
  assert.equal(icsDate(new Date('2026-12-09T15:30:05Z')), '20261209T153005Z')
})

const BS = String.fromCharCode(92) // antislash, construit pour éviter toute ambiguïté d'échappement
test('échappement : virgule, point-virgule, antislash, retour à la ligne', () => {
  assert.equal(icsEscape(`a,b;c${BS}d
e`), `a${BS},b${BS};c${BS}${BS}d${BS}ne`)
})

test('repli à 75 octets sans couper un caractère multi-octets', () => {
  const line = 'DESCRIPTION:' + 'é'.repeat(80)
  const folded = icsFold(line)
  for (const l of folded.split('\r\n ')) assert.ok(Buffer.byteLength(l) <= 75, `ligne trop longue : ${Buffer.byteLength(l)} octets`)
  assert.equal(folded.replace(/\r\n /g, ''), line) // le dépliage restitue la ligne d'origine
  assert.ok(!folded.includes('\uFFFD'))
})

const base = {
  uid: '11111111-2222-3333-4444-555555555555',
  start: new Date('2026-12-10T09:00:00Z'),
  end: new Date('2026-12-10T10:00:00Z'),
  title: 'Point hebdo, équipe',
  description: 'Ordre du jour : budget; recrutement',
  url: 'http://localhost:3000/appel/o/abc-defg-hij',
  organizer: { name: 'Awa Test', email: 'awa@test.zaleko.local' },
  attendees: [{ name: 'Bello "B" Test', email: 'bello@test.zaleko.local' }],
  now: new Date('2026-12-09T08:00:00Z'),
  sequence: 3,
}

test('invitation : champs obligatoires, CRLF, méthode REQUEST, rappel 10 min', () => {
  const ics = buildIcs(base)
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'))
  for (const f of ['METHOD:REQUEST', 'DTSTART:20261210T090000Z', 'DTEND:20261210T100000Z', 'DTSTAMP:20261209T080000Z', 'SEQUENCE:3', 'STATUS:CONFIRMED', 'TRIGGER:-PT10M', 'UID:11111111-2222-3333-4444-555555555555@zaleko'])
    assert.ok(ics.includes(f), `manque ${f}`)
  assert.ok(ics.includes('SUMMARY:Point hebdo' + BS + ', équipe'))
  assert.ok(/ORGANIZER;CN=Awa Test:mailto:awa@test\.zaleko\.local/.test(ics))
  assert.ok(!ics.replace(/\r\n /g, '').includes('CN=Bello "B"'), 'guillemets retirés du CN')
  assert.ok(!/[^\r]\n/.test(ics), 'aucun saut de ligne nu')
  for (const l of ics.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75)
})

test('annulation : METHOD:CANCEL, STATUS:CANCELLED, pas de rappel', () => {
  const ics = buildIcs({ ...base, method: 'CANCEL' })
  assert.ok(ics.includes('METHOD:CANCEL') && ics.includes('STATUS:CANCELLED') && !ics.includes('VALARM'))
})

test('un titre malveillant ne peut pas injecter de propriété', () => {
  const ics = buildIcs({ ...base, title: 'x\r\nATTENDEE:mailto:evil@x.fr' })
  assert.ok(!/^ATTENDEE:mailto:evil/m.test(ics))
})

// ---------------------------------------------------------------- salles de groupe et formats (app/utils/breakouts.ts)
import { autoAssign, shuffle, countdown, formatBytes, formatRecDuration } from '../app/utils/breakouts.ts'

test('répartition automatique : parts égales (écart ≤ 1), personne oublié ni dupliqué', () => {
  for (const [n, rooms] of [[0, 3], [1, 3], [7, 3], [10, 4], [12, 4], [5, 1]]) {
    const ids = Array.from({ length: n }, (_, i) => `u${i}`)
    const out = autoAssign(ids, rooms)
    assert.equal(out.length, rooms)
    assert.deepEqual(out.flat().sort(), [...ids].sort())
    const sizes = out.map(r => r.length)
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `déséquilibre pour ${n}/${rooms}: ${sizes}`)
  }
})

test('mélange : même contenu, générateur injectable, entrée non modifiée', () => {
  const src = [1, 2, 3, 4, 5, 6]
  const out = shuffle(src, () => 0)
  assert.deepEqual([...out].sort(), src)
  assert.deepEqual(src, [1, 2, 3, 4, 5, 6])
  assert.notDeepEqual(out, src)
})

test('compte à rebours, tailles et durées lisibles', () => {
  assert.equal(countdown(65_000), '1:05')
  assert.equal(countdown(-5), '0:00')
  assert.equal(countdown(59_100), '1:00')
  assert.equal(formatBytes(512), '512 o')
  assert.equal(formatBytes(1536 * 1024), '1,5 Mo')
  assert.equal(formatRecDuration(35_000), '35 s')
  assert.equal(formatRecDuration(42 * 60_000), '42 min')
  assert.equal(formatRecDuration(65 * 60_000), '1 h 05')
  assert.equal(formatRecDuration(null), '—')
})
