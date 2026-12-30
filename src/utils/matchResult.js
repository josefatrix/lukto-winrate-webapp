/**
 * What a match ended in, seen from the outside or from one player's side.
 * Pure functions: the matches list and the result sheet share them so they
 * can never disagree about who won.
 */

export const MAX_GOALS = 30

/** A stored or typed score as a number, or null when there isn't one. */
export const parseScore = value => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 'white' | 'black' | 'tie' — or '' while either score is missing. */
export const winnerFromScore = (scoreWhite, scoreBlack) => {
  const white = parseScore(scoreWhite)
  const black = parseScore(scoreBlack)
  if (white === null || black === null) return ''
  if (white === black) return 'tie'
  return white > black ? 'white' : 'black'
}

export const isValidScore = value => {
  const parsed = parseScore(value)
  return parsed !== null && Number.isInteger(parsed) && parsed >= 0 && parsed <= MAX_GOALS
}

/** Which side a player was on, or null if they didn't play. */
export const teamOf = (match, playerId) => {
  if (!playerId) return null
  if (match?.teamWhite?.includes(playerId)) return 'white'
  if (match?.teamBlack?.includes(playerId)) return 'black'
  return null
}

/** 'win' | 'tie' | 'loss' for someone who played a decided match, else null. */
export const resultFor = (match, playerId) => {
  const team = teamOf(match, playerId)
  if (!team || !match.winner) return null
  if (match.winner === 'tie') return 'tie'
  return match.winner === team ? 'win' : 'loss'
}

/**
 * The score as a pair: your goals first when you played, Blanco first when you
 * didn't. Null when the match only recorded a winner.
 */
export const scorePair = (match, playerId) => {
  const white = parseScore(match?.scoreWhite)
  const black = parseScore(match?.scoreBlack)
  if (white === null || black === null) return null
  return teamOf(match, playerId) === 'black' ? [black, white] : [white, black]
}

/** Wins, ties and losses of a player across some matches; null if none count. */
export const recordFor = (matches, playerId) => {
  const results = (matches || []).map(m => resultFor(m, playerId)).filter(Boolean)
  if (results.length === 0) return null
  const count = kind => results.filter(r => r === kind).length
  return { wins: count('win'), ties: count('tie'), losses: count('loss') }
}

/** Newest-first matches split into years, keeping their order. */
export const groupByYear = matches => {
  const groups = []
  ;(matches || []).forEach(match => {
    const year = (match.date || '').slice(0, 4) || 'Sin fecha'
    const last = groups[groups.length - 1]
    if (last?.year === year) last.matches.push(match)
    else groups.push({ year, matches: [match] })
  })
  return groups
}
