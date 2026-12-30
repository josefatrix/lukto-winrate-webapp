import { useState, useCallback, useRef, useMemo, useEffect } from 'react'
import { doc, setDoc, updateDoc, Timestamp } from 'firebase/firestore'
import { db } from '../firebase'
import { useApp } from '../contexts'
import { useStats } from './useStats'
import {
  POSITION_OPTIONS,
  MATCH_FORMAT_OPTIONS,
  DEFAULT_MATCH_FORMAT,
  getFormatTeamSize,
  getFormatForTeamSize,
  getPositionLabel,
  getPositionGroup,
  getMatchStartDate,
  clamp,
} from '../utils/matchConstants'
import { computeDraftLinks } from '../utils/matchHistory.js'
import {
  suggestNextSchedule,
  latestRoster,
  fillVacancies,
  isSameSplit,
} from '../utils/matchPrefill.js'
import {
  BEST_OF_N_ITERATIONS,
  scorePlayer,
  rolePenaltyFor,
  evaluateSplit as scoreSplit,
  pickBestSplit,
} from '../utils/teamBalancer.js'
const DRAFT_KEY = 'lukto_match_draft'

const EMPTY_POINTER_STATE = {
  playerId: '',
  pointerId: null,
  offsetX: 0,
  offsetY: 0,
  startClientX: 0,
  startClientY: 0,
  dragStarted: false,
  releaseTarget: null,
}

