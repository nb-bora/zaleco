// Tests unitaires de l'agenda d'une série (RFC 5545) : règle, occurrences annulées, occurrences déplacées. Aucune base requise.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSeriesIcs, icsLocal } from '../server/utils/ics.ts'

const base = {
  uid: '11111111-2222-3333-4444-555555555555', timeZone: 'Africa/Douala', rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4',
  start: new Date('2027-03-08T08:00:00Z'), durationMin: 30, title: 'Point hebdo', url: 'https://z.example/serie/o/s',
  organizer: { name: 'Awa', email: 'awa@example.com' }, attendees: [{ name: 'Brice', email: 'brice@example.com' }],
  now: new Date('2026-12-09T10:00:00Z'), cancelled: [], overrides: [],
}

test('heure locale avec fuseau', () => {
  assert.equal(icsLocal(new Date('2027-03-08T08:00:00Z'), 'Africa/Douala'), '20270308T090000')
  assert.equal(icsLocal(new Date('2027-07-10T15:30:00Z'), 'Europe/Paris'), '20270710T173000')
})

test('événement maître : règle, fuseau, un seul UID, pas de rappel en double', () => {
  const ics = buildSeriesIcs(base)
  assert.match(ics, /METHOD:REQUEST/)
  assert.match(ics, /UID:11111111-2222-3333-4444-555555555555@zaleko/)
  assert.match(ics, /DTSTART;TZID=Africa\/Douala:20270308T090000/)
  assert.match(ics, /DTEND;TZID=Africa\/Douala:20270308T093000/)
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4/)
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 1)
  assert.equal((ics.match(/BEGIN:VALARM/g) ?? []).length, 1)
})

test('occurrence annulée : EXDATE à sa date prévue, la règle reste', () => {
  const ics = buildSeriesIcs({ ...base, cancelled: [new Date('2027-03-10T08:00:00Z')] })
  assert.match(ics, /EXDATE;TZID=Africa\/Douala:20270310T090000/)
  assert.match(ics, /RRULE:FREQ=WEEKLY/)
})

test('occurrence déplacée : événement de substitution avec RECURRENCE-ID', () => {
  const ics = buildSeriesIcs({
    ...base,
    overrides: [{ originalStart: new Date('2027-03-10T08:00:00Z'), start: new Date('2027-03-10T14:00:00Z'), durationMin: 45, title: 'Point déplacé' }],
  })
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 2)
  assert.match(ics, /RECURRENCE-ID;TZID=Africa\/Douala:20270310T090000/)
  assert.match(ics, /DTSTART;TZID=Africa\/Douala:20270310T150000/)
  assert.match(ics, /DTEND;TZID=Africa\/Douala:20270310T154500/)
  assert.match(ics, /SUMMARY:Point déplacé/)
})

test('annulation de toute la série : METHOD CANCEL, STATUS CANCELLED, sans règle', () => {
  const ics = buildSeriesIcs({ ...base, method: 'CANCEL' })
  assert.match(ics, /METHOD:CANCEL/)
  assert.match(ics, /STATUS:CANCELLED/)
  assert.doesNotMatch(ics, /RRULE:/)
})

test('fins de ligne CRLF et lignes repliées à 75 octets', () => {
  const ics = buildSeriesIcs({ ...base, title: 'Réunion très longue '.repeat(8) })
  assert.ok(ics.includes('\r\n'))
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `ligne trop longue : ${line.length}`)
})
