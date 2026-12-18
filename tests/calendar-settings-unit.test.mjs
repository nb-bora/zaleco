import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyBuffer, effectiveAutoAdd, effectiveShare } from '../shared/utils/calendar-settings.ts'

const t0 = new Date('2027-03-01T09:00:00Z')
test('marge : décaler le début ou raccourcir la fin, jamais sous 30 minutes', () => {
  assert.deepEqual(applyBuffer(t0, 60, 'none'), { start: t0, durationMin: 60 })
  const a = applyBuffer(t0, 60, 'start_later')
  assert.equal(a.start.toISOString(), '2027-03-01T09:05:00.000Z'); assert.equal(a.durationMin, 55)
  const b = applyBuffer(t0, 30, 'end_earlier')
  assert.equal(b.start.getTime(), t0.getTime()); assert.equal(b.durationMin, 25)
  assert.deepEqual(applyBuffer(t0, 25, 'end_earlier'), { start: t0, durationMin: 25 }, 'réunion courte : inchangée')
  assert.deepEqual(applyBuffer(t0, 15, 'start_later'), { start: t0, durationMin: 15 })
})
test('préférences effectives : la personne surcharge le défaut, sauf si l\'organisation impose', () => {
  assert.equal(effectiveShare(null, 'free_busy'), 'free_busy')
  assert.equal(effectiveShare('none', 'all'), 'none')
  assert.equal(effectiveAutoAdd(null, 'all', false), 'all')
  assert.equal(effectiveAutoAdd('all', 'all', true), 'after_response')
  assert.equal(effectiveAutoAdd('after_response', 'all', false), 'after_response')
})
