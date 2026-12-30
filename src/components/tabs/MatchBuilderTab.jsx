import { useState, useMemo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../contexts'
import { AppIcon } from '../common'
import { BuilderAssistantPanel } from '../matchday/BuilderAssistantPanel'
import { getPositionLabel } from '../../utils/matchConstants'
import { buildTeamListMessage, copyText } from '../../utils/teamList.js'

/* Position pills — short labels for quick assignment */
const POSITION_PILLS = [
  { value: 'portero',     short: 'GK' },
  { value: 'cierre',      short: 'DF' },
  { value: 'lateral_izq', short: 'LI' },
  { value: 'lateral_der', short: 'LD' },
  { value: 'medio',       short: 'MC' },
  { value: 'pivote',      short: 'PV' },
  { value: 'delantero',   short: 'DC' },
]

/* Chemistry below this many known pairs is mostly the 50% fallback, not data */
const MIN_CHEMISTRY_PAIRS = 3

/* "Martes 5 ene" */
function formatDateLabel(dateStr) {
  const date = new Date(`${dateStr}T12:00:00`)
  if (Number.isNaN(date.getTime())) return dateStr
  const weekday = date.toLocaleDateString('es-ES', { weekday: 'long' })
  const month = date.toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${date.getDate()} ${month}`
}

export function MatchBuilderTab({ mb }) {
  /* El asistente del armado: la hoja y la petición de «Armar con Lucato»
     viven acá para que el botón pueda estar en la fila de acciones, junto al
     auto-balance de siempre. */
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [armRequest, setArmRequest] = useState(null)
  const { getPlayerName, setActiveTab, showToast, dataLoaded } = useApp()

  const [presetName, setPresetName] = useState('')
  const [showPresets, setShowPresets] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [resultOpen, setResultOpen] = useState(false)
  const [showNewPlayer, setShowNewPlayer] = useState(false)
  const [newPlayerName, setNewPlayerName] = useState('')

  const presets = mb.loadPresets()
  const insights = mb.liveDraftInsights
  const powerMap = mb.playerPowerMap

  const editing = !!mb.editingMatchId
  const poolCount = mb.selectedPlayers.length
  const poolReady = poolCount === mb.requiredPlayers
  const hasTeams = mb.teamWhite.length > 0 || mb.teamBlack.length > 0
  const teamsReady = mb.teamWhite.length === mb.teamSize && mb.teamBlack.length === mb.teamSize
  const canSave = mb.matchDate && poolReady && teamsReady
  const hasResult = !!mb.winner || mb.scoreWhite !== '' || mb.scoreBlack !== ''
  const formIsEmpty = poolCount === 0 && !mb.matchDate
  // Without a date there is nothing to summarise, so the fields show themselves
  const showDetails = detailsOpen || !mb.matchDate

  /* Reloading the page lands here with an empty form; give it the same start as
     "+Partido". Once per visit, and never over something already begun. */
  const { startNewMatch } = mb
  const checkedEmptyRef = useRef(false)
  useEffect(() => {
    if (!dataLoaded || checkedEmptyRef.current) return
    checkedEmptyRef.current = true
    if (formIsEmpty && !editing) startNewMatch()
  }, [dataLoaded, formIsEmpty, editing, startNewMatch])

  /* An existing result should be visible the moment you open the match to edit it */
  useEffect(() => {
    if (hasResult) setResultOpen(true)
  }, [hasResult])

  /* The regulars first: nobody should scroll past guests to find them. The
     order depends on matches played, so it doesn't jump while you pick. */
  const poolPlayers = useMemo(
    () => [...mb.filteredPoolPlayers].sort((a, b) =>
      (powerMap[b.id]?.played || 0) - (powerMap[a.id]?.played || 0) || a.name.localeCompare(b.name)),
    [mb.filteredPoolPlayers, powerMap]
  )

  /* Copy first, save second: saving empties the form, and iOS only lets a page
     write to the clipboard right after the tap. */
  const copiesList = !editing && !hasResult
  const handleSave = async () => {
    const copied = copiesList && await copyText(buildTeamListMessage({
      date: mb.matchDate,
      time: mb.matchTime,
      venue: mb.matchVenue,
      teamWhite: mb.teamWhite,
      teamBlack: mb.teamBlack,
      getPlayerName,
    }))
    const ok = await mb.handleAddMatch()
    if (!ok) return
    showToast('success', !copiesList
      ? 'Partido guardado'
      : copied
        ? 'Partido guardado y lista copiada'
        : 'Partido guardado. Copia la lista desde Partidos')
    setActiveTab('matches')
  }

  const handleCancelEdit = () => {
    mb.resetMatchForm()
    setActiveTab('matches')
  }

  const handleSavePreset = () => {
    if (!presetName.trim()) return
    mb.savePreset(presetName.trim())
    setPresetName('')
    setShowPresets(false)
  }

  /* Clearing the pool wipes teams, positions and result too */
  const handleClearPool = () => {
    if (!confirm('Se quitan todos los jugadores, los equipos y las posiciones. ¿Continuar?')) return
    mb.clearSelectedPlayers()
  }

  /* Enter in the search box calls up the first match — 12 players without leaving the keyboard */
  const handleSearchKeyDown = e => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const next = poolPlayers.find(p => !mb.selectedPlayers.includes(p.id))
    if (!next || poolCount >= mb.requiredPlayers) return
    mb.handlePoolPlayerToggle(next.id)
    mb.setPoolSearch('')
  }

  /* Create a player from here and call them up in one step */
  const handleCreatePlayer = async name => {
    const created = await mb.createPlayer(name)
    if (!created) return
    setNewPlayerName('')
    setShowNewPlayer(false)
    mb.setPoolSearch('')
  }

  const topAlerts = insights.alerts.filter(a => a.tone === 'danger' || a.tone === 'warning')

  /* Unassigned = in pool but not in either team */
  const unassigned = mb.selectedPlayers.filter(
    pid => !mb.teamWhite.includes(pid) && !mb.teamBlack.includes(pid)
  )

  /* How many players on each side have no history — their numbers are placeholders */
  const countUnknown = ids => ids.filter(pid => !powerMap[pid]?.known).length

  /* What's still blocking the save — shown instead of a silently disabled button */
  const missing = mb.requiredPlayers - poolCount
  const savePending = !mb.matchDate
    ? 'Falta la fecha del partido'
    : missing > 0
      ? `Falta${missing === 1 ? '' : 'n'} ${missing} jugador${missing === 1 ? '' : 'es'}`
      : !teamsReady ? 'Falta armar los equipos' : ''

  return (
    <section className="stats-section nb">
      <h2 className="section-title">{editing ? 'Editar partido' : 'Nuevo partido'}</h2>

      {/* ── Unsaved draft from a previous session ── */}
      {mb.restorableDraft && !editing && (mb.formIsUntouched || formIsEmpty) && (
        <div className="mb-draft-recovery">
          <div className="mb-draft-recovery-text">
            <strong>Tienes un partido sin guardar</strong>
            <span>
              {mb.restorableDraft.selectedPlayers?.length || 0} jugadores
              {mb.restorableDraft.matchDate ? ` · ${formatDateLabel(mb.restorableDraft.matchDate)}` : ''}
            </span>
          </div>
          <div className="mb-draft-recovery-actions">
            <button type="button" className="mb-action" onClick={mb.discardDraft}>Descartar</button>
            <button type="button" className="mb-action primary" onClick={mb.restoreDraft}>Retomar</button>
          </div>
        </div>
      )}

      {/* ── When and where ── */}
      <div className="nb-card">
        {mb.matchDate && (
          <div className="nb-head">
            <div>
              <h3>{formatDateLabel(mb.matchDate)}{mb.matchTime ? ` · ${mb.matchTime}` : ''}</h3>
              <p>{[mb.matchVenue, `${mb.teamSize} vs ${mb.teamSize}`].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" className="nb-link" onClick={() => setDetailsOpen(o => !o)} aria-expanded={showDetails}>
              {showDetails ? 'Listo' : 'Cambiar'}
            </button>
          </div>
        )}
        {showDetails && (
          <div className="nb-details">
            <div className="mb-info-grid">
              <div className="mb-field">
                <label htmlFor="mb-date">Fecha</label>
                <input id="mb-date" type="date" value={mb.matchDate} onChange={e => mb.setMatchDate(e.target.value)} />
              </div>
              <div className="mb-field">
                <label htmlFor="mb-time">Hora</label>
                <input id="mb-time" type="time" value={mb.matchTime} onChange={e => mb.setMatchTime(e.target.value)} />
              </div>
              <div className="mb-field mb-field-venue">
                <label htmlFor="mb-venue">Lugar</label>
                <input id="mb-venue" type="text" value={mb.matchVenue} onChange={e => mb.setMatchVenue(e.target.value)} placeholder="LUKTO" />
              </div>
            </div>
            <div className="nb-formats" role="group" aria-label="Formato del partido">
              {mb.MATCH_FORMAT_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={mb.matchFormat === opt.value}
                  className={mb.matchFormat === opt.value ? 'active' : ''}
                  onClick={() => mb.handleMatchFormatChange(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Who's playing ── */}
      <div className="nb-card">
        <div className="nb-head">
          <h3>¿Quiénes van?</h3>
          <span className={`nb-count ${poolReady ? 'ready' : ''}`} aria-live="polite">{poolCount} de {mb.requiredPlayers}</span>
        </div>

        {poolCount === 0 && (mb.lastConvocatoria || presets.length > 0) && (
          <div className="nb-quick">
            {mb.lastConvocatoria && (
              <button type="button" className="mh-btn ghost" onClick={mb.applyLastConvocatoria}>
                Los del último partido
              </button>
            )}
            {presets.slice(0, 3).map(p => (
              <button key={p.name} type="button" className="mh-btn ghost" onClick={() => mb.applyPreset(p)}>
                {p.name}
              </button>
            ))}
          </div>
        )}

        <input
          type="search"
          value={mb.poolSearch}
          onChange={e => mb.setPoolSearch(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder="Buscar jugador"
          className="nb-search"
          aria-label="Buscar jugador"
        />

        <div className="nb-chips">
          {poolPlayers.map(player => {
            const isSelected = mb.selectedPlayers.includes(player.id)
            return (
              <button
                key={player.id}
                type="button"
                aria-pressed={isSelected}
                className={`nb-chip ${isSelected ? 'on' : ''}`}
                onClick={() => mb.handlePoolPlayerToggle(player.id)}
                disabled={!isSelected && poolCount >= mb.requiredPlayers}
              >
                {player.name}
              </button>
            )
          })}
          {poolPlayers.length === 0 && mb.poolSearch.trim() && (
            <button
              type="button"
              className="mh-btn ghost"
              onClick={() => handleCreatePlayer(mb.poolSearch)}
              disabled={mb.creatingPlayer}
            >
              <AppIcon name="plus" size={12} />
              {mb.creatingPlayer ? 'Creando…' : `Crear a «${mb.poolSearch.trim()}»`}
            </button>
          )}
        </div>
        {poolReady && <p className="nb-hint">Para cambiar a alguien, quítalo y toca a quien entra.</p>}

        <div className="nb-links">
          <button
            type="button"
            className="nb-link"
            onClick={() => { setShowNewPlayer(o => !o); setNewPlayerName(mb.poolSearch.trim()) }}
            aria-expanded={showNewPlayer}
          >
            Nuevo jugador
          </button>
          <button type="button" className="nb-link" onClick={() => setShowPresets(o => !o)} aria-expanded={showPresets}>
            Listas guardadas
          </button>
          {poolCount > 0 && (
            <button type="button" className="nb-link muted" onClick={handleClearPool}>Quitar a todos</button>
          )}
        </div>

        {showNewPlayer && (
          <div className="nb-inline-form">
            <input
              type="text"
              value={newPlayerName}
              onChange={e => setNewPlayerName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleCreatePlayer(newPlayerName)}
              placeholder="Nombre del jugador"
              aria-label="Nombre del jugador"
              autoFocus
            />
            <button
              type="button"
              className="mh-btn ghost"
              onClick={() => handleCreatePlayer(newPlayerName)}
              disabled={!newPlayerName.trim() || mb.creatingPlayer}
            >
              {mb.creatingPlayer ? 'Creando…' : 'Crear'}
            </button>
          </div>
        )}

        {showPresets && (
          <div className="mb-presets-panel">
            {presets.length > 0 ? (
              <div className="mb-preset-list">
                {presets.map(p => (
                  <div key={p.name} className="mb-preset-item">
                    <button type="button" className="mb-preset-load" onClick={() => { mb.applyPreset(p); setShowPresets(false) }}>
                      <span className="mb-preset-name">{p.name}</span>
                      <span className="mb-preset-count">{p.playerIds.length} jug.</span>
                    </button>
                    <button
                      type="button"
                      className="mb-preset-delete"
                      onClick={() => mb.deletePreset(p.name)}
                      aria-label={`Eliminar lista ${p.name}`}
                    >×</button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mb-preset-empty">No hay listas guardadas.</p>
            )}
            <div className="nb-inline-form">
              <input
                type="text"
                value={presetName}
                onChange={e => setPresetName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSavePreset()}
                placeholder="Guardar esta lista como…"
                aria-label="Nombre de la lista"
              />
              <button type="button" className="mh-btn ghost" onClick={handleSavePreset} disabled={!presetName.trim() || poolCount === 0}>
                Guardar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Teams ── */}
      {(poolReady || hasTeams) && (
        <div className="nb-card">
          <div className="nb-head">
            <h3>Equipos</h3>
            {teamsReady && (
              <span className={`nb-balance ${insights.balanceBand.tone}`}>{insights.balanceBand.label}</span>
            )}
          </div>

          {teamsReady && (
            <div className="nb-prob" title="Probabilidad de ganar según el historial">
              <span>{insights.probability.white}%</span>
              <div className="nb-prob-track" aria-hidden="true">
                <i style={{ width: `${insights.probability.white}%` }} />
              </div>
              <span>{insights.probability.black}%</span>
            </div>
          )}

          <div className="nb-teams">
            {unassigned.length > 0 && hasTeams && (
              <DraftPoolZone
                unassigned={unassigned}
                getPlayerName={getPlayerName}
                onAddToWhite={pid => mb.handlePlayerToggle(pid, 'white')}
                onAddToBlack={pid => mb.handlePlayerToggle(pid, 'black')}
                whiteFull={mb.teamWhite.length >= mb.teamSize}
                blackFull={mb.teamBlack.length >= mb.teamSize}
                playerPowerMap={powerMap}
              />
            )}
            {hasTeams && [
              { team: 'white', label: 'Blanco', ids: mb.teamWhite, data: insights.white },
              { team: 'black', label: 'Negro', ids: mb.teamBlack, data: insights.black },
            ].map(({ team, label, ids, data }) => (
              <DraftTeamZone
                key={team}
                team={team}
                label={label}
                teamPlayers={ids}
                teamSize={mb.teamSize}
                matchPositions={mb.matchPositions}
                onMove={pid => mb.movePlayer(pid, team)}
                onPositionChange={(pid, val) => mb.setMatchPositions(prev => ({ ...prev, [pid]: val }))}
                getPlayerName={getPlayerName}
                insights={data}
                playerPowerMap={powerMap}
                unknownCount={countUnknown(ids)}
              />
            ))}
          </div>

          <div className="nb-actions">
            <button
              type="button"
              className="mh-btn ghost block"
              onClick={() => mb.suggestBalancedTeams({ different: teamsReady, undoLabel: 'Mezclar equipos' })}
              disabled={!poolReady}
            >
              {hasTeams ? 'Mezclar otra vez' : 'Armar equipos'}
            </button>
            <button
              type="button"
              className="mh-btn ghost nb-lucato"
              onClick={() => setArmRequest({ id: Date.now() })}
              disabled={!poolReady}
            >
              <AppIcon name="spark" size={13} /> Armar con Lucato
            </button>
            <button type="button" className="mh-btn ghost" onClick={mb.openTvBoard} disabled={!teamsReady}>
              Pizarra
            </button>
          </div>

          {mb.undoLabel && (
            <div className="mb-undo-bar">
              <span>{mb.undoLabel}</span>
              <button type="button" className="mb-undo-btn" onClick={mb.undoLastAction}>Deshacer</button>
            </div>
          )}

          {topAlerts.length > 0 && teamsReady && (
            <div className={`mb-alerts ${alertsOpen ? 'open' : ''}`}>
              <button type="button" className="mb-alerts-head" onClick={() => setAlertsOpen(o => !o)} aria-expanded={alertsOpen}>
                <AppIcon name="info" size={12} />
                <span>{topAlerts.length} aviso{topAlerts.length === 1 ? '' : 's'} sobre los equipos</span>
                <span className={`mb-pool-chevron ${alertsOpen ? 'up' : ''}`} aria-hidden="true">›</span>
              </button>
              {alertsOpen && (
                <div className="mb-alerts-body">
                  {topAlerts.map(a => (
                    <div key={a.text} className={`mb-quick-alert ${a.tone}`}>
                      <AppIcon name="info" size={11} />
                      <span>{a.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {hasTeams && (
            <details className="nb-more">
              <summary>Más opciones</summary>
              <div className="nb-more-body">
                <div className="nb-links">
                  <button type="button" className="nb-link" onClick={mb.swapTeamColors}>Cambiar colores</button>
                  <button type="button" className="nb-link muted" onClick={mb.clearCurrentTeams}>Vaciar equipos</button>
                </div>
                {teamsReady && (
                  <>
                    <div className="mb-compare-grid">
                      <CompareCard team="Blanco" tone="white" data={insights.white} unknownCount={countUnknown(mb.teamWhite)} />
                      <CompareCard team="Negro" tone="black" data={insights.black} unknownCount={countUnknown(mb.teamBlack)} />
                    </div>
                    {insights.duelStats.knownDuels > 0 && (
                      <p className="mb-duel-hint">
                        Historial cruzado: {insights.duelStats.whitePct.toFixed(0)}% victorias blanco
                        en {insights.duelStats.knownDuels} duelos previos
                      </p>
                    )}
                  </>
                )}
              </div>
            </details>
          )}
        </div>
      )}

      {/* ── Result: only for matches that were already played ── */}
      {teamsReady && (!resultOpen ? (
        <button type="button" className="nb-link nb-result-open" onClick={() => setResultOpen(true)}>
          ¿Ya se jugó? Agregar el resultado
        </button>
      ) : (
        <div className="nb-card">
          <div className="nb-head"><h3>Resultado</h3></div>
          <div className="mb-score-row">
            {[
              { team: 'white', label: 'Blanco', value: mb.scoreWhite, set: mb.setScoreWhite },
              { team: 'black', label: 'Negro', value: mb.scoreBlack, set: mb.setScoreBlack },
            ].map(({ team, label, value, set }) => (
              <div key={team} className="mb-score-team">
                <span className={`mb-score-label ${team}`}>{label}</span>
                <input
                  type="number" min="0" max="30" inputMode="numeric"
                  value={value}
                  onChange={e => { set(e.target.value); mb.setWinner('') }}
                  placeholder="0"
                  className="mb-score-input"
                  aria-label={`Goles del equipo ${label.toLowerCase()}`}
                />
              </div>
            ))}
          </div>
          {mb.scoreWhite === '' && mb.scoreBlack === '' && (
            <>
              <p className="nb-hint">Si no recuerdas los goles, elige quién ganó:</p>
              <div className="mb-winner-row" role="group" aria-label="Ganador">
                {[['white', 'Blanco'], ['tie', 'Empate'], ['black', 'Negro']].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={mb.winner === key}
                    className={`mb-winner-btn ${key} ${mb.winner === key ? 'active' : ''}`}
                    onClick={() => mb.setWinner(mb.winner === key ? '' : key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ))}

      {/* ── Save ── */}
      <div className="nb-save">
        {savePending && <p className="nb-hint">{savePending}</p>}
        <button type="button" className="mh-btn primary block" onClick={handleSave} disabled={!canSave || mb.saving}>
          {mb.saving ? 'Guardando…' : editing ? 'Guardar cambios' : copiesList ? 'Guardar y copiar lista' : 'Guardar partido'}
        </button>
        {editing && (
          <button type="button" className="mh-btn ghost block" onClick={handleCancelEdit}>Cancelar</button>
        )}
      </div>

      {mb.showTvBoard && <TvBoardOverlay mb={mb} getPlayerName={getPlayerName} />}

      <BuilderAssistantPanel
        mb={mb}
        open={assistantOpen}
        onOpenChange={setAssistantOpen}
        armRequest={armRequest}
      />
    </section>
  )
}

/* Chemistry falls back to 50% with no shared matches — don't dress that up as data */
function chemistryDisplay(chemistry) {
  if (!chemistry || chemistry.knownPairs < MIN_CHEMISTRY_PAIRS) {
    return { value: '—', title: 'Sin suficientes partidos juntos para estimar la química' }
  }
  return {
    value: `${chemistry.score.toFixed(0)}%`,
    title: `Basado en ${chemistry.knownPairs} de ${chemistry.totalPairs} parejas con historial`,
  }
}

/* ── Three-Zone: Team column ── */
function DraftTeamZone({ team, label, teamPlayers, teamSize, matchPositions, onMove, onPositionChange, getPlayerName, insights, playerPowerMap, unknownCount = 0 }) {
  const filled = teamPlayers.length
  const isEmpty = filled === 0
  const isWhite = team === 'white'

  /* Only one player's position picker is open at a time */
  const [openPositionFor, setOpenPositionFor] = useState(null)

  const handlePositionPick = (pid, value) => {
    onPositionChange(pid, value)
    setOpenPositionFor(null)
  }

  const chem = chemistryDisplay(insights.chemistry)
  const estimated = unknownCount > 0
  const estimatedTitle = `${unknownCount} jugador${unknownCount === 1 ? '' : 'es'} sin historial: estos promedios son estimados`

  return (
    <div className={`mb-draft-zone dz-team dz-${team}`}>
      <div className="mb-dz-header">
        <span className={`mb-dz-dot ${team}`} />
        <span className="mb-dz-label">{label}</span>
        <span className="mb-dz-count">{filled}/{teamSize}</span>
      </div>

      <div className="mb-dz-body">
        {isEmpty && <p className="mb-dz-empty">Sin jugadores</p>}

        {teamPlayers.map(pid => {
          const power = playerPowerMap[pid]
          const pos = matchPositions[pid] || ''
          const name = getPlayerName(pid)
          const short = POSITION_PILLS.find(p => p.value === pos)?.short
          const picking = openPositionFor === pid
          return (
            <div key={pid} className={`mb-dz-player ${picking ? 'picking' : ''}`}>
              <div className="mb-dz-player-row">
                <span
                  className={`mb-power-dot ${power?.tier || 'unknown'}`}
                  title={power?.known ? `★ ${power.rating?.toFixed(1)} · ${power.played} partidos` : 'Sin partidos registrados'}
                />
                <span className="mb-dz-name">{name}</span>
                <button
                  type="button"
                  className={`mb-pos-chip ${pos ? 'set' : ''}`}
                  onClick={() => setOpenPositionFor(picking ? null : pid)}
                  aria-expanded={picking}
                  title={pos ? getPositionLabel(pos) : 'Asignar posición'}
                  aria-label={`Posición de ${name}: ${pos ? getPositionLabel(pos) : 'sin asignar'}`}
                >
                  {short || 'POS'}
                </button>
                <button
                  type="button"
                  className="mb-dz-btn swap"
                  onClick={() => onMove(pid)}
                  aria-label={`Pasar a ${name} al equipo ${isWhite ? 'negro' : 'blanco'}`}
                >
                  {isWhite ? '→' : '←'}
                </button>
              </div>
              {picking && (
                <div className="mb-pos-pills" role="group" aria-label={`Posición de ${name}`}>
                  {POSITION_PILLS.map(p => (
                    <button
                      key={p.value}
                      type="button"
                      aria-pressed={pos === p.value}
                      className={`mb-pos-pill ${pos === p.value ? 'active' : ''}`}
                      onClick={() => handlePositionPick(pid, pos === p.value ? '' : p.value)}
                    >
                      {p.short}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {filled > 0 && (
        <div className={`mb-dz-stats ${estimated ? 'estimated' : ''}`} title={estimated ? estimatedTitle : undefined}>
          <span><em>WR</em> {estimated ? '~' : ''}{insights.avgWinRate.toFixed(0)}%</span>
          <span><em>★</em> {estimated ? '~' : ''}{insights.avgRating.toFixed(1)}</span>
          <span title={chem.title}><em>Química</em> {chem.value}</span>
        </div>
      )}
    </div>
  )
}

/* ── Three-Zone: Unassigned pool column ── */
function DraftPoolZone({ unassigned, getPlayerName, onAddToWhite, onAddToBlack, whiteFull, blackFull, playerPowerMap }) {
  return (
    <div className="mb-draft-zone dz-pool">
      <div className="mb-dz-header pool">
        <span className="mb-dz-label">Sin asignar</span>
        <span className="mb-dz-count">{unassigned.length}</span>
      </div>

      <div className="mb-dz-body">
        {unassigned.map(pid => {
          const power = playerPowerMap[pid]
          const name = getPlayerName(pid)
          return (
            <div key={pid} className="mb-dz-pool-player">
              <div className="mb-dz-player-info">
                <span
                  className={`mb-power-dot ${power?.tier || 'unknown'}`}
                  title={power?.known ? `${power.played} partidos` : 'Sin partidos registrados'}
                />
                <span className="mb-dz-name">{name}</span>
                {power?.known
                  ? <span className="mb-dz-rating">★{power.rating.toFixed(1)}</span>
                  : <span className="mb-dz-rating muted">sin datos</span>}
              </div>
              <div className="mb-dz-assign-btns">
                <button
                  type="button"
                  className="mb-assign-btn white"
                  onClick={() => onAddToWhite(pid)}
                  disabled={whiteFull}
                  title="Asignar a Blanco"
                  aria-label={`Asignar a ${name} al equipo blanco`}
                >B</button>
                <button
                  type="button"
                  className="mb-assign-btn black"
                  onClick={() => onAddToBlack(pid)}
                  disabled={blackFull}
                  title="Asignar a Negro"
                  aria-label={`Asignar a ${name} al equipo negro`}
                >N</button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ── Compare Card (advanced) ── */
function CompareCard({ team, tone, data, unknownCount = 0 }) {
  const chem = chemistryDisplay(data.chemistry)
  const est = unknownCount > 0 ? '~' : ''
  const rows = [
    { label: 'Win Rate', value: `${est}${data.avgWinRate.toFixed(1)}%` },
    { label: 'Calificación', value: `${est}${data.avgRating.toFixed(2)}` },
    { label: 'MVPs',     value: data.avgMvps.toFixed(1) },
    { label: 'Partidos', value: data.avgPlayed.toFixed(0) },
    { label: 'Química',  value: chem.value, title: chem.title },
  ]
  const missing = data.missingRoles || []
  return (
    <div className={`mb-compare-card ${tone}`}>
      <h4>{team}</h4>
      {rows.map(r => (
        <div key={r.label} className="mb-compare-row" title={r.title}>
          <span>{r.label}</span><strong>{r.value}</strong>
        </div>
      ))}
      {unknownCount > 0 && (
        <div className="mb-compare-estimated">
          ~ {unknownCount} sin historial
        </div>
      )}
      {missing.length > 0 && <div className="mb-compare-missing">Falta: {missing.join(', ')}</div>}
    </div>
  )
}

/* ── TV Board Overlay ── */
/* Rendered from the body: the section's blur would otherwise trap this
   full-screen board inside the card and cut it off on phones. */
function TvBoardOverlay({ mb, getPlayerName }) {
  return createPortal(
    <div className="tv-board-overlay" onClick={mb.handleTvOverlayClick}>
      <div className="tv-board" onClick={e => e.stopPropagation()}>
        <div className="tv-board-header">
          <div>
            <h3>Pizarra de partido ({mb.teamSize} vs {mb.teamSize})</h3>
            <p>
              Balance {mb.liveDraftInsights.balanceScore}/100 ·
              Blanco {mb.liveDraftInsights.probability.white}% ·
              Negro {mb.liveDraftInsights.probability.black}%
            </p>
          </div>
          <div className="tv-board-header-actions">
            {mb.selectedTvPlayerId && (
              <button className="tv-close-btn" onClick={() => mb.setSelectedTvPlayerId('')}>
                <AppIcon name="close" size={14} /> Deseleccionar
              </button>
            )}
            <button className="tv-close-btn" onClick={mb.resetTvBoardLayout}>
              <AppIcon name="arrowUp" size={14} /> Reset
            </button>
            <button className="tv-close-btn" onClick={mb.closeTvBoard}>
              <AppIcon name="close" size={14} /> Salir
            </button>
          </div>
        </div>

        <div className="tv-board-kpis">
          <div className="tv-kpi"><span>Pool</span><strong>{mb.selectedPlayers.length}/{mb.requiredPlayers}</strong></div>
          <div className="tv-kpi"><span>Ajuste rol</span><strong>{mb.liveDraftInsights.rolePenalty.toFixed(2)}</strong></div>
          <div className="tv-kpi"><span>Gap prob.</span><strong>{mb.liveDraftInsights.probabilityGap.toFixed(0)}%</strong></div>
          <div className="tv-kpi"><span>Power gap</span><strong>{mb.liveDraftInsights.powerGapPct.toFixed(1)}%</strong></div>
        </div>

        <div className="tv-pitch-wrapper">
          <div ref={mb.tvPitchRef} className="tv-pitch" onPointerDown={mb.handleTvPitchPointerDown}>
            <div className={`tv-half white ${mb.tvDragTeam === 'white' ? 'drag-over' : ''}`}>
              <span className="tv-half-label">Equipo Blanco</span>
            </div>
            <div className="tv-center-line"></div>
            <div className="tv-center-circle"></div>
            <div className="tv-goal-box white"></div>
            <div className="tv-goal-box black"></div>
            <div className="tv-goal white"></div>
            <div className="tv-goal black"></div>
            <div className={`tv-half black ${mb.tvDragTeam === 'black' ? 'drag-over' : ''}`}>
              <span className="tv-half-label">Equipo Negro</span>
            </div>
            {mb.tvBoardPlayers.map(player => (
              <button
                key={`tv-chip-${player.playerId}`}
                type="button"
                data-player-id={player.playerId}
                className={`tv-player-chip ${player.team} ${mb.draggingTvPlayerId === player.playerId ? 'dragging' : ''} ${mb.selectedTvPlayerId === player.playerId ? 'selected' : ''}`}
                onPointerDown={event => mb.handleTvPointerDown(event, player.playerId)}
                onContextMenu={event => event.preventDefault()}
                style={{ left: `${player.x}%`, top: `${player.y}%` }}
                title={`${getPlayerName(player.playerId)} · ${getPositionLabel(player.position) || 'Sin posicion'}`}
              >
                <span className="tv-chip-name">{getPlayerName(player.playerId)}</span>
                <span className="tv-chip-role">{getPositionLabel(player.position) || 'Sin posicion'}</span>
              </button>
            ))}
          </div>
          <div className="tv-board-legend">
            <span><strong>Como usar:</strong> toca una ficha para seleccionarla, arrastra para moverla o toca una zona del campo para recolocarla.</span>
            <span>
              {mb.selectedTvPlayerId
                ? `Seleccionado: ${getPlayerName(mb.selectedTvPlayerId)} · ${getPositionLabel(mb.matchPositions[mb.selectedTvPlayerId]) || 'Sin posicion'}`
                : 'Selecciona una ficha para mover con mayor precision.'}
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
