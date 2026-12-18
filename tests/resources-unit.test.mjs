// Tests unitaires : CSV et nom généré des ressources (code partagé client/serveur).
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv, toCsv } from '../shared/utils/csv.ts'
import { autoName, categoryToCsv, CSV_CATEGORY } from '../shared/utils/resources.ts'

describe('CSV', () => {
  test('lignes simples, CRLF, ligne vide ignorée', () => {
    assert.deepEqual(parseCsv('a,b\r\n1,2\r\n\r\n3,4\n'), [['a', 'b'], ['1', '2'], ['3', '4']])
  })
  test('champs entre guillemets : virgule, guillemet doublé, retour à la ligne', () => {
    assert.deepEqual(parseCsv('x,"a,b","il dit ""oui""","l1\nl2"\n'), [['x', 'a,b', 'il dit "oui"', 'l1\nl2']])
  })
  test('BOM en tête toléré ; champs vides conservés', () => {
    assert.deepEqual(parseCsv('﻿a,,c\n'), [['a', '', 'c']])
  })
  test('guillemet non fermé : erreur explicite', () => {
    assert.throws(() => parseCsv('a,"b\n'), /Guillemet non fermé/)
  })
  test('sérialisation : guillemets si besoin, aller-retour fidèle', () => {
    const rows = [['a,b', 'il dit "oui"', 'l1\nl2', ' espace'], ['1', '', 'x', 'y']]
    assert.deepEqual(parseCsv(toCsv(rows)), rows)
  })
  test('une formule de tableur en tête de champ est neutralisée ; un nombre négatif reste intact', () => {
    assert.equal(toCsv([['=1+1', '+cmd', '@x', '-5', '-2,5']]), "'=1+1,'+cmd,'@x,-5,\"-2,5\"\r\n")
  })
})

describe('nom généré', () => {
  const room = { name: 'Aspen', category: 'conference_room', building: 'Siège', floorName: '2', capacity: 10, features: [] }
  test('salle : bâtiment-étage nom (capacité)', () => {
    assert.equal(autoName(room), 'Siège-2 Aspen (10)')
  })
  test('salle avec zone d\'étage et équipements audio/vidéo seulement', () => {
    const n = autoName({ ...room, floorSection: 'Nord', features: [{ name: 'Zoom', kind: 'videoconference' }, { name: 'Téléphone', kind: 'telephony' }, { name: 'Tableau blanc', kind: 'other' }] })
    assert.equal(n, 'Siège-2 Nord Aspen (10) [Zoom, Téléphone]')
  })
  test('autre ressource : type entre parenthèses en préfixe', () => {
    assert.equal(autoName({ name: 'Vélo 1', category: 'other', resourceType: 'Vélo', building: 'Siège', floorName: 'RDC', capacity: 1, features: [] }), '(Vélo)-Siège-RDC-Vélo 1 (1)')
  })
  test('autre ressource sans type : pas de préfixe', () => {
    assert.equal(autoName({ name: 'Voiture', category: 'other', building: 'S', floorName: '0', capacity: 4, features: [] }), 'S-0-Voiture (4)')
  })
  test('catégories CSV', () => {
    assert.equal(categoryToCsv('conference_room'), 'CONFERENCE_ROOM')
    assert.deepEqual(CSV_CATEGORY, { CONFERENCE_ROOM: 'conference_room', OTHER: 'other' })
  })
})
