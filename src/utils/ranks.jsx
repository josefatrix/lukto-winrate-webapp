export function getWinRateClass(rate) {
  if (rate >= 60) return 'high'
  if (rate >= 40) return 'medium'
  return 'low'
}

export function getRatingClass(rating) {
  if (rating >= 8) return 'high'
  if (rating >= 6) return 'medium'
  return 'low'
}

export function formatDate(dateStr) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}
