import { test } from 'node:test'
import assert from 'node:assert/strict'
import { foldText, matchScore, meetingCodeIn } from '../shared/utils/search.ts'

test('texte comparable : accents, casse et espaces', () => {
  assert.equal(foldText('  Réunion   ÉQUIPE '), 'reunion equipe')
})
test('score : début > mot > sous-chaîne > mots-clés > lettres dans l\'ordre > rien', () => {
  const s = (q, l, k) => matchScore(q, l, k)
  assert.ok(s('reu', 'Réunions') > s('equ', 'Point équipe'))
  assert.ok(s('equ', 'Point équipe') > s('quip', 'Point équipe'))
  assert.ok(s('quip', 'Point équipe') > s('agenda', 'Réunions', 'agenda calendrier'))
  assert.ok(s('agenda', 'Réunions', 'agenda calendrier') > s('rns', 'Réunions'))
  assert.equal(s('rns', 'Réunions'), 10)
  assert.equal(s('xyz', 'Réunions'), 0)
  assert.equal(s('', 'Réunions'), 1, 'sans saisie, tout correspond')
})
test('code de réunion reconnu sous ses trois formes', () => {
  assert.equal(meetingCodeIn('abc-defg-hij'), 'abc-defg-hij')
  assert.equal(meetingCodeIn(' ABCDEFGHIJ '), 'abc-defg-hij')
  assert.equal(meetingCodeIn('https://x.cm/appel/0b1e6a3c-1234-4abc-9def-001122334455/abc-defg-hij'), 'abc-defg-hij')
  assert.equal(meetingCodeIn('abc-def'), null)
  assert.equal(meetingCodeIn('bonjour'), null)
})
