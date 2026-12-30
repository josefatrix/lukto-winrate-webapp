/**
 * Matches Tab — the next match, then every played match in one list.
 *
 * One row per match, newest first, split only by year. A row says when, how
 * much and whether you won; tapping it opens the full report. Admins set the
 * result from the next match without opening the editor.
 */

import { useApp } from '../../contexts'
import { useMemo, useState } from 'react'
import { AppIcon, AvatarImage, EmptyState, MatchShareCard } from '../common'
import { ResultSheet } from '../matchday/ResultSheet'
import { getMatchStartDate, isMatchPlayed } from '../../utils/matchConstants'
import { groupByYear, parseScore, recordFor, resultFor, scorePair, teamOf } from '../../utils/matchResult.js'
import { buildTeamListMessage, copyText } from '../../utils/teamList.js'

const POSITION_LABELS = {
  portero: 'Portero',
  cierre: 'Cierre / Def',
  lateral_izq: 'Lateral Izq',
  lateral_der: 'Lateral Der',
  medio: 'Mediocampista',
  pivote: 'Pivote',
  delantero: 'Delantero',
}

const RESULT_TEXT = { win: 'Ganaste', tie: 'Empataste', loss: 'Perdiste' }
const WINNER_TEXT = { white: 'Ganó Blanco', black: 'Ganó Negro', tie: 'Empate' }

const capitalize = text => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '')

const toDate = dateStr => new Date(`${dateStr}T12:00:00`)

// "Lunes 3 nov"
const longDate = dateStr => {
  const date = toDate(dateStr)
  const weekday = date.toLocaleDateString('es-ES', { weekday: 'long' })
  const month = date.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')
  return `${capitalize(weekday)} ${date.getDate()} ${month}`
}

// "10 nov" — day and month, never the weekday: "MAR" read as March
const shortDate = dateStr => {
  const date = toDate(dateStr)
  return `${date.getDate()} ${date.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '').slice(0, 3)}`
}

// "Hoy", "Mañana", "En 6 días" — or null once the date has passed
const countdownLabel = dateStr => {
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  const days = Math.round((toDate(dateStr) - today) / 86400000)
  if (days < 0) return null
  if (days === 0) return 'Hoy'
  if (days === 1) return 'Mañana'
  return `En ${days} días`
}