export const useMatchBuilder = ({ showToast, logActivity }) => {
  const { players, matches, getPlayerName } = useApp()
  const { stats } = useStats()

  // ── form state ──
  const [matchDate, setMatchDate] = useState('')
  const [matchTime, setMatchTime] = useState('')
  const [matchVenue, setMatchVenue] = useState('LUKTO')
  const [matchFormat, setMatchFormat] = useState(DEFAULT_MATCH_FORMAT)
  const [selectedPlayers, setSelectedPlayers] = useState([])
  const [scoreWhite, setScoreWhite] = useState('')
  const [scoreBlack, setScoreBlack] = useState('')
  const [teamWhite, setTeamWhite] = useState([])
  const [teamBlack, setTeamBlack] = useState([])
  const [matchPositions, setMatchPositions] = useState({})
  const [winner, setWinner] = useState('')
  const [editingMatchId, setEditingMatchId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [poolSearch, setPoolSearch] = useState('')

  // ── TV board state ──
  const [showTvBoard, setShowTvBoard] = useState(false)
  const [tvBoardLayout, setTvBoardLayout] = useState({})
  const [draggingTvPlayerId, setDraggingTvPlayerId] = useState('')
  const [tvDragTeam, setTvDragTeam] = useState('')
  const [selectedTvPlayerId, setSelectedTvPlayerId] = useState('')
  const tvPitchRef = useRef(null)
  const tvPointerDragRef = useRef({ ...EMPTY_POINTER_STATE })
  const tvLastDragAtRef = useRef(0)

  // ── derived values ──
  const teamSize = getFormatTeamSize(matchFormat)
  const requiredPlayers = teamSize * 2

  const statsById = useMemo(
    () => Object.fromEntries((stats || []).map(s => [s.id, s])),
    [stats],
  )

  // Forward reference: applyPreset is defined above pushUndo but needs to snapshot too
  const pushUndoRef = useRef(null)
  // Same trick for the balancer: completing the roster arms the teams
  const armTeamsRef = useRef(null)

  // ── Preset / convocatoria management ──
  const PRESETS_KEY = 'lukto_match_presets'

  const loadPresets = useCallback(() => {
    try {
      return JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]')
    } catch {
      return []
    }
  }, [])

  const savePreset = useCallback((name) => {
    if (!name?.trim()) return
    const presets = loadPresets()
    const exists = presets.findIndex(p => p.name === name.trim())
    const entry = {
      name: name.trim(),
      playerIds: [...selectedPlayers],
      format: matchFormat,
      updatedAt: Date.now(),
    }
    if (exists >= 0) {
      presets[exists] = entry
    } else {
      presets.push(entry)
    }
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets))
    showToast('success', `Convocatoria "${name.trim()}" guardada`)
  }, [selectedPlayers, matchFormat, loadPresets, showToast])

  const applyPreset = useCallback((preset) => {
    if (!preset?.playerIds?.length) return
    pushUndoRef.current?.(`Cargar "${preset.name}"`)
    const validIds = new Set(players.map(p => p.id))
    const ids = preset.playerIds.filter(id => validIds.has(id))
    const nextFormat = preset.format || matchFormat
    const nextTeamSize = getFormatTeamSize(nextFormat)
    const nextRequired = nextTeamSize * 2
    const finalIds = ids.slice(0, nextRequired)

    setMatchFormat(nextFormat)
    setSelectedPlayers(finalIds)
    setTeamWhite([])
    setTeamBlack([])
    setMatchPositions({})
    setWinner('')
    showToast('success', `Convocatoria "${preset.name}" cargada (${finalIds.length} jugadores)`)
  }, [players, matchFormat, showToast])

  /* Create a player without leaving the builder, and call them up right away.
     Same document shape as the Jugadores admin tab: { name, aliases }. */
  const [creatingPlayer, setCreatingPlayer] = useState(false)

  const createPlayer = useCallback(async (rawName) => {
    const name = (rawName || '').trim()
    if (!name) {
      showToast('error', 'Escribe un nombre para el jugador')
      return null
    }
    const taken = (players || []).some(p =>
      p.name?.trim().toLowerCase() === name.toLowerCase() ||
      (p.aliases || []).some(a => a.trim().toLowerCase() === name.toLowerCase()),
    )
    if (taken) {
      showToast('error', `Ya existe un jugador llamado "${name}"`)
      return null
    }

    setCreatingPlayer(true)
    try {
      const playerId = Date.now().toString()
      await setDoc(doc(db, 'players', playerId), { name, aliases: [] })
      await logActivity?.('player_create', { playerId, data: { name }, from: 'match_builder' })

      // Call them up immediately — creating a player mid-draft only makes
      // sense if they're playing today.
      const hasRoom = selectedPlayers.length < requiredPlayers
      if (hasRoom) {
        const nextPool = [...selectedPlayers, playerId]
        setSelectedPlayers(nextPool)
        if (nextPool.length === requiredPlayers) armTeamsRef.current?.(nextPool)
      }
      showToast('success', hasRoom
        ? `"${name}" creado y añadido a la convocatoria`
        : `"${name}" creado · la convocatoria ya está llena`)
      return playerId
    } catch (error) {
      console.error('Error creating player:', error)
      showToast('error', 'No se pudo crear el jugador')
      return null
    } finally {
      setCreatingPlayer(false)
    }
  }, [players, selectedPlayers, requiredPlayers, showToast, logActivity])

  const deletePreset = useCallback((name) => {
    const presets = loadPresets().filter(p => p.name !== name)
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets))
    showToast('success', `Convocatoria "${name}" eliminada`)
  }, [loadPresets, showToast])

  /* Next free matchday, on the weekday and at the time the group always uses. */
  const suggestedSchedule = useMemo(() => suggestNextSchedule(matches), [matches])

  /* The roster of the most recent match — the fastest possible convocatoria
     for a group that plays with the same people every week. */
  const lastConvocatoria = useMemo(() => {
    const last = latestRoster(matches)
    if (!last) return null
    const validIds = new Set((players || []).map(p => p.id))
    const playerIds = [...(last.teamWhite || []), ...(last.teamBlack || [])].filter(id => validIds.has(id))
    if (!playerIds.length) return null
    return {
      name: 'Última convocatoria',
      playerIds,
      format: last.matchFormat || getFormatForTeamSize(Math.max(last.teamWhite?.length || 0, last.teamBlack?.length || 0)),
      venue: last.venue || '',
    }
  }, [matches, players])

  // ── Most frequent position for a player (auto-default) ──
  const playerFrequentPositions = useMemo(() => {
    const freq = {}
    matches.forEach(match => {
      const positions = match.positions || {}
      Object.entries(positions).forEach(([playerId, pos]) => {
        if (!pos) return
        if (!freq[playerId]) freq[playerId] = {}
        freq[playerId][pos] = (freq[playerId][pos] || 0) + 1
      })
    })
    const result = {}
    Object.entries(freq).forEach(([playerId, counts]) => {
      let best = ''
      let bestCount = 0
      Object.entries(counts).forEach(([pos, count]) => {
        if (count > bestCount) {
          best = pos
          bestCount = count
        }
      })
      if (best) result[playerId] = best
    })
    return result
  }, [matches])

  // Auto-set default position when a player is added to a team
  const autoAssignPosition = useCallback((playerId) => {
    setMatchPositions(prev => {
      if (prev[playerId]) return prev
      const defaultPos = playerFrequentPositions[playerId]
      if (!defaultPos) return prev
      return { ...prev, [playerId]: defaultPos }
    })
  }, [playerFrequentPositions])

  // ── Pool search: filtered players ──
  const filteredPoolPlayers = useMemo(() => {
    if (!poolSearch.trim()) return players
    const q = poolSearch.trim().toLowerCase()
    return players.filter(p =>
      p.name?.toLowerCase().includes(q) ||
      (p.aliases || []).some(a => a.toLowerCase().includes(q)),
    )
  }, [players, poolSearch])

  // ── Format change ──
  const handleMatchFormatChange = useCallback((nextFormat) => {
    if (nextFormat === matchFormat) return
    const nextTeamSize = getFormatTeamSize(nextFormat)
    const nextRequired = nextTeamSize * 2
    const next = selectedPlayers.slice(0, nextRequired)
    const allowed = new Set(next)

    setMatchFormat(nextFormat)
    setSelectedPlayers(next)
    setTeamWhite(c => c.filter(id => allowed.has(id)).slice(0, nextTeamSize))
    setTeamBlack(c => c.filter(id => allowed.has(id)).slice(0, nextTeamSize))
    setMatchPositions(prev => {
      const n = {}
      Object.entries(prev).forEach(([pid, pos]) => {
        if (allowed.has(pid)) n[pid] = pos
      })
      return n
    })
    setWinner('')
  }, [matchFormat, selectedPlayers])

  // ── Pool toggle ──
  const handlePoolPlayerToggle = useCallback((playerId) => {
    if (selectedPlayers.includes(playerId)) {
      setSelectedPlayers(selectedPlayers.filter(id => id !== playerId))
      setTeamWhite(c => c.filter(id => id !== playerId))
      setTeamBlack(c => c.filter(id => id !== playerId))
      setMatchPositions(prev => {
        const n = { ...prev }
        delete n[playerId]
        return n
      })
      setWinner('')
      return
    }
    if (selectedPlayers.length >= requiredPlayers) {
      showToast('error', `Solo puedes elegir ${requiredPlayers} jugadores para ${teamSize} vs ${teamSize}`)
      return
    }
    const nextPool = [...selectedPlayers, playerId]
    setSelectedPlayers(nextPool)
    if (nextPool.length === requiredPlayers) armTeamsRef.current?.(nextPool)
  }, [selectedPlayers, requiredPlayers, teamSize, showToast])

  // ── Team toggle ──
  const handlePlayerToggle = useCallback((playerId, team) => {
    if (!selectedPlayers.includes(playerId)) {
      showToast('error', 'Primero agrega el jugador a la lista seleccionada')
      return
    }
    if (team === 'white') {
      if (teamWhite.includes(playerId)) {
        setTeamWhite(teamWhite.filter(id => id !== playerId))
        setMatchPositions(prev => { const n = { ...prev }; delete n[playerId]; return n })
      } else if (teamWhite.length >= teamSize) {
        showToast('error', `El equipo blanco ya tiene ${teamSize} jugadores`)
      } else if (!teamBlack.includes(playerId)) {
        setTeamWhite([...teamWhite, playerId])
        autoAssignPosition(playerId)
      }
    } else {
      if (teamBlack.includes(playerId)) {
        setTeamBlack(teamBlack.filter(id => id !== playerId))
        setMatchPositions(prev => { const n = { ...prev }; delete n[playerId]; return n })
      } else if (teamBlack.length >= teamSize) {
        showToast('error', `El equipo negro ya tiene ${teamSize} jugadores`)
      } else if (!teamWhite.includes(playerId)) {
        setTeamBlack([...teamBlack, playerId])
        autoAssignPosition(playerId)
      }
    }
  }, [selectedPlayers, teamWhite, teamBlack, teamSize, showToast, autoAssignPosition])

  /* Send a player to the other side. If that side is full, the one closest in
     level comes back in exchange, so the teams never end up uneven. */
  const movePlayer = useCallback((playerId, fromTeam) => {
    const from = fromTeam === 'white' ? teamWhite : teamBlack
    const to = fromTeam === 'white' ? teamBlack : teamWhite
    if (!from.includes(playerId)) return
    let nextFrom = from.filter(id => id !== playerId)
    let nextTo = [...to, playerId]
    if (to.length >= teamSize) {
      const level = id => scorePlayer(statsById[id])
      const partner = [...to].sort(
        (a, b) => Math.abs(level(a) - level(playerId)) - Math.abs(level(b) - level(playerId))
      )[0]
      nextFrom = from.map(id => (id === playerId ? partner : id))
      nextTo = to.map(id => (id === partner ? playerId : id))
      pushUndoRef.current?.(`${getPlayerName(playerId)} ↔ ${getPlayerName(partner)}`)
    }
    setTeamWhite(fromTeam === 'white' ? nextFrom : nextTo)
    setTeamBlack(fromTeam === 'white' ? nextTo : nextFrom)
    setWinner('')
  }, [teamWhite, teamBlack, teamSize, statsById, getPlayerName])

  // ── Undo (one level) ──
  // Mirrors live state so snapshots never capture a stale closure.
  const stateRef = useRef({})
  stateRef.current = {
    matchFormat, selectedPlayers, teamWhite, teamBlack, matchPositions,
    winner, scoreWhite, scoreBlack, tvBoardLayout,
  }

  const [undoEntry, setUndoEntry] = useState(null)

  const pushUndo = useCallback((label) => {
    setUndoEntry({ label, snapshot: { ...stateRef.current } })
  }, [])
  pushUndoRef.current = pushUndo

  const undoLastAction = useCallback(() => {
    if (!undoEntry) return
    const s = undoEntry.snapshot
    setSelectedPlayers(s.selectedPlayers)
    setTeamWhite(s.teamWhite)
    setTeamBlack(s.teamBlack)
    setMatchPositions(s.matchPositions)
    setWinner(s.winner)
    setScoreWhite(s.scoreWhite)
    setScoreBlack(s.scoreBlack)
    setTvBoardLayout(s.tvBoardLayout)
    setUndoEntry(null)
    showToast('success', `Se deshizo: ${undoEntry.label}`)
  }, [undoEntry, showToast])

  // ── Clear helpers ──
  /* Wipes everything: pool, teams, positions, result. */
  const clearSelectedPlayers = useCallback(() => {
    pushUndo('Vaciar convocatoria')
    setSelectedPlayers([])
    setTeamWhite([])
    setTeamBlack([])
    setMatchPositions({})
    setWinner('')
  }, [pushUndo])

  /* Only empties the two teams — the pool stays. */
  const clearCurrentTeams = useCallback(() => {
    pushUndo('Deshacer equipos')
    setTeamWhite([])
    setTeamBlack([])
    setWinner('')
  }, [pushUndo])

  // ── Swap which roster wears white and which wears black ──
  const swapTeamColors = useCallback(() => {
    if (!teamWhite.length && !teamBlack.length) return
    pushUndo('Intercambiar colores')
    setTeamWhite(teamBlack)
    setTeamBlack(teamWhite)
    setScoreWhite(scoreBlack)
    setScoreBlack(scoreWhite)
    setWinner(w => (w === 'white' ? 'black' : w === 'black' ? 'white' : w))
    // Mirror the chalkboard so each side keeps its half of the pitch
    setTvBoardLayout(prev => {
      const next = {}
      Object.entries(prev).forEach(([pid, pos]) => {
        next[pid] = { ...pos, x: 100 - pos.x }
      })
      return next
    })
    showToast('success', 'Equipos intercambiados')
  }, [teamWhite, teamBlack, scoreWhite, scoreBlack, pushUndo, showToast])

  // ── Draft persistence: survive a reload / PWA restart ──
  const [restorableDraft, setRestorableDraft] = useState(null)
  const draftCheckedRef = useRef(false)

  useEffect(() => {
    if (draftCheckedRef.current) return
    draftCheckedRef.current = true
    try {
      const stored = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
      if (stored?.selectedPlayers?.length) setRestorableDraft(stored)
    } catch {
      /* Corrupt draft — ignore */
    }
  }, [])

  /* The form opens already filled in from the last match. Until someone changes
     it, that is a suggestion and not work in progress: it must neither be saved
     as a draft nor replace the draft that is waiting to be recovered. */
  const formSignature = JSON.stringify([
    matchDate, matchTime, matchVenue, matchFormat, selectedPlayers,
    teamWhite, teamBlack, matchPositions, scoreWhite, scoreBlack, winner,
  ])
  const [untouchedSignature, setUntouchedSignature] = useState(null)
  const [prefillCount, setPrefillCount] = useState(0)
  const draftTimerRef = useRef(null)
  const signatureRef = useRef(formSignature)
  signatureRef.current = formSignature
  const formIsUntouched = !editingMatchId && formSignature === untouchedSignature

  useEffect(() => {
    if (prefillCount > 0) setUntouchedSignature(signatureRef.current)
  }, [prefillCount])

  useEffect(() => {
    // Never overwrite a stored draft with an empty form, otherwise offering
    // "retomar borrador" would destroy the very thing it offers.
    if (editingMatchId || formIsUntouched) return
    if (selectedPlayers.length === 0 && !matchDate) return
    const timer = draftTimerRef.current = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({
          savedAt: Date.now(),
          matchDate, matchTime, matchVenue, matchFormat,
          selectedPlayers, teamWhite, teamBlack, matchPositions,
          scoreWhite, scoreBlack, winner,
        }))
      } catch {
        /* Storage full or unavailable */
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [
    editingMatchId, formIsUntouched, matchDate, matchTime, matchVenue, matchFormat,
    selectedPlayers, teamWhite, teamBlack, matchPositions,
    scoreWhite, scoreBlack, winner,
  ])

  const discardDraft = useCallback(() => {
    try { localStorage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
    setRestorableDraft(null)
  }, [])

  const restoreDraft = useCallback(() => {
    const d = restorableDraft
    if (!d) return
    const validIds = new Set((players || []).map(p => p.id))
    const format = d.matchFormat || DEFAULT_MATCH_FORMAT
    const size = getFormatTeamSize(format)
    const pool = (d.selectedPlayers || []).filter(id => validIds.has(id)).slice(0, size * 2)
    const allowed = new Set(pool)

    setMatchFormat(format)
    setMatchDate(d.matchDate || '')
    setMatchTime(d.matchTime || '')
    setMatchVenue(d.matchVenue || 'LUKTO')
    setSelectedPlayers(pool)
    setTeamWhite((d.teamWhite || []).filter(id => allowed.has(id)).slice(0, size))
    setTeamBlack((d.teamBlack || []).filter(id => allowed.has(id)).slice(0, size))
    setMatchPositions(Object.fromEntries(
      Object.entries(d.matchPositions || {}).filter(([pid]) => allowed.has(pid)),
    ))
    setScoreWhite(d.scoreWhite || '')
    setScoreBlack(d.scoreBlack || '')
    setWinner(d.winner || '')
    setRestorableDraft(null)
    showToast('success', `Borrador recuperado (${pool.length} jugadores)`)
  }, [restorableDraft, players, showToast])

  const applyLastConvocatoria = useCallback(() => {
    if (lastConvocatoria) applyPreset(lastConvocatoria)
  }, [lastConvocatoria, applyPreset])

  // ── Balance score ──
  const getPlayerBalanceScore = useCallback(
    (playerId) => scorePlayer(statsById[playerId]),
    [statsById]
  )

  /* Single source of truth for "how strong is this player".
     Same formula the balancer uses, so the dots in the UI can never
     disagree with the algorithm. `known: false` means the score is a
     placeholder, not a measurement. */
  const playerPowerMap = useMemo(() => {
    const ids = (players || []).map(p => p.id)
    if (!ids.length) return {}
    const scores = ids.map(id => getPlayerBalanceScore(id))
    const min = Math.min(...scores)
    const span = Math.max(Math.max(...scores) - min, 1)
    const map = {}
    ids.forEach((id, i) => {
      const ps = statsById[id]
      const played = Number(ps?.played) || 0
      const known = played > 0
      const pct = (scores[i] - min) / span
      map[id] = {
        score: scores[i],
        known,
        played,
        rating: known ? parseFloat(ps.avgRating) || 0 : null,
        tier: !known ? 'unknown' : pct >= 0.66 ? 'high' : pct >= 0.33 ? 'mid' : 'low',
      }
    })
    return map
  }, [players, statsById, getPlayerBalanceScore])

  // ── Role penalty ──
  const positionOf = useCallback((playerId) => matchPositions[playerId] || '', [matchPositions])

  const getTeamRolePenalty = useCallback(
    (teamIds) => rolePenaltyFor(teamIds?.map(positionOf), teamSize),
    [positionOf, teamSize]
  )

  // ── Probability calculation ──
  const calculateTeamProbability = useCallback((match) => {
    if (!match || !stats.length) return { white: 50, black: 50 }
    const getTeamStats = (teamIds) => {
      const ts = teamIds?.map(pid => stats.find(s => s.id === pid)).filter(Boolean) || []
      if (ts.length === 0) return { avgWinRate: 50, avgRating: 5, avgMvps: 0, recentForm: 50 }
      const avgWinRate = ts.reduce((s, p) => s + (p.winRate || 50), 0) / ts.length
      const avgRating = ts.reduce((s, p) => s + (parseFloat(p.avgRating) || 5), 0) / ts.length
      const avgMvps = ts.reduce((s, p) => s + (p.mvps || 0), 0) / ts.length
      const recentWins = ts.reduce((total, player) => {
        const pm = matches.filter(m =>
          (m.winner === 'white' || m.winner === 'black') &&
          (m.teamWhite?.includes(player.id) || m.teamBlack?.includes(player.id)),
        ).slice(-5)
        const wins = pm.filter(m => {
          const inW = m.teamWhite?.includes(player.id)
          return (inW && m.winner === 'white') || (!inW && m.winner === 'black')
        }).length
        return total + (pm.length > 0 ? (wins / pm.length) * 100 : 50)
      }, 0) / ts.length
      return { avgWinRate, avgRating, avgMvps, recentForm: recentWins }
    }
    const ws = getTeamStats(match.teamWhite)
    const bs = getTeamStats(match.teamBlack)
    const score = (s) =>
      (s.avgWinRate * 0.35) +
      (s.avgRating * 3 * 0.30) +
      (Math.min(s.avgMvps, 5) * 6 * 0.15) +
      (s.recentForm * 0.20)
    const wScore = score(ws)
    const bScore = score(bs)
    const total = wScore + bScore
    let whitePct = total > 0 ? Math.round((wScore / total) * 100) : 50
    whitePct = Math.max(15, Math.min(85, whitePct))
    return { white: whitePct, black: 100 - whitePct, whiteStats: ws, blackStats: bs }
  }, [stats, matches])

  // ── Historical teammate/duel stats ──
  const historicalDraftLinks = useMemo(() => computeDraftLinks(matches), [matches])

  // ── Auto-balance (improved: best-of-N with greedy seed) ──
  /* Adapter over src/utils/teamBalancer.js. It keeps the signature the rest of
     this hook already calls. */
  const evaluateSplit = useCallback((whiteIds, blackIds) => scoreSplit({
    whiteIds,
    blackIds,
    teamSize,
    scoreOf: getPlayerBalanceScore,
    positionOf,
    probability: calculateTeamProbability({ teamWhite: whiteIds, teamBlack: blackIds }),
  }), [teamSize, getPlayerBalanceScore, positionOf, calculateTeamProbability])

  /* `poolOverride` / `positionsOverride` exist for applyAssistantAction: it
     changes the roster and the positions in the same tick, and React state
     has not caught up by the time the balancer has to run on the new values.
     `undoLabel: null` lets the caller own the undo entry. */
  const suggestBalancedTeams = useCallback((options = {}) => {
    const { constraints, poolOverride, positionsOverride, silent = false } = options
    const size = options.teamSizeOverride || teamSize
    const needed = size * 2
    const undoLabel = 'undoLabel' in options ? options.undoLabel : 'Auto-balance'
    const positionLookup = positionsOverride
      ? (playerId) => positionsOverride[playerId] || ''
      : positionOf
    const basePositions = positionsOverride || matchPositions
    const validIds = new Set(players.map(p => p.id))
    const pool = Array.from(new Set(poolOverride || selectedPlayers)).filter(id => validIds.has(id))

    if (pool.length !== needed) {
      if (!silent) showToast('error', `Selecciona exactamente ${needed} jugadores antes de armar equipos`)
      return
    }
    if (undoLabel) pushUndo(undoLabel)

    const sortedPool = [...pool].sort(
      (a, b) => getPlayerBalanceScore(b) - getPlayerBalanceScore(a) || a.localeCompare(b)
    )

    /* The first candidate is the sorted greedy seed, the rest are random
       shuffles — same 1 + 40 search the hook has always run. */
    let seeded = false
    const seedThenShuffle = (ids) => {
      if (!seeded) { seeded = true; return [...ids] }
      return [...ids].sort(() => Math.random() - 0.5)
    }

    const search = (iterations, shuffle) => pickBestSplit({
      pool: sortedPool,
      pinnedWhite: [],
      pinnedBlack: [],
      teamSize: size,
      scoreOf: getPlayerBalanceScore,
      positionOf: positionLookup,
      probabilityOf: (white, black) =>
        calculateTeamProbability({ teamWhite: white, teamBlack: black }),
      iterations,
      shuffle,
      constraints,
    })

    let best = search(BEST_OF_N_ITERATIONS + 1, seedThenShuffle)
    /* "Mezclar otra vez" has to change something. The full search keeps landing
       on the same best split, so look for the best one among fewer candidates
       until it differs from what is on screen. */
    const onScreen = { white: teamWhite, black: teamBlack }
    if (options.different) {
      const random = ids => [...ids].sort(() => Math.random() - 0.5)
      for (let i = 0; i < 12 && isSameSplit(best, onScreen); i++) best = search(6, random)
    }
    const bestWhiteIds = best.white
    const bestBlackIds = best.black

    const retained = { ...basePositions }
    Object.keys(retained).forEach(pid => {
      if (!bestWhiteIds.includes(pid) && !bestBlackIds.includes(pid)) delete retained[pid]
    })

    // Auto-assign default positions for players without one
    bestWhiteIds.forEach(pid => {
      if (!retained[pid] && playerFrequentPositions[pid]) retained[pid] = playerFrequentPositions[pid]
    })
    bestBlackIds.forEach(pid => {
      if (!retained[pid] && playerFrequentPositions[pid]) retained[pid] = playerFrequentPositions[pid]
    })

    setTeamWhite(bestWhiteIds)
    setTeamBlack(bestBlackIds)
    setMatchPositions(retained)
    setWinner('')

    /* `success` even when a constraint went unmet: the split is valid and
       applied, and only .toast.success / .toast.error have styles. The caveat
       rides in the message. */
    const constraintTag = best.constraintsMet === false ? ' · no se pudo cumplir una restricción' : ''
    if (!silent) showToast('success', `Equipos armados${constraintTag}`)
  }, [
    players, selectedPlayers, teamSize, teamWhite, teamBlack,
    getPlayerBalanceScore, matchPositions, positionOf,
    calculateTeamProbability, playerFrequentPositions, showToast, pushUndo,
  ])

  /* The roster just got complete. With no teams yet, balance them; with teams
     already made, the newcomer takes the spot that is free and nobody else
     moves. */
  armTeamsRef.current = (pool) => {
    if (teamWhite.length === 0 && teamBlack.length === 0) {
      suggestBalancedTeams({
        poolOverride: pool,
        positionsOverride: { ...playerFrequentPositions, ...matchPositions },
        undoLabel: null,
        silent: true,
      })
      return
    }
    const filled = fillVacancies({ pool, white: teamWhite, black: teamBlack, teamSize })
    setTeamWhite(filled.white)
    setTeamBlack(filled.black)
    pool.forEach(autoAssignPosition)
  }

  // ── Live draft insights (teams summary, no swaps) ──
  const liveDraftBase = useMemo(() => {
    const roles = ['Portero', 'Defensa', 'Medio', 'Delantero']
    const assignedCount = teamWhite.length + teamBlack.length
    const unassignedCount = Math.max(selectedPlayers.length - assignedCount, 0)

    const summarizeTeam = (teamIds) => {
      const count = teamIds.length
      const metrics = teamIds.map(pid => {
        const ps = statsById[pid] || {}
        return {
          winRate: Number(ps.winRate) || 50,
          avgRating: parseFloat(ps.avgRating) || 5,
          mvps: Number(ps.mvps) || 0,
          played: Number(ps.played) || 0,
          ties: Number(ps.ties) || 0,
          power: getPlayerBalanceScore(pid),
        }
      })
      const avg = (field, fb = 0) => count === 0 ? fb : metrics.reduce((s, m) => s + m[field], 0) / count

      const coverage = { Portero: 0, Defensa: 0, Medio: 0, Delantero: 0 }
      let withoutPosition = 0
      teamIds.forEach(pid => {
        const pos = matchPositions[pid] || ''
        if (!pos) { withoutPosition += 1; return }
        const g = getPositionGroup(pos)
        if (coverage[g] !== undefined) coverage[g] += 1
      })

      let chemWins = 0, chemGames = 0, knownPairs = 0
      for (let i = 0; i < teamIds.length; i++)
        for (let j = i + 1; j < teamIds.length; j++) {
          const k = [teamIds[i], teamIds[j]].sort().join('__')
          const ps = historicalDraftLinks.teammatePairs[k]
          if (ps?.games) { knownPairs++; chemWins += ps.wins; chemGames += ps.games }
        }

      return {
        count,
        avgWinRate: avg('winRate', 50),
        avgRating: avg('avgRating', 5),
        avgMvps: avg('mvps', 0),
        avgPlayed: avg('played', 0),
        avgTies: avg('ties', 0),
        power: metrics.reduce((s, m) => s + m.power, 0),
        coverage,
        missingRoles: roles.filter(r => coverage[r] === 0),
        withoutPosition,
        chemistry: {
          score: chemGames > 0 ? (chemWins / chemGames) * 100 : 50,
          knownPairs,
          totalPairs: Math.max((count * (count - 1)) / 2, 0),
          games: chemGames,
        },
      }
    }

    const white = summarizeTeam(teamWhite)
    const black = summarizeTeam(teamBlack)
    const probability = calculateTeamProbability({ teamWhite, teamBlack })
    const probabilityGap = Math.abs((probability.white || 50) - (probability.black || 50))
    const totalPower = white.power + black.power
    const powerGap = Math.abs(white.power - black.power)
    const powerGapPct = totalPower > 0 ? (powerGap / totalPower) * 100 : 0
    const rolePenalty = getTeamRolePenalty(teamWhite) + getTeamRolePenalty(teamBlack)
    const completionPct = requiredPlayers > 0 ? Math.min(100, (selectedPlayers.length / requiredPlayers) * 100) : 0
    const assignmentPct = requiredPlayers > 0 ? Math.min(100, (assignedCount / requiredPlayers) * 100) : 0
    const completionFactor = 0.55 + 0.45 * (assignmentPct / 100)
    /* How even the two teams are, and only that. Counting missing positions here
       showed "Desbalanceado" next to a 50%–50% whenever nobody had one; roles
       get their own notice below. */
    const rawScore = 100 - (probabilityGap * 0.95) - (powerGapPct * 0.7)
    const balanceScore = Math.max(0, Math.min(100, Math.round(rawScore * completionFactor)))

    const getBalanceBand = (s) => {
      if (s >= 80) return { label: 'Parejo', tone: 'good' }
      if (s >= 65) return { label: 'Aceptable', tone: 'medium' }
      return { label: 'Desbalanceado', tone: 'bad' }
    }

    const duo = { whiteWins: 0, blackWins: 0, games: 0, knownDuels: 0 }
    teamWhite.forEach(wp => {
      teamBlack.forEach(bp => {
        const wk = `${wp}__${bp}`
        const bk = `${bp}__${wp}`
        const wd = historicalDraftLinks.duelStats[wk]
        const bd = historicalDraftLinks.duelStats[bk]
        const dg = Math.max(wd?.games || 0, bd?.games || 0)
        if (dg > 0) duo.knownDuels += 1
        duo.whiteWins += wd?.wins || 0
        duo.blackWins += bd?.wins || 0
        duo.games += dg
      })
    })
    const duelTotal = duo.whiteWins + duo.blackWins
    const whiteDuelPct = duelTotal > 0 ? (duo.whiteWins / duelTotal) * 100 : 50

    const alerts = []
    if (teamWhite.length === teamSize && white.withoutPosition === 0 && white.missingRoles.includes('Portero'))
      alerts.push({ tone: 'warning', text: 'Equipo blanco sin Portero asignado.' })
    if (teamBlack.length === teamSize && black.withoutPosition === 0 && black.missingRoles.includes('Portero'))
      alerts.push({ tone: 'warning', text: 'Equipo negro sin Portero asignado.' })
    if (teamWhite.length === teamSize && teamBlack.length === teamSize && probabilityGap >= 20)
      alerts.push({ tone: 'danger', text: `Ventaja marcada del equipo ${probability.white > probability.black ? 'blanco' : 'negro'} (${Math.max(probability.white, probability.black)}%).` })
    if (teamWhite.length === teamSize && teamBlack.length === teamSize && balanceScore < 65)
      alerts.push({ tone: 'danger', text: 'Los equipos no están parejos. Prueba con "Mezclar otra vez".' })
    const everyoneHasRole = white.withoutPosition === 0 && black.withoutPosition === 0
    if (everyoneHasRole && Math.max(white.coverage.Portero, black.coverage.Portero) > 1)
      alerts.push({ tone: 'warning', text: 'Un equipo tiene más de un portero. Revisa las posiciones.' })

    return {
      white, black, probability, probabilityGap, powerGapPct, rolePenalty,
      balanceScore, balanceBand: getBalanceBand(balanceScore),
      completionPct, assignmentPct, assignedCount, unassignedCount,
      duelStats: { knownDuels: duo.knownDuels, games: duo.games, whitePct: whiteDuelPct },
      alerts,
    }
  }, [
    teamWhite, teamBlack, selectedPlayers, teamSize, requiredPlayers,
    statsById, matchPositions, getPlayerBalanceScore, getTeamRolePenalty,
    historicalDraftLinks, calculateTeamProbability,
  ])

  // ── Swap suggestions (separated for performance) ──
  const swapSuggestions = useMemo(() => {
    if (teamWhite.length !== teamSize || teamBlack.length !== teamSize) return []

    const baseline = evaluateSplit(teamWhite, teamBlack)
    const suggestions = []
    teamWhite.forEach(wOut => {
      teamBlack.forEach(bOut => {
        const nw = teamWhite.map(id => (id === wOut ? bOut : id))
        const nb = teamBlack.map(id => (id === bOut ? wOut : id))
        const candidate = evaluateSplit(nw, nb)
        const improvement = candidate - baseline
        if (improvement > 0.5) {
          const prob = calculateTeamProbability({ teamWhite: nw, teamBlack: nb })
          suggestions.push({
            whiteOut: wOut, blackOut: bOut, improvement,
            nextBalance: Math.max(0, Math.min(100, Math.round(candidate))),
            nextWhiteProb: prob.white || 50, nextBlackProb: prob.black || 50,
          })
        }
      })
    })
    suggestions.sort((a, b) => b.improvement - a.improvement || b.nextBalance - a.nextBalance)
    return suggestions.slice(0, 3)
  }, [teamWhite, teamBlack, teamSize, evaluateSplit, calculateTeamProbability])

  const liveDraftInsights = useMemo(() => ({
    ...liveDraftBase,
    swapSuggestions,
  }), [liveDraftBase, swapSuggestions])

  // ── Apply swap ──
  const applySwapSuggestion = useCallback((whiteOut, blackOut) => {
    setTeamWhite(c => c.map(id => (id === whiteOut ? blackOut : id)))
    setTeamBlack(c => c.map(id => (id === blackOut ? whiteOut : id)))
    setWinner('')
    showToast('success', `Cambio aplicado: ${getPlayerName(whiteOut)} ↔ ${getPlayerName(blackOut)}`)
  }, [getPlayerName, showToast])

  /* Applies one validated assistant action. It lives in the hook rather than
     exporting pushUndo to a component: the hook stays the owner of its own
     undo history. */
  const applyAssistantAction = useCallback((accion) => {
    if (!accion) return { ok: false, reason: 'La propuesta no trae cambios que aplicar.' }

    if (accion.tipo === 'aplicarSwap') {
      if (!accion.swap?.blanco || !accion.swap?.negro) {
        return { ok: false, reason: 'El intercambio propuesto está incompleto.' }
      }
      pushUndo('Asistente')
      applySwapSuggestion(accion.swap.blanco, accion.swap.negro)
      return { ok: true }
    }

    const nextPool = [
      ...selectedPlayers.filter(id => !accion.excluir.includes(id)),
      ...accion.incluir.filter(id => !selectedPlayers.includes(id)),
    ]
    if (nextPool.length !== requiredPlayers) {
      return {
        ok: false,
        reason: `Con esos cambios quedan ${nextPool.length} jugadores y el formato pide ${requiredPlayers}.`,
      }
    }

    const nextPositions = {}
    for (const [id, position] of Object.entries(matchPositions)) {
      if (nextPool.includes(id)) nextPositions[id] = position
    }
    for (const [id, position] of Object.entries(accion.posiciones || {})) {
      if (nextPool.includes(id)) nextPositions[id] = position
    }

    pushUndo('Asistente')
    setSelectedPlayers(nextPool)
    setMatchPositions(nextPositions)
    suggestBalancedTeams({
      constraints: accion,
      poolOverride: nextPool,
      positionsOverride: nextPositions,
      undoLabel: null,
    })
    return { ok: true }
  }, [
    selectedPlayers, requiredPlayers, matchPositions,
    pushUndo, applySwapSuggestion, suggestBalancedTeams,
  ])

  // ── TV Board ──
  const inferPositionFromBoard = useCallback((x, y, team) => {
    const safeY = clamp(y, 0, 100)
    if (team === 'white') {
      if (x <= 14) return 'portero'
      if (x <= 27) {
        if (safeY < 35) return 'lateral_izq'
        if (safeY > 65) return 'lateral_der'
        return 'cierre'
      }
      if (x <= 40) { return (safeY < 38 || safeY > 62) ? 'medio' : 'pivote' }
      return 'delantero'
    }
    if (x >= 86) return 'portero'
    if (x >= 73) {
      if (safeY < 35) return 'lateral_izq'
      if (safeY > 65) return 'lateral_der'
      return 'cierre'
    }
    if (x >= 60) { return (safeY < 38 || safeY > 62) ? 'medio' : 'pivote' }
    return 'delantero'
  }, [])

  const ensureTvBoardLayout = useCallback((baseLayout = {}) => {
    const next = {}
    const getLine = (pos) => {
      if (pos === 'portero') return 'gk'
      if (pos === 'cierre' || pos === 'lateral_izq' || pos === 'lateral_der') return 'def'
      if (pos === 'delantero') return 'att'
      return 'mid'
    }
    const lineX = {
      white: { gk: 9, def: 22, mid: 34, att: 44 },
      black: { gk: 91, def: 78, mid: 66, att: 56 },
    }
    const build = (ids, team) => {
      const lines = { gk: [], def: [], mid: [], att: [] }
      ids.forEach(pid => lines[getLine(matchPositions[pid] || '')].push(pid))
      const minX = team === 'white' ? 4 : 52
      const maxX = team === 'white' ? 48 : 96
      ;['gk', 'def', 'mid', 'att'].forEach(line => {
        lines[line].forEach((pid, idx) => {
          const existing = baseLayout[pid]
          if (existing) { next[pid] = { x: clamp(existing.x, minX, maxX), y: clamp(existing.y, 6, 94) }; return }
          const total = lines[line].length
          const y = total <= 1 ? 50 : ((idx + 1) / (total + 1)) * 100
          next[pid] = { x: lineX[team][line], y: clamp(y, 8, 92) }
        })
      })
    }
    build(teamWhite, 'white')
    build(teamBlack, 'black')
    return next
  }, [teamWhite, teamBlack, matchPositions])

  const getTvPlayerTeam = useCallback((pid) => {
    if (teamWhite.includes(pid)) return 'white'
    if (teamBlack.includes(pid)) return 'black'
    return ''
  }, [teamWhite, teamBlack])

  const moveTvPlayerToPitch = useCallback((pid, pitchX, pitchY) => {
    const team = getTvPlayerTeam(pid)
    if (!team) return false
    const sx = clamp(pitchX, 2, 98)
    const sy = clamp(pitchY, 4, 96)
    const gx = team === 'white' ? clamp(sx, 4, 48) : clamp(sx, 52, 96)
    setTvBoardLayout(prev => ({ ...prev, [pid]: { x: gx, y: sy } }))
    const nextPos = inferPositionFromBoard(gx, sy, team)
    setMatchPositions(prev => (prev[pid] === nextPos ? prev : { ...prev, [pid]: nextPos }))
    return true
  }, [getTvPlayerTeam, inferPositionFromBoard])

  const updateTvPlayerByPoint = useCallback((pid, clientX, clientY, offX = 0, offY = 0) => {
    const rect = tvPitchRef.current?.getBoundingClientRect()
    if (!rect) return false
    const px = ((clientX - offX - rect.left) / rect.width) * 100
    const py = ((clientY - offY - rect.top) / rect.height) * 100
    return moveTvPlayerToPitch(pid, px, py)
  }, [moveTvPlayerToPitch])

  const finishTvPointerDrag = useCallback((event = null, options = {}) => {
    const { commit = true } = options
    const ds = tvPointerDragRef.current
    if (!ds.playerId) return
    if (event && ds.pointerId !== null && ds.pointerId !== event.pointerId) return
    if (commit && event && ds.dragStarted) updateTvPlayerByPoint(ds.playerId, event.clientX, event.clientY, ds.offsetX, ds.offsetY)
    if (ds.releaseTarget?.hasPointerCapture?.(ds.pointerId)) ds.releaseTarget.releasePointerCapture(ds.pointerId)
    if (ds.dragStarted) { tvLastDragAtRef.current = Date.now(); setWinner('') }
    tvPointerDragRef.current = { ...EMPTY_POINTER_STATE }
    setDraggingTvPlayerId('')
    setTvDragTeam('')
  }, [updateTvPlayerByPoint])

  const handleTvPointerDown = useCallback((event, pid) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const team = getTvPlayerTeam(pid)
    if (!team) return
    event.preventDefault()
    event.stopPropagation()
    const r = event.currentTarget.getBoundingClientRect()
    tvPointerDragRef.current = {
      playerId: pid, pointerId: event.pointerId,
      offsetX: event.clientX - (r.left + r.width / 2),
      offsetY: event.clientY - (r.top + r.height / 2),
      startClientX: event.clientX, startClientY: event.clientY,
      dragStarted: false, releaseTarget: event.currentTarget,
    }
    setSelectedTvPlayerId(pid)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }, [getTvPlayerTeam])

  const handleTvPitchPointerDown = useCallback((event) => {
    if (!selectedTvPlayerId) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (event.target.closest('.tv-player-chip')) return
    event.preventDefault()
    const moved = updateTvPlayerByPoint(selectedTvPlayerId, event.clientX, event.clientY)
    if (moved) { setWinner(''); tvLastDragAtRef.current = Date.now() }
  }, [selectedTvPlayerId, updateTvPlayerByPoint])

  const openTvBoard = useCallback(async () => {
    setTvBoardLayout(prev => ensureTvBoardLayout(prev))
    setShowTvBoard(true)
    try { if (!document.fullscreenElement && document.documentElement?.requestFullscreen) await document.documentElement.requestFullscreen() } catch { /* */ }
  }, [ensureTvBoardLayout])

  const closeTvBoard = useCallback(async () => {
    setShowTvBoard(false)
    setDraggingTvPlayerId('')
    setTvDragTeam('')
    setSelectedTvPlayerId('')
    tvPointerDragRef.current = { ...EMPTY_POINTER_STATE }
    try { if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen() } catch { /* */ }
  }, [])

  const resetTvBoardLayout = useCallback(() => {
    setTvBoardLayout(ensureTvBoardLayout({}))
  }, [ensureTvBoardLayout])

  const handleTvOverlayClick = useCallback(() => {
    if (tvPointerDragRef.current.playerId) return
    if (Date.now() - tvLastDragAtRef.current < 220) return
    closeTvBoard()
  }, [closeTvBoard])

  // TV pointer move/up effect
  useEffect(() => {
    if (!showTvBoard) return undefined
    const DRAG_DIST = 5
    const onMove = event => {
      const ds = tvPointerDragRef.current
      if (!ds.playerId) return
      if (ds.pointerId !== null && ds.pointerId !== event.pointerId) return
      if (!ds.dragStarted) {
        const d = Math.hypot(event.clientX - ds.startClientX, event.clientY - ds.startClientY)
        if (d < DRAG_DIST) return
        ds.dragStarted = true
        tvPointerDragRef.current = { ...ds }
        setDraggingTvPlayerId(ds.playerId)
        setTvDragTeam(getTvPlayerTeam(ds.playerId))
      }
      event.preventDefault()
      updateTvPlayerByPoint(ds.playerId, event.clientX, event.clientY, ds.offsetX, ds.offsetY)
    }
    const onUp = event => {
      const ds = tvPointerDragRef.current
      if (!ds.playerId) return
      if (ds.pointerId !== null && ds.pointerId !== event.pointerId) return
      if (!ds.dragStarted) { setSelectedTvPlayerId(ds.playerId); finishTvPointerDrag(event, { commit: false }); return }
      finishTvPointerDrag(event, { commit: true })
    }
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp) }
  }, [showTvBoard, finishTvPointerDrag, getTvPlayerTeam, updateTvPlayerByPoint])

  const tvBoardPlayers = useMemo(() => {
    const base = ensureTvBoardLayout(tvBoardLayout)
    const wPlayers = teamWhite.map(pid => ({ playerId: pid, team: 'white', x: base[pid]?.x ?? 20, y: base[pid]?.y ?? 50, position: matchPositions[pid] || '' }))
    const bPlayers = teamBlack.map(pid => ({ playerId: pid, team: 'black', x: base[pid]?.x ?? 80, y: base[pid]?.y ?? 50, position: matchPositions[pid] || '' }))
    return [...wPlayers, ...bPlayers]
  }, [ensureTvBoardLayout, tvBoardLayout, teamWhite, teamBlack, matchPositions])

  // ── Save match (with loading state + error handling) ──
  const handleAddMatch = useCallback(async () => {
    if (!matchDate) { showToast('error', 'Completa la fecha del partido'); return }
    if (selectedPlayers.length !== requiredPlayers) { showToast('error', `Debes seleccionar ${requiredPlayers} jugadores para un partido ${teamSize} vs ${teamSize}`); return }
    if (teamWhite.length !== teamSize || teamBlack.length !== teamSize) { showToast('error', `Cada equipo debe tener exactamente ${teamSize} jugadores`); return }

    const selectedSet = new Set(selectedPlayers)
    const assigned = [...teamWhite, ...teamBlack]
    const assignedSet = new Set(assigned)
    if (assignedSet.size !== requiredPlayers || !assigned.every(pid => selectedSet.has(pid))) {
      showToast('error', 'Los equipos deben incluir a todos los jugadores seleccionados sin repetir'); return
    }

    const nScoreW = scoreWhite === '' ? null : Number(scoreWhite)
    const nScoreB = scoreBlack === '' ? null : Number(scoreBlack)
    const hasScore = nScoreW !== null || nScoreB !== null
    if (hasScore && (nScoreW === null || nScoreB === null)) { showToast('error', 'Si registras marcador, completa ambos goles'); return }
    if (hasScore) {
      const invalid = !Number.isInteger(nScoreW) || !Number.isInteger(nScoreB) || nScoreW < 0 || nScoreB < 0 || nScoreW > 30 || nScoreB > 30
      if (invalid) { showToast('error', 'Marcador inválido. Usa enteros entre 0 y 30'); return }
    }

    const winnerByScore = hasScore ? (nScoreW === nScoreB ? 'tie' : nScoreW > nScoreB ? 'white' : 'black') : ''
    if (winner && winnerByScore && winner !== winnerByScore) { showToast('error', 'El ganador no coincide con el marcador registrado'); return }
    const resolvedWinner = winnerByScore || winner

    const kickoff = getMatchStartDate({ date: matchDate, time: matchTime })
    const matchData = {
      date: matchDate, time: matchTime || '', venue: matchVenue,
      // Lets the security rules check the start time without trusting the
      // browser's clock.
      kickoffAt: kickoff ? Timestamp.fromDate(kickoff) : null,
      matchFormat, teamSize,
      playerPool: [...selectedPlayers],
      teamWhite: [...teamWhite], teamBlack: [...teamBlack],
      positions: { ...matchPositions },
      scoreWhite: hasScore ? nScoreW : null, scoreBlack: hasScore ? nScoreB : null,
      winner: resolvedWinner,
      // Editing must not reopen ratings an admin already closed
      ratingsOpen: matches.find(m => m.id === editingMatchId)?.ratingsOpen !== false,
    }

    setSaving(true)
    try {
      if (editingMatchId) {
        const prevMatch = matches.find(m => m.id === editingMatchId)
        await updateDoc(doc(db, 'matches', editingMatchId), matchData)
        await logActivity('match_edit', { matchId: editingMatchId, before: prevMatch, after: matchData })
      } else {
        const newMatchId = Date.now().toString()
        await setDoc(doc(db, 'matches', newMatchId), matchData)
        await logActivity('match_create', { matchId: newMatchId, matchDate: matchData.date, venue: matchData.venue })
      }
      resetMatchForm()
      return true
    } catch (error) {
      console.error('Error saving match:', error)
      showToast('error', 'Error al guardar el partido. Intenta de nuevo.')
      return false
    } finally {
      setSaving(false)
    }
  }, [
    matchDate, matchTime, matchVenue, matchFormat, teamSize,
    selectedPlayers, requiredPlayers, teamWhite, teamBlack,
    matchPositions, scoreWhite, scoreBlack, winner,
    editingMatchId,
    matches, showToast, logActivity,
  ])

  // ── Reset form ──
  const resetMatchForm = useCallback(() => {
    setShowTvBoard(false)
    setTvBoardLayout({})
    setDraggingTvPlayerId('')
    setTvDragTeam('')
    setMatchDate('')
    setMatchTime('')
    setMatchVenue('LUKTO')
    setMatchFormat(DEFAULT_MATCH_FORMAT)
    setSelectedPlayers([])
    setScoreWhite('')
    setScoreBlack('')
    setTeamWhite([])
    setTeamBlack([])
    setMatchPositions({})
    setWinner('')
    setEditingMatchId(null)
    setPoolSearch('')
    setUndoEntry(null)
    // A pending autosave would bring the saved match back as a draft
    clearTimeout(draftTimerRef.current)
    try { localStorage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
  }, [])

  /* "+Partido" always starts over, filled in from the last match: next usual
     date, same place, same people, teams already balanced. Whatever was in the
     builder is not lost — real work is stashed as a recoverable draft, and a
     draft that was already waiting stays waiting. */
  const startNewMatch = useCallback(() => {
    const current = stateRef.current
    const worthKeeping = !editingMatchId && !formIsUntouched && current.selectedPlayers.length > 0

    const stash = worthKeeping
      ? {
          savedAt: Date.now(),
          matchDate, matchTime, matchVenue,
          matchFormat: current.matchFormat,
          selectedPlayers: current.selectedPlayers,
          teamWhite: current.teamWhite,
          teamBlack: current.teamBlack,
          matchPositions: current.matchPositions,
          scoreWhite: current.scoreWhite,
          scoreBlack: current.scoreBlack,
          winner: current.winner,
        }
      : restorableDraft

    resetMatchForm()

    if (stash) {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(stash)) } catch { /* ignore */ }
    }
    setRestorableDraft(stash || null)

    setPrefillCount(n => n + 1)
    if (suggestedSchedule) {
      setMatchDate(suggestedSchedule.date)
      setMatchTime(suggestedSchedule.time)
    }
    if (lastConvocatoria) {
      const size = getFormatTeamSize(lastConvocatoria.format)
      const pool = lastConvocatoria.playerIds.slice(0, size * 2)
      if (lastConvocatoria.venue) setMatchVenue(lastConvocatoria.venue)
      setMatchFormat(lastConvocatoria.format)
      setSelectedPlayers(pool)
      suggestBalancedTeams({
        poolOverride: pool,
        positionsOverride: playerFrequentPositions,
        teamSizeOverride: size,
        undoLabel: null,
        silent: true,
      })
    }
  }, [
    editingMatchId, formIsUntouched, matchDate, matchTime, matchVenue, restorableDraft,
    suggestedSchedule, lastConvocatoria, playerFrequentPositions,
    resetMatchForm, suggestBalancedTeams,
  ])

  // ── Open edit match ──
  const openEditMatch = useCallback((match) => {
    const inferredTeamSize = Number(match.teamSize) || Math.max(match.teamWhite?.length || 0, match.teamBlack?.length || 0, 6)
    const nextFormat = match.matchFormat || getFormatForTeamSize(inferredTeamSize)
    const nextTeamSize = getFormatTeamSize(nextFormat)
    const nextRequired = nextTeamSize * 2
    const matchPool = Array.from(new Set([...(match.playerPool || []), ...(match.teamWhite || []), ...(match.teamBlack || [])]))
    const normalized = matchPool.slice(0, nextRequired)
    const allowed = new Set(normalized)

    setMatchDate(match.date)
    setMatchTime(match.time || '')
    setMatchVenue(match.venue)
    setMatchFormat(nextFormat)
    setSelectedPlayers(normalized)
    setScoreWhite(match.scoreWhite === null || match.scoreWhite === undefined ? '' : String(match.scoreWhite))
    setScoreBlack(match.scoreBlack === null || match.scoreBlack === undefined ? '' : String(match.scoreBlack))
    setTeamWhite([...(match.teamWhite || [])].filter(id => allowed.has(id)).slice(0, nextTeamSize))
    setTeamBlack([...(match.teamBlack || [])].filter(id => allowed.has(id)).slice(0, nextTeamSize))
    setMatchPositions(() => {
      const n = {}
      Object.entries(match.positions || {}).forEach(([pid, pos]) => { if (allowed.has(pid)) n[pid] = pos })
      return n
    })
    setWinner(match.winner || '')
    setEditingMatchId(match.id)
    setPoolSearch('')
  }, [])

  return {
    // Constants
    POSITION_OPTIONS,
    MATCH_FORMAT_OPTIONS,
    getPositionLabel,

    // Form state
    matchDate, setMatchDate,
    matchTime, setMatchTime,
    matchVenue, setMatchVenue,
    matchFormat,
    selectedPlayers,
    scoreWhite, setScoreWhite,
    scoreBlack, setScoreBlack,
    teamWhite, teamBlack,
    matchPositions, setMatchPositions,
    winner, setWinner,
    editingMatchId,
    formIsUntouched,
    saving,

    // Pool search
    poolSearch, setPoolSearch,
    filteredPoolPlayers,

    // Derived
    teamSize, requiredPlayers,

    // Handlers
    handleMatchFormatChange,
    handlePoolPlayerToggle,
    handlePlayerToggle,
    movePlayer,
    clearSelectedPlayers,
    clearCurrentTeams,
    swapTeamColors,

    // Undo (one level)
    undoLabel: undoEntry?.label || '',
    undoLastAction,

    // Draft recovery
    restorableDraft,
    restoreDraft,
    discardDraft,

    // Shortcuts
    lastConvocatoria,
    applyLastConvocatoria,

    // Strength model (same one the balancer uses)
    playerPowerMap,
    suggestBalancedTeams,
    applyAssistantAction,
    applySwapSuggestion,
    handleAddMatch,
    resetMatchForm,
    startNewMatch,
    openEditMatch,

    // Insights
    liveDraftInsights,

    // Presets
    loadPresets,
    savePreset,
    createPlayer,
    creatingPlayer,
    applyPreset,
    deletePreset,

    // TV Board
    showTvBoard,
    tvPitchRef,
    tvBoardPlayers,
    draggingTvPlayerId,
    tvDragTeam,
    selectedTvPlayerId,
    setSelectedTvPlayerId,
    openTvBoard,
    closeTvBoard,
    resetTvBoardLayout,
    handleTvPointerDown,
    handleTvPitchPointerDown,
    handleTvOverlayClick,

    // Shared utils (for App.jsx positionAnalytics etc.)
    calculateTeamProbability,
    getPositionGroup,
  }
}
