/**
 * The roster as it gets pasted in the WhatsApp group, and the clipboard code
 * that puts it there.
 */

const WEEKDAY_FMT = { weekday: 'long', day: 'numeric', month: 'short' }

/* "HOY" / "MAÑANA" / "JUEVES, 13 AGO" — how you'd say it in the group chat */
const relativeDayLabel = (dateStr, now) => {
  if (!dateStr) return ''
  const target = new Date(`${dateStr}T12:00:00`)
  if (Number.isNaN(target.getTime())) return ''
  const today = new Date(now)
  today.setHours(12, 0, 0, 0)
  const days = Math.round((target - today) / 86400000)
  if (days === 0) return 'HOY'
  if (days === 1) return 'MAÑANA'
  return target.toLocaleDateString('es-ES', WEEKDAY_FMT).toUpperCase()
}

/* "20:00" → "8pm", "20:30" → "8:30pm" */
const shortTime = time => {
  if (!time) return ''
  const [h, m] = String(time).split(':').map(Number)
  if (Number.isNaN(h)) return ''
  const suffix = h >= 12 ? 'pm' : 'am'
  const hour12 = h % 12 || 12
  return m ? `${hour12}:${pad2(m)}${suffix}` : `${hour12}${suffix}`
}

const pad2 = n => String(n).padStart(2, '0')

/* WhatsApp-ready roster:
 *
 *   Lista lukto HOY 8pm confamiliar norte:
 *
 *   ⚪ Blanco
 *
 *   * Gabo
 *   ...
 */
export const buildTeamListMessage = (
  { date, time, venue, teamWhite, teamBlack, getPlayerName },
  now = new Date()
) => {
  const head = ['Lista lukto']
  const day = relativeDayLabel(date, now)
  if (day) head.push(day)
  const hour = shortTime(time)
  if (hour) head.push(hour)
  const place = (venue || '').trim()
  // "lukto" is already in the prefix — don't say it twice
  if (place && place.toLowerCase() !== 'lukto') head.push(place)

  const roster = ids => (ids || []).map(id => `* ${getPlayerName(id)}`).join('\n')

  return [
    `${head.join(' ')}:`,
    '',
    '⚪ Blanco',
    '',
    roster(teamWhite),
    '',
    '⬛️ Negro',
    '',
    roster(teamBlack),
  ].join('\n')
}

/** Copy text; resolves to whether it worked. Call it straight from the tap. */
export const copyText = async text => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    /* Async clipboard unavailable (older iOS Safari, unfocused document) */
  }
  // Legacy fallback — still the only path that works on some mobile browsers
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.appendChild(textarea)
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}