export const MatchesTab = ({
  onOpenRatingModal,
  onOpenEditMatch,
  onDeleteMatch,
  onToggleRatings,
  onSaveResult,
  onNewMatch,
  triggerMVPConfetti,
}) => {
  const {
    matches,
    ratings,
    user,
    userPlayer,
    isAdmin,
    getPlayerName,
    getPlayerPhoto,
    showToast,
  } = useApp()

  const [filter, setFilter] = useState('all')
  const [expandedId, setExpandedId] = useState(null)
  // Matches whose lineups are open inside the upcoming card
  const [openLineups, setOpenLineups] = useState(new Set())
  // Match whose result is being typed in
  const [resultTarget, setResultTarget] = useState(null)
  // Match currently open in the share-image sheet
  const [shareTarget, setShareTarget] = useState(null)

  const toggleIn = setter => id => setter(prev => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next
  })
  const toggleLineups = toggleIn(setOpenLineups)

  const hasRated = (match, raterId) =>
    Object.values(ratings || {}).some(playerRatings =>
      playerRatings.some(r => (r.ratedBy === raterId || r.odedBy === raterId) && r.matchId === match.id)
    )

  // Average received rating per player for one match, best first
  const getMatchPlayerRatings = match => {
    const rows = []
    ;[...match.teamWhite, ...match.teamBlack].forEach(playerId => {
      const matchRatings = (ratings[playerId] || []).filter(r => r.matchId === match.id)
      if (matchRatings.length === 0) return
      const avg = matchRatings.reduce((sum, r) => sum + (typeof r.score === 'number' ? r.score : parseFloat(r.score) || 0), 0) / matchRatings.length
      rows.push({
        playerId,
        name: getPlayerName(playerId),
        rawAvg: avg,
        avgRating: typeof avg === 'number' && !isNaN(avg) ? avg.toFixed(1) : '0.0',
        votes: matchRatings.length,
      })
    })
    return rows.sort((a, b) => (b.rawAvg || 0) - (a.rawAvg || 0))
  }

  const getPostMatchReport = (match, matchPlayerRatings) => {
    if (!matchPlayerRatings || matchPlayerRatings.length === 0) return null
    const ratingMap = Object.fromEntries(
      matchPlayerRatings.map(entry => [entry.playerId, parseFloat(entry.avgRating) || 0])
    )
    const sortedByRating = [...matchPlayerRatings]
      .sort((a, b) => (b.rawAvg || parseFloat(b.avgRating) || 0) - (a.rawAvg || parseFloat(a.avgRating) || 0))
    const mvp = sortedByRating[0] || null
    const hasWinner = !!match?.winner
    const scoreWhite = parseScore(match.scoreWhite)
    const scoreBlack = parseScore(match.scoreBlack)
    const hasFinalScore = scoreWhite !== null && scoreBlack !== null
    const winnerTeam = match?.winner === 'white' ? (match.teamWhite || []) : match?.winner === 'black' ? (match.teamBlack || []) : []
    const loserTeam = match?.winner === 'white' ? (match.teamBlack || []) : match?.winner === 'black' ? (match.teamWhite || []) : []
    const avgTeamRating = teamIds => {
      if (!teamIds.length) return null
      const rated = teamIds.map(pid => ratingMap[pid]).filter(v => Number.isFinite(v) && v > 0)
      if (!rated.length) return null
      return rated.reduce((s, v) => s + v, 0) / rated.length
    }
    const winnerAvg = avgTeamRating(winnerTeam)
    const loserAvg = avgTeamRating(loserTeam)
    const ratingGap = winnerAvg !== null && loserAvg !== null ? winnerAvg - loserAvg : null
    let bestPair = null
    if (hasWinner && winnerTeam.length >= 2) {
      for (let i = 0; i < winnerTeam.length; i++) {
        for (let j = i + 1; j < winnerTeam.length; j++) {
          const p1 = winnerTeam[i]; const p2 = winnerTeam[j]
          const pairScore = (ratingMap[p1] || 0) + (ratingMap[p2] || 0)
          if (!bestPair || pairScore > bestPair.score) bestPair = { p1, p2, score: pairScore }
        }
      }
    }
    const storyline = hasWinner ? (() => {
      if (match.winner === 'tie') return 'Partido parejo: terminó en empate.'
      if (ratingGap !== null && ratingGap >= 0.8) return 'La diferencia de rating del equipo ganador fue clara.'
      if (ratingGap !== null && ratingGap <= 0.25) return 'Partido cerrado: se definió por detalles.'
      return 'Resultado sólido con ventaja moderada del equipo ganador.'
    })() : null
    return { mvp, bestPair, scoreWhite, scoreBlack, hasFinalScore, hasWinner, storyline, winnerAvg, loserAvg, ratingGap, ranking: sortedByRating }
  }

  // ── Buckets ────────────────────────────────────────────────────────────────
  const validMatches = useMemo(
    () => (matches || []).filter(m => m.teamWhite && m.teamBlack),
    [matches]
  )

  const isMine = match => !!userPlayer && (match.teamWhite.includes(userPlayer) || match.teamBlack.includes(userPlayer))

  const upcoming = useMemo(
    () => validMatches
      .filter(m => !isMatchPlayed(m))
      .sort((a, b) => toDate(a.date) - toDate(b.date)),
    [validMatches]
  )

  const played = useMemo(
    () => validMatches
      .filter(m => isMatchPlayed(m))
      .sort((a, b) => toDate(b.date) - toDate(a.date) || (b.time || '').localeCompare(a.time || '')),
    [validMatches]
  )

  const toRate = user && userPlayer
    ? played.filter(m => isMine(m) && m.ratingsOpen !== false && !hasRated(m, userPlayer))
    : []
  const toRateIds = new Set(toRate.map(m => m.id))

  const showUpcoming = filter !== 'pending'
  const visibleUpcoming = filter === 'mine' ? upcoming.filter(isMine) : upcoming
  const historyMatches = filter === 'pending'
    ? toRate
    : filter === 'mine' ? played.filter(isMine) : played
  const yearGroups = groupByYear(historyMatches)

  const handleCopyList = async match => {
    const ok = await copyText(buildTeamListMessage({ ...match, getPlayerName }))
    showToast(ok ? 'success' : 'error', ok ? 'Lista copiada' : 'No se pudo copiar la lista')
  }

  // ── Pieces ─────────────────────────────────────────────────────────────────
  const renderAdminActions = (match, isClosed) => isAdmin && (
    <div className="mh-admin-actions">
      {isMatchPlayed(match) && (
        <button
          className={`mh-icon-btn ${isClosed ? 'red' : ''}`}
          onClick={() => onToggleRatings(match.id)}
          title={isClosed ? 'Abrir calificaciones' : 'Cerrar calificaciones'}
          aria-label={isClosed ? 'Abrir calificaciones' : 'Cerrar calificaciones'}
        >
          <AppIcon name={isClosed ? 'lock' : 'unlock'} size={13} />
        </button>
      )}
      <button className="mh-icon-btn" onClick={() => onOpenEditMatch(match)} aria-label="Editar partido" title="Editar partido">
        <AppIcon name="note" size={13} />
      </button>
      <button className="mh-icon-btn red" onClick={() => onDeleteMatch(match.id)} aria-label="Eliminar partido" title="Eliminar partido">
        <AppIcon name="trash" size={13} />
      </button>
    </div>
  )

  const renderLineups = match => (
    <div className="mh-lineups">
      {[
        { key: 'white', label: 'Blanco', ids: match.teamWhite },
        { key: 'black', label: 'Negro', ids: match.teamBlack },
      ].map(team => (
        <div key={team.key} className="mh-lineup">
          <div className="mh-lineup-team">
            <span className={`mh-team-dot ${team.key}`} />
            <span>{team.label}</span>
          </div>
          {team.ids.map(id => (
            <div key={id} className={`mh-lineup-player ${id === userPlayer ? 'is-me' : ''}`}>
              <span className="mh-lineup-name">{getPlayerName(id)}{id === userPlayer ? ' (tú)' : ''}</span>
              {match.positions?.[id] && POSITION_LABELS[match.positions[id]] && (
                <span className="mh-lineup-pos">{POSITION_LABELS[match.positions[id]]}</span>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )

  const renderScore = (match, size = 'sm') => {
    const scoreWhite = parseScore(match.scoreWhite)
    const scoreBlack = parseScore(match.scoreBlack)
    const hasFinalScore = scoreWhite !== null && scoreBlack !== null
    const whiteState = match.winner === 'white' ? 'winner' : match.winner === 'black' ? 'loser' : ''
    const blackState = match.winner === 'black' ? 'winner' : match.winner === 'white' ? 'loser' : ''
    return (
      <div className={`mh-score ${size}`}>
        <span className={`mh-score-team ${whiteState}`}>
          {size === 'lg' && <span className="mh-team-dot white" />}Blanco
        </span>
        <span className="mh-score-value">
          {hasFinalScore
            ? <><span className={whiteState}>{scoreWhite}</span><span className="mh-score-dash">–</span><span className={blackState}>{scoreBlack}</span></>
            : match.winner === 'tie' ? 'Empate' : 'vs'}
        </span>
        <span className={`mh-score-team ${blackState}`}>
          Negro{size === 'lg' && <span className="mh-team-dot black" />}
        </span>
      </div>
    )
  }

  const renderTeamStack = (ids, align) => (
    <div className={`mh-stack ${align}`}>
      {ids.slice(0, 6).map(id => (
        <AvatarImage
          key={id}
          src={getPlayerPhoto(id)}
          name={getPlayerName(id)}
          imgClassName={`mh-stack-avatar ${id === userPlayer ? 'is-me' : ''}`}
          fallbackClassName={`mh-stack-avatar mh-stack-ph ${id === userPlayer ? 'is-me' : ''}`}
        />
      ))}
      {ids.length > 6 && <span className="mh-stack-avatar mh-stack-ph">+{ids.length - 6}</span>}
    </div>
  )

  const renderUpcomingCard = match => {
    const countdown = countdownLabel(match.date)
    const myTeam = match.teamWhite.includes(userPlayer) ? 'white' : match.teamBlack.includes(userPlayer) ? 'black' : null
    const lineupsOpen = openLineups.has(match.id)
    const kickoff = getMatchStartDate(match)
    // From the matchday on, what's missing is the score
    const needsResult = isAdmin && (countdown === 'Hoy' || (kickoff && kickoff < new Date()))

    return (
      <article key={match.id} className="mh-card mh-upcoming">
        <div className="mh-upcoming-when">
          <div className="mh-when-text">
            <span className="mh-when-date">{longDate(match.date)}{match.time ? ` · ${match.time}` : ''}</span>
            {match.venue && <span className="mh-when-venue">{match.venue}</span>}
          </div>
          <div className="mh-when-side">
            <span className={`mh-countdown ${countdown ? '' : 'late'}`}>{countdown || 'Falta el resultado'}</span>
            {renderAdminActions(match, match.ratingsOpen === false)}
          </div>
        </div>

        <div className="mh-upcoming-teams">
          <div className="mh-upcoming-team">
            <span className="mh-upcoming-name"><span className="mh-team-dot white" />Blanco</span>
            {renderTeamStack(match.teamWhite, 'left')}
            {myTeam === 'white' && <span className="mh-you-here">Tú juegas aquí</span>}
          </div>
          <span className="mh-vs">VS</span>
          <div className="mh-upcoming-team right">
            <span className="mh-upcoming-name">Negro<span className="mh-team-dot black" /></span>
            {renderTeamStack(match.teamBlack, 'right')}
            {myTeam === 'black' && <span className="mh-you-here">Tú juegas aquí</span>}
          </div>
        </div>

        {lineupsOpen && <div className="mh-card-section">{renderLineups(match)}</div>}

        <div className="mh-actions">
          {needsResult && (
            <button className="mh-btn primary block" onClick={() => setResultTarget(match)}>
              Poner resultado
            </button>
          )}
          <button className="mh-btn ghost" onClick={() => toggleLineups(match.id)} aria-expanded={lineupsOpen}>
            <AppIcon name="users" size={15} /> {lineupsOpen ? 'Ocultar equipos' : 'Ver equipos'}
          </button>
          {isAdmin && (
            <button className="mh-btn ghost" onClick={() => handleCopyList(match)}>
              <AppIcon name="note" size={14} /> Copiar lista
            </button>
          )}
        </div>
      </article>
    )
  }

  const renderHistoryRow = match => {
    const isOpen = expandedId === match.id
    const isClosed = match.ratingsOpen === false
    const matchPlayerRatings = getMatchPlayerRatings(match)
    const top3 = matchPlayerRatings.slice(0, 3)
    const report = getPostMatchReport(match, matchPlayerRatings)
    const result = resultFor(match, userPlayer)
    const myTeam = teamOf(match, userPlayer)
    const pair = scorePair(match, userPlayer)
    const owesRating = toRateIds.has(match.id)
    const canRate = user && userPlayer && isMine(match) && !isClosed
    const matchPlayers = [...match.teamWhite, ...match.teamBlack]
    const ratedCount = isOpen ? matchPlayers.filter(id => hasRated(match, id)).length : 0

    return (
      <div key={match.id} className={`ml-row ${isOpen ? 'is-open' : ''}`}>
        <div className="ml-row-line">
          <button
            className="ml-row-main"
            onClick={() => setExpandedId(current => (current === match.id ? null : match.id))}
            aria-expanded={isOpen}
          >
            <span className="ml-date">{shortDate(match.date)}</span>
            <span className={`ml-score ${result || ''}`}>{pair ? `${pair[0]}–${pair[1]}` : '—'}</span>
            <span className="ml-text">
              <span className="ml-outcome">{result ? RESULT_TEXT[result] : WINNER_TEXT[match.winner] || 'Sin ganador'}</span>
              {top3[0] && <span className="ml-mvp">★ {top3[0].name} {top3[0].avgRating}</span>}
            </span>
            {!owesRating && (
              <span className={`mh-chevron ${isOpen ? 'open' : ''}`} aria-hidden="true">
                <AppIcon name="arrowDown" size={14} />
              </span>
            )}
          </button>
          {owesRating && (
            <button className="ml-rate" onClick={() => onOpenRatingModal(match)}>Calificar</button>
          )}
        </div>

        {isOpen && (
          <div className="mh-detail">
            <div className="ml-detail-score">
              {renderScore(match, 'lg')}
              <p>
                {longDate(match.date)}{match.time ? ` · ${match.time}` : ''}{match.venue ? ` · ${match.venue}` : ''}
                {myTeam ? ` · jugaste con ${myTeam === 'white' ? 'Blanco' : 'Negro'}` : ''}
              </p>
            </div>

            {(report?.storyline || report?.bestPair) && (
              <div className="mh-story">
                <AppIcon name="note" size={14} />
                <div className="mh-story-text">
                  {report?.storyline && <p>{report.storyline}</p>}
                  {report?.bestPair && (
                    <p className="muted">Dupla destacada: {getPlayerName(report.bestPair.p1)} + {getPlayerName(report.bestPair.p2)}</p>
                  )}
                </div>
              </div>
            )}

            {top3.length > 0 && (
              <div className="mh-block">
                <span className="mh-block-title">Top del partido</span>
                <div className="mh-top">
                  {top3.map((player, idx) => {
                    if (idx === 0 && player.playerId === userPlayer) {
                      setTimeout(() => triggerMVPConfetti(match.id, player.playerId), 500)
                    }
                    return (
                      <div key={player.playerId} className={`mh-top-row ${player.playerId === userPlayer ? 'is-me' : ''}`}>
                        <span className={`mh-top-pos ${idx === 0 ? 'gold' : idx === 1 ? 'silver' : 'bronze'}`}>{idx + 1}</span>
                        <span className="mh-top-name">
                          {player.name}{player.playerId === userPlayer ? ' (tú)' : ''}
                          {idx === 0 && <span className="mh-top-mvp">MVP</span>}
                        </span>
                        <span className="mh-top-score">{player.avgRating}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="mh-block">
              <span className="mh-block-title">Alineaciones</span>
              {renderLineups(match)}
            </div>

            {!isClosed && (
              <p className="ml-rated">{ratedCount} de {matchPlayers.length} jugadores ya calificaron</p>
            )}

            <div className="mh-actions">
              {canRate && (
                <button className="mh-btn primary" onClick={() => onOpenRatingModal(match)}>
                  {owesRating ? 'Calificar' : 'Cambiar mis notas'}
                </button>
              )}
              {isAdmin && (
                <button className="mh-btn ghost" onClick={() => setResultTarget(match)}>
                  Cambiar resultado
                </button>
              )}
              <button className="mh-btn ghost" onClick={() => setShareTarget({ match, report })}>
                <AppIcon name="share" size={14} /> Compartir resumen
              </button>
              {renderAdminActions(match, isClosed)}
            </div>
          </div>
        )}
      </div>
    )
  }

  const yearSummary = group => {
    const record = recordFor(group.matches, userPlayer)
    if (!record) return `${group.matches.length} ${group.matches.length === 1 ? 'partido' : 'partidos'}`
    return `${record.wins} G · ${record.ties} E · ${record.losses} P`
  }

  const nothingToShow = (!showUpcoming || visibleUpcoming.length === 0) && yearGroups.length === 0

  return (
    <section className="stats-section mh-section">
      <div className="mh-header">
        <h2 className="section-title">Partidos</h2>
        {isAdmin
          ? <button className="mh-btn ghost" onClick={onNewMatch}><AppIcon name="plus" size={14} /> Nuevo partido</button>
          : <span className="mh-header-sub">{played.length} jugados</span>}
      </div>

      {userPlayer && (
        <div className="mh-filters" role="tablist" aria-label="Filtrar partidos">
          {[
            { id: 'all', label: 'Todos' },
            { id: 'mine', label: 'Jugué' },
            { id: 'pending', label: 'Por calificar', count: toRate.length },
          ].map(tab => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={filter === tab.id}
              className={`mh-filter ${filter === tab.id ? 'active' : ''}`}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label}
              {tab.count > 0 && <span className="mh-filter-count">{tab.count}</span>}
            </button>
          ))}
        </div>
      )}

      {validMatches.length === 0 ? (
        <EmptyState
          type="noMatches"
          title="Sin partidos"
          description={isAdmin ? 'Agrega tu primer partido para comenzar' : 'Todavía no hay partidos registrados'}
        />
      ) : (
        <>
          {showUpcoming && visibleUpcoming.length > 0 && (
            <div className="mh-group">
              <h3 className="mh-group-title accent">
                <AppIcon name="calendar" size={13} /> {visibleUpcoming.length === 1 ? 'Próximo partido' : 'Próximos partidos'}
              </h3>
              {visibleUpcoming.map(renderUpcomingCard)}
            </div>
          )}

          {yearGroups.map(group => (
            <div key={group.year} className="mh-group">
              <div className="mh-group-head">
                <h3 className="ml-year">{group.year}</h3>
                <span className="mh-group-summary">{yearSummary(group)}</span>
              </div>
              <div className="mh-card ml-list">
                {group.matches.map(renderHistoryRow)}
              </div>
            </div>
          ))}

          {nothingToShow && (
            <p className="mh-empty">
              {filter === 'pending'
                ? 'Estás al día: no tienes partidos por calificar.'
                : filter === 'mine'
                  ? 'Todavía no tienes partidos registrados.'
                  : 'No hay partidos para mostrar.'}
            </p>
          )}
        </>
      )}

      {resultTarget && (
        <ResultSheet
          key={resultTarget.id}
          match={resultTarget}
          dateLabel={`${longDate(resultTarget.date)}${resultTarget.time ? ` · ${resultTarget.time}` : ''}`}
          onSave={onSaveResult}
          onClose={() => setResultTarget(null)}
        />
      )}

      <MatchShareCard
        open={!!shareTarget}
        match={shareTarget?.match}
        report={shareTarget?.report}
        top={shareTarget?.report?.ranking || []}
        getPlayerName={getPlayerName}
        onClose={() => setShareTarget(null)}
      />
    </section>
  )
}

export default MatchesTab
