/**
 * What a new match should start with, inferred from the ones already played.
 * The group plays the same day, at the same time and mostly with the same
 * people, so the form can open almost finished.
 */

const pad = n => String(n).padStart(2, '0')
const toIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const mostCommon = values => {
  const counts = new Map()
  values.forEach(v => counts.set(v, (counts.get(v) || 0) + 1))
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** Next free matchday on the usual weekday. Days that already have a match are skipped. */
export const suggestNextSchedule = (matches, now = new Date()) => {
  const dated = (matches || []).filter(
    m => m.date && !Number.isNaN(new Date(`${m.date}T12:00:00`).getTime())
  )
  if (!dated.length) return null

  const recent = [...dated].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 12)
  const weekday = mostCommon(recent.map(m => new Date(`${m.date}T12:00:00`).getDay()))
  const time = mostCommon(recent.map(m => m.time).filter(Boolean)) || ''

  const taken = new Set(dated.map(m => m.date))
  const next = new Date(now)
  next.setHours(12, 0, 0, 0)
  next.setDate(next.getDate() + ((weekday - next.getDay() + 7) % 7))
  while (taken.has(toIso(next))) next.setDate(next.getDate() + 7)

  return { date: toIso(next), time }
}

/** The most recent match that has a roster, or null. */
export const latestRoster = matches =>
  (matches || [])
    .filter(m => (m.teamWhite?.length || 0) + (m.teamBlack?.length || 0) > 0)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0] || null

/**
 * Put players without a team into the open spots, leaving everyone else where
 * they are. This is what makes "swap one person for another" a two-tap job.
 */
export const fillVacancies = ({ pool, white, black, teamSize }) => {
  const inPool = id => pool.includes(id)
  const nextWhite = white.filter(inPool)
  const nextBlack = black.filter(inPool)
  pool
    .filter(id => !nextWhite.includes(id) && !nextBlack.includes(id))
    .forEach(id => {
      const target = nextWhite.length <= nextBlack.length ? nextWhite : nextBlack
      const other = target === nextWhite ? nextBlack : nextWhite
      if (target.length < teamSize) target.push(id)
      else if (other.length < teamSize) other.push(id)
    })
  return { white: nextWhite, black: nextBlack }
}

/** Same two groups of people, whichever colour each one wears. */
export const isSameSplit = (a, b) => {
  const same = (x, y) => x.length === y.length && x.every(id => y.includes(id))
  return (
    (same(a.white, b.white) && same(a.black, b.black)) ||
    (same(a.white, b.black) && same(a.black, b.white))
  )
}
