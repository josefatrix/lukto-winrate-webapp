import test from 'node:test'
import assert from 'node:assert/strict'

import {
  winnerFromScore, isValidScore, resultFor, scorePair, recordFor, groupByYear,
} from '../src/utils/matchResult.js'
import {
  suggestNextSchedule, latestRoster, fillVacancies, isSameSplit,
} from '../src/utils/matchPrefill.js'
import { buildTeamListMessage } from '../src/utils/teamList.js'

const match = (over = {}) => ({
  date: '2026-11-10', teamWhite: ['a', 'b'], teamBlack: ['c', 'd'],
  scoreWhite: 10, scoreBlack: 5, winner: 'white', ...over,
})

test('el ganador sale del marcador', () => {
  assert.equal(winnerFromScore(8, 5), 'white')
  assert.equal(winnerFromScore('5', '8'), 'black')
  assert.equal(winnerFromScore(0, 0), 'tie')
  assert.equal(winnerFromScore('', 3), '')
  assert.equal(winnerFromScore(null, null), '')
})

test('solo valen goles enteros entre 0 y 30', () => {
  assert.ok(isValidScore(0) && isValidScore('30'))
  for (const bad of ['', null, -1, 31, 2.5, 'x']) assert.equal(isValidScore(bad), false)
})

test('el resultado y el marcador se leen desde el lado del jugador', () => {
  assert.equal(resultFor(match(), 'a'), 'win')
  assert.equal(resultFor(match(), 'c'), 'loss')
  assert.equal(resultFor(match(), 'z'), null)
  assert.equal(resultFor(match({ winner: 'tie' }), 'c'), 'tie')
  assert.deepEqual(scorePair(match(), 'a'), [10, 5])
  assert.deepEqual(scorePair(match(), 'c'), [5, 10])
  assert.deepEqual(scorePair(match(), 'z'), [10, 5])
  assert.equal(scorePair(match({ scoreWhite: null }), 'a'), null)
})

test('el récord cuenta solo los partidos que jugó', () => {
  const list = [match(), match({ winner: 'black' }), match({ winner: 'tie' }), match({ winner: '' })]
  assert.deepEqual(recordFor(list, 'a'), { wins: 1, ties: 1, losses: 1 })
  assert.equal(recordFor(list, 'z'), null)
})

test('el historial se agrupa por año sin cambiar el orden', () => {
  const groups = groupByYear([match({ id: 1 }), match({ id: 2, date: '2026-01-02' }), match({ id: 3, date: '2025-12-30' })])
  assert.deepEqual(groups.map(g => [g.year, g.matches.map(m => m.id)]), [['2026', [1, 2]], ['2025', [3]]])
})

test('la fecha sugerida es el próximo día de siempre que esté libre', () => {
  const tuesdays = ['2026-12-15', '2026-12-22'].map(date => match({ date, time: '20:00' }))
  const now = new Date('2026-12-29T17:00:00') // martes
  assert.deepEqual(suggestNextSchedule(tuesdays, now), { date: '2026-12-29', time: '20:00' })
  const withToday = [...tuesdays, match({ date: '2026-12-29', time: '20:00' })]
  assert.deepEqual(suggestNextSchedule(withToday, now), { date: '2027-01-05', time: '20:00' })
  assert.equal(suggestNextSchedule([], now), null)
})

test('la última convocatoria es la del partido más reciente con jugadores', () => {
  const list = [match({ id: 1, date: '2026-01-01' }), match({ id: 2 }), { id: 3, date: '2027-01-01' }]
  assert.equal(latestRoster(list).id, 2)
  assert.equal(latestRoster([]), null)
})

test('un cambio de jugador ocupa el puesto libre y no mueve a nadie más', () => {
  assert.deepEqual(
    fillVacancies({ pool: ['a', 'c', 'd', 'x'], white: ['a', 'b'], black: ['c', 'd'], teamSize: 2 }),
    { white: ['a', 'x'], black: ['c', 'd'] }
  )
  assert.deepEqual(
    fillVacancies({ pool: ['a', 'b', 'c', 'x'], white: ['a', 'b'], black: ['c'], teamSize: 2 }),
    { white: ['a', 'b'], black: ['c', 'x'] }
  )
})

test('dos repartos con las mismas personas son el mismo aunque cambie el color', () => {
  const one = { white: ['a', 'b'], black: ['c', 'd'] }
  assert.ok(isSameSplit(one, { white: ['d', 'c'], black: ['b', 'a'] }))
  assert.equal(isSameSplit(one, { white: ['a', 'c'], black: ['b', 'd'] }), false)
})

test('la lista para WhatsApp conserva su formato', () => {
  const text = buildTeamListMessage({
    date: '2026-12-29', time: '20:30', venue: 'Confamiliar',
    teamWhite: ['a'], teamBlack: ['c'], getPlayerName: id => id.toUpperCase(),
  }, new Date('2026-12-29T09:00:00'))
  assert.equal(text, 'Lista lukto HOY 8:30pm Confamiliar:\n\n⚪ Blanco\n\n* A\n\n⬛️ Negro\n\n* C')
})
