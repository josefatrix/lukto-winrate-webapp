/**
 * LUKTO Stats - Main App Component
 * Premium version with Apple-style interactions
 */
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useApp, SUPER_ADMIN_EMAIL } from './contexts'
import { useStats, useMatchBuilder, useAiAssistant } from './hooks'
import { doc, setDoc, collection, writeBatch, updateDoc, getDoc, query, where, getDocs, serverTimestamp } from 'firebase/firestore'
import { db } from './firebase'
import confetti from 'canvas-confetti'

// Import components
import { Header, BottomNav } from './components/layout'
import { StatsTab, MatchesTab, MatchBuilderTab, ProfileTab } from './components/tabs'
import { winnerFromScore } from './utils/matchResult'
import { getPositionGroup, isMatchPlayed } from './utils/matchConstants'
import {
  formatDate,
  getRatingClass,
  getWinRateClass,
} from './utils/ranks'
import { AdminLoginModal, PendingUserModal } from './components/modals'
import { AvatarImage, AppIcon, AssistantSheet, FloatingActionButton, SkeletonTable, SkeletonMatchesList, PendingRatingsNotification, PlayerProfileModal } from './components/common'
import { buildStatsFacts } from './utils/assistantFacts'

// ============ PENDING USER CARD ============

function PendingUserCard({ pending, players, linkingUser, onLink, onDelete }) {
  const [selectedPlayer, setSelectedPlayer] = useState('')

  const handleLink = () => {
    if (selectedPlayer && selectedPlayer !== '') {
      onLink(pending.odedBy, selectedPlayer)
    }
  }

  return (
    <div className={`user-link-card pending ${linkingUser === pending.odedBy ? 'linking' : ''}`}>
      <div className="user-link-info">
        <img
          src={pending.userPhoto || pending.odedByPhoto}
          alt=""
          className="user-link-avatar"
        />
        <div>
          <div className="user-link-name">{pending.userName || pending.odedByName}</div>
          <div className="user-link-email">{pending.userEmail || pending.odedByEmail}</div>
        </div>
      </div>
      <div className="user-link-action">
        {linkingUser === pending.odedBy ? (
          <span className="linking-text">Vinculando...</span>
        ) : (
          <>
            <select
              className="player-select-dropdown"
              value={selectedPlayer}
              onChange={e => setSelectedPlayer(e.target.value)}
            >
              <option value="">Selecciona...</option>
              {players.map(player => (
                <option key={player.id} value={player.id}>
                  {player.name}
                </option>
              ))}
            </select>
            <button className="link-btn" onClick={handleLink}>
              <AppIcon name="check" size={14} />
            </button>
            <button 
              className="delete-user-btn" 
              onClick={() => onDelete(pending.odedBy, pending.userName || pending.userEmail)}
              title="Eliminar cuenta"
            >
              <AppIcon name="trash" size={14} />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

// ============ MAIN APP COMPONENT ============

function App() {
  const {
    // Data
    players,
    matches,
    ratings,
    dataLoaded,
    // Auth
    user,
    userPlayer,
    userLinks,
    pendingUsers,
    userLinksLoaded,
    // Admin
    isAdmin,
    setIsAdmin,
    adminEmails,
    setAdminEmails,
    blockedUsers,
    setBlockedUsers,
    ratingRestrictions,
    // Settings
    darkMode,
    leagueSettings,
    setLeagueSettings,
    activityLogs,
    // UI
    activeTab,
    setActiveTab,
    toast,
    showToast,
    timeFilter,
    setTimeFilter,
    // Utils
    getPlayerName,
    getPlayerPhoto,
    logActivity,
    confettiTriggered,
    handleLogout,
  } = useApp()

  // Stats hook
  const { stats, filteredStats, getFilteredMatches, rankingMovers, getPlayerOfMonth, getMonthlyWinners, getPlayerOfWeek, getWeeklyWinners } = useStats()

  // Match builder hook
  const matchBuilder = useMatchBuilder({ showToast, logActivity })

  // Local state
  const [showLoginModal, setShowLoginModal] = useState(false)
  const [showRatingModal, setShowRatingModal] = useState(false)
  const [selectedMatch, setSelectedMatch] = useState(null)
  const [currentRatings, setCurrentRatings] = useState({})
  const [ratingInputs, setRatingInputs] = useState({})
  const [ratingSuccess, setRatingSuccess] = useState(false)
  const [showPlayerProfile, setShowPlayerProfile] = useState(false)
  const [selectedPlayerProfile, setSelectedPlayerProfile] = useState(null)
  const [showPlayerModal, setShowPlayerModal] = useState(false)
  const [newPlayerName, setNewPlayerName] = useState('')
  const [newPlayerAliases, setNewPlayerAliases] = useState('')
  const [editingPlayerId, setEditingPlayerId] = useState(null)
  const [linkingUser, setLinkingUser] = useState(null)
  const [newAdminEmail, setNewAdminEmail] = useState('')
  const [moderationUserId, setModerationUserId] = useState('')
  const [ratingBlockUserId, setRatingBlockUserId] = useState('')
  const [ratingBlockMatchId, setRatingBlockMatchId] = useState('')
  const [allRatingsSearch, setAllRatingsSearch] = useState('')
  const [showGlobalSearch, setShowGlobalSearch] = useState(false)
  const [globalSearchQuery, setGlobalSearchQuery] = useState('')
  const globalSearchInputRef = useRef(null)
  const globalSearchPreviousFocusRef = useRef(null)
  const [confirmDialog, setConfirmDialog] = useState({
    open: false,
    title: '',
    message: '',
    confirmText: 'Confirmar',
    cancelText: 'Cancelar',
    tone: 'danger',
    resolve: null,
  })

  // Analytics state
  const [h2hPlayer1, setH2hPlayer1] = useState(null)
  const [h2hPlayer2, setH2hPlayer2] = useState(null)
  const [analyticsView, setAnalyticsView] = useState(() => {
    try {
      const saved = localStorage.getItem('lukto_analytics_view')
      return ['teams', 'roles', 'records', 'progress', 'compare'].includes(saved) ? saved : 'teams'
    } catch {
      return 'teams'
    }
  })
  const [progressRoleFilter, setProgressRoleFilter] = useState('all')

  // Notifications
  const [notificationPermission, setNotificationPermission] = useState(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission
    }
    return 'denied'
  })

  useEffect(() => {
    if (!showGlobalSearch) return
    globalSearchPreviousFocusRef.current = document.activeElement
    const id = setTimeout(() => {
      globalSearchInputRef.current?.focus()
    }, 10)
    return () => {
      clearTimeout(id)
      globalSearchPreviousFocusRef.current?.focus?.()
    }
  }, [showGlobalSearch])

  useEffect(() => {
    try {
      localStorage.setItem('lukto_analytics_view', analyticsView)
    } catch {
      /* Ignore */
    }
  }, [analyticsView])

  useEffect(() => {
    if (!isAdmin && ['dashboard', 'new', 'players', 'users', 'tools', 'allRatings'].includes(activeTab)) {
      setActiveTab('stats')
    }
  }, [isAdmin, activeTab, setActiveTab])

  useEffect(() => {
    const handleKeyDown = (event) => {
      const isCmdK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'
      if (isCmdK) {
        event.preventDefault()
        setShowGlobalSearch(true)
      }
      if (event.key === 'Escape') {
        setShowGlobalSearch(false)
        setGlobalSearchQuery('')
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  const askConfirmation = useCallback(({
    title = 'Confirmar acción',
    message = '¿Deseas continuar?',
    confirmText = 'Confirmar',
    cancelText = 'Cancelar',
    tone = 'danger',
  } = {}) => {
    return new Promise(resolve => {
      setConfirmDialog({
        open: true,
        title,
        message,
        confirmText,
        cancelText,
        tone,
        resolve,
      })
    })
  }, [])

  const resolveConfirmation = useCallback((accepted) => {
    setConfirmDialog(current => {
      if (typeof current.resolve === 'function') {
        current.resolve(accepted)
      }
      return {
        open: false,
        title: '',
        message: '',
        confirmText: 'Confirmar',
        cancelText: 'Cancelar',
        tone: 'danger',
        resolve: null,
      }
    })
  }, [])

  // ============ CONSTANTS ============

  const LOG_TYPE_LABELS = {
    match_create: 'Partido creado',
    match_update: 'Partido editado',
    match_delete: 'Partido eliminado',
    match_reopen: 'Ganador eliminado',
    match_result: 'Resultado guardado',
    match_toggle_ratings: 'Calificaciones toggled',
    rating_submit: 'Calificaciones enviadas',
    rating_delete: 'Calificaciones eliminadas',
    rating_delete_bulk: 'Calificaciones borradas (bulk)',
    prediction_submit: 'Predicción enviada',
    prediction_delete: 'Predicciones eliminadas',
    player_create: 'Jugador creado',
    player_update: 'Jugador editado',
    player_delete: 'Jugador eliminado',
    user_link: 'Usuario vinculado',
    user_unlink: 'Usuario desvinculado',
    user_delete: 'Usuario eliminado',
    admin_add: 'Admin agregado',
    admin_remove: 'Admin eliminado',
    lukcoins_adjust: 'LC ajustados',
    lukcoins_reset: 'LC ajuste reiniciado',
    rating_block: 'Calificación bloqueada',
    rating_unblock: 'Calificación desbloqueada',
    announcement_create: 'Anuncio publicado',
    announcement_delete: 'Anuncio eliminado',
    export: 'Exportación de datos',
  }

  // ============ CALCULATED VALUES ============

  const displayStats = timeFilter === 'all' ? stats : filteredStats

  // ============ ASISTENTE DE ESTADÍSTICAS ============

  const [statsAssistantOpen, setStatsAssistantOpen] = useState(false)

  /* Los hechos se arman en cada pregunta, no una vez: el usuario puede cambiar
     el filtro de periodo con la hoja abierta. `matches` va filtrado por
     periodo y el histórico completo aparte, para que la racha siga siendo de
     siempre sin que el resto del bloque se salga del periodo. */
  const buildStatsAssistantFacts = useCallback(
    () =>
      buildStatsFacts({
        players,
        displayStats,
        matches: timeFilter === 'all' ? matches : getFilteredMatches,
        allMatches: matches,
        ratings,
        timeFilter,
        userPlayerId: userPlayer,
      }),
    [players, displayStats, matches, getFilteredMatches, ratings, timeFilter, userPlayer]
  )

  const statsAssistant = useAiAssistant({ mode: 'stats', buildFacts: buildStatsAssistantFacts })
  const statsById = useMemo(
    () => Object.fromEntries((stats || []).map(playerStats => [playerStats.id, playerStats])),
    [stats]
  )

  const positionAnalytics = useMemo(() => {
    const byPlayer = {}
    const byPosition = {}

    const getMatchMvpId = (match) => {
      const allPlayers = [...(match.teamWhite || []), ...(match.teamBlack || [])]
      let mvpId = null
      let mvpRating = -1
      allPlayers.forEach(pid => {
        const pRatings = (ratings?.[pid] || []).filter(r => r.matchId === match.id)
        if (pRatings.length > 0) {
          const avg = pRatings.reduce((s, r) => s + r.score, 0) / pRatings.length
          if (avg > mvpRating) {
            mvpRating = avg
            mvpId = pid
          }
        }
      })
      return mvpId
    }

    matches.forEach(match => {
      const positions = match.positions || {}
      const mvpId = getMatchMvpId(match)
      const decided = match.winner === 'white' || match.winner === 'black'
      const tied = match.winner === 'tie'

      const allPlayers = [...(match.teamWhite || []), ...(match.teamBlack || [])]
      allPlayers.forEach(playerId => {
        const pos = positions[playerId] || ''
        const group = getPositionGroup(pos)

        if (!byPlayer[playerId]) {
          byPlayer[playerId] = {}
        }
        if (!byPlayer[playerId][group]) {
          byPlayer[playerId][group] = {
            played: 0,
            wins: 0,
            losses: 0,
            ties: 0,
            mvps: 0,
            ratingSum: 0,
            ratingCount: 0,
          }
        }

        const entry = byPlayer[playerId][group]
        entry.played += 1
        if (decided) {
          const inWhite = match.teamWhite?.includes(playerId)
          const won = (inWhite && match.winner === 'white') || (!inWhite && match.winner === 'black')
          if (won) entry.wins += 1
          else entry.losses += 1
        } else if (tied) {
          entry.ties += 1
        }

        if (mvpId === playerId) entry.mvps += 1

        const myRatings = (ratings?.[playerId] || []).filter(r => r.matchId === match.id)
        if (myRatings.length > 0) {
          const avg = myRatings.reduce((s, r) => s + r.score, 0) / myRatings.length
          entry.ratingSum += avg
          entry.ratingCount += 1
        }
      })
    })

    Object.entries(byPlayer).forEach(([playerId, roles]) => {
      Object.entries(roles).forEach(([group, entry]) => {
        if (!byPosition[group]) byPosition[group] = []
        const avgRating = entry.ratingCount > 0 ? entry.ratingSum / entry.ratingCount : null
        const winRate = entry.played > 0
          ? ((entry.wins + 0.5 * entry.ties) / entry.played) * 100
          : 0
        const score = (avgRating ? avgRating * 10 : 50) * 0.5 + winRate * 0.5
        byPosition[group].push({
          playerId,
          played: entry.played,
          wins: entry.wins,
          losses: entry.losses,
          ties: entry.ties,
          mvps: entry.mvps,
          avgRating: avgRating ? avgRating.toFixed(1) : null,
          winRate: Math.round(winRate),
          score,
        })
      })
    })

    Object.values(byPosition).forEach(list => {
      list.sort((a, b) => b.score - a.score || b.winRate - a.winRate || b.played - a.played)
    })

    return { byPlayer, byPosition }
  }, [matches, ratings, getPositionGroup])

  const roleRatingRankings = useMemo(() => {
    const rankings = {}
    Object.entries(positionAnalytics.byPosition || {}).forEach(([role, list]) => {
      rankings[role] = (list || [])
        .filter(entry => entry.avgRating)
        .sort((a, b) => parseFloat(b.avgRating) - parseFloat(a.avgRating) || b.played - a.played)
        .map(entry => ({
          playerId: entry.playerId,
          avgRating: entry.avgRating,
          played: entry.played,
          winRate: entry.winRate,
        }))
    })
    return { rankings }
  }, [positionAnalytics])

  const historicalRecords = useMemo(() => {
    const minGames = 5
    const records = []
    if (!stats || stats.length === 0) return records

    const getLeaders = (items, getValue, filterFn = null) => {
      const list = filterFn ? items.filter(filterFn) : items
      if (!list.length) return null
      const maxVal = Math.max(...list.map(getValue))
      if (!isFinite(maxVal)) return null
      const leaders = list.filter(item => getValue(item) === maxVal)
      return { maxVal, leaders }
    }

    const mostWins = getLeaders(stats, s => s.wins || 0)
    const mostMvps = getLeaders(stats, s => s.mvps || 0)
    const mostPlayed = getLeaders(stats, s => s.played || 0)
    const mostTies = getLeaders(stats, s => s.ties || 0)
    const bestWinRate = getLeaders(
      stats,
      s => Math.round(s.winRate || 0),
      s => (s.played || 0) >= minGames
    )
    const bestRating = getLeaders(
      stats,
      s => s.avgRating ? parseFloat(s.avgRating) : -Infinity,
      s => s.avgRating && (s.played || 0) >= minGames
    )

    if (mostWins) records.push({ title: 'Más victorias', value: `${mostWins.maxVal} V`, playerIds: mostWins.leaders.map(l => l.id) })
    if (mostMvps) records.push({ title: 'Más MVPs', value: `${mostMvps.maxVal} MVP`, playerIds: mostMvps.leaders.map(l => l.id) })
    if (mostPlayed) records.push({ title: 'Más partidos', value: `${mostPlayed.maxVal} PJ`, playerIds: mostPlayed.leaders.map(l => l.id) })
    if (mostTies) records.push({ title: 'Más empates', value: `${mostTies.maxVal} E`, playerIds: mostTies.leaders.map(l => l.id) })
    if (bestWinRate) records.push({ title: 'Mejor efectividad', value: `${bestWinRate.maxVal}%`, playerIds: bestWinRate.leaders.map(l => l.id) })
    if (bestRating) records.push({ title: 'Mejor calificación', value: `${bestRating.maxVal.toFixed(1)} pts`, playerIds: bestRating.leaders.map(l => l.id) })

    const roleRatingLeaders = Object.entries(roleRatingRankings.rankings || {}).map(([role, list]) => {
      if (!list?.length) return null
      const maxVal = Math.max(...list.map(l => parseFloat(l.avgRating)))
      const leaders = list.filter(l => parseFloat(l.avgRating) === maxVal)
      return { role, maxVal, leaders }
    }).filter(Boolean)
    roleRatingLeaders.forEach(entry => {
      records.push({
        title: `Mejor calificación como ${entry.role}`,
        value: `${entry.maxVal.toFixed(1)} pts`,
        playerIds: entry.leaders.map(l => l.playerId),
      })
    })

    return records
  }, [stats, roleRatingRankings])

  // Last-5 form per player: 'v' (win) | 'e' (draw) | 'd' (loss)
  const playerFormMap = useMemo(() => {
    const map = {}
    const sorted = [...matches]
      .filter(m => m.winner === 'white' || m.winner === 'black' || m.winner === 'tie')
      .sort((a, b) => new Date(a.date) - new Date(b.date))
    sorted.forEach(match => {
      const all = [...(match.teamWhite || []), ...(match.teamBlack || [])]
      all.forEach(pid => {
        if (!map[pid]) map[pid] = []
        const inWhite = match.teamWhite?.includes(pid)
        let r = 'e'
        if (match.winner !== 'tie') {
          r = (inWhite && match.winner === 'white') || (!inWhite && match.winner === 'black') ? 'v' : 'd'
        }
        map[pid].push(r)
      })
    })
    Object.keys(map).forEach(id => { map[id] = map[id].slice(-5) })
    return map
  }, [matches])

  const analyticsOverview = useMemo(() => {
    const completedMatches = matches.filter(
      match => match.winner === 'white' || match.winner === 'black' || match.winner === 'tie'
    ).length
    const trackedRoles = Object.entries(roleRatingRankings.rankings || {}).filter(
      ([role, list]) => role !== 'Sin posición' && (list?.length || 0) > 0
    ).length
    const activePlayers = stats.filter(player => (player.played || 0) > 0).length
    return [
      { id: 'matches', label: 'Partidos analizados', value: completedMatches, icon: 'ball' },
      { id: 'roles', label: 'Posiciones activas', value: trackedRoles, icon: 'target' },
      { id: 'records', label: 'Récords detectados', value: historicalRecords.length, icon: 'trophy' },
      { id: 'players', label: 'Jugadores con datos', value: activePlayers, icon: 'profile' },
    ]
  }, [matches, roleRatingRankings, historicalRecords, stats])

  const playerProgressInsights = useMemo(() => {
    const byPlayerRole = {}
    const sortedMatches = [...(matches || [])].sort((a, b) => new Date(a.date) - new Date(b.date))

    sortedMatches.forEach(match => {
      const allPlayers = [...(match.teamWhite || []), ...(match.teamBlack || [])]
      const decided = match.winner === 'white' || match.winner === 'black'
      const tied = match.winner === 'tie'

      allPlayers.forEach(playerId => {
        const role = getPositionGroup(match.positions?.[playerId] || '')
        if (role === 'Sin posición') return

        const key = `${playerId}__${role}`
        if (!byPlayerRole[key]) byPlayerRole[key] = []

        const myRatings = (ratings?.[playerId] || []).filter(r => r.matchId === match.id)
        const ratingAvg = myRatings.length > 0
          ? myRatings.reduce((sum, rating) => sum + rating.score, 0) / myRatings.length
          : null

        const inWhite = match.teamWhite?.includes(playerId)
        let resultScore = 0.5
        if (decided) {
          const won = (inWhite && match.winner === 'white') || (!inWhite && match.winner === 'black')
          resultScore = won ? 1 : 0
        } else if (tied) {
          resultScore = 0.5
        }

        byPlayerRole[key].push({
          date: match.date,
          resultScore,
          ratingAvg,
        })
      })
    })

    const summarizeWindow = (entries) => {
      if (!entries.length) {
        return {
          matches: 0,
          winRate: null,
          ratingAvg: null,
        }
      }

      const winRate = (entries.reduce((sum, entry) => sum + entry.resultScore, 0) / entries.length) * 100
      const ratingValues = entries.map(entry => entry.ratingAvg).filter(value => typeof value === 'number')
      const ratingAvg = ratingValues.length > 0
        ? ratingValues.reduce((sum, value) => sum + value, 0) / ratingValues.length
        : null

      return {
        matches: entries.length,
        winRate,
        ratingAvg,
      }
    }

    const rows = Object.entries(byPlayerRole).map(([key, entries]) => {
      const [playerId, role] = key.split('__')
      const last5 = entries.slice(-5)
      const prev5 = entries.slice(-10, -5)
      const last10 = entries.slice(-10)

      const last5Stats = summarizeWindow(last5)
      const prev5Stats = summarizeWindow(prev5)
      const last10Stats = summarizeWindow(last10)

      const ratingDelta5 = (last5Stats.ratingAvg !== null && prev5Stats.ratingAvg !== null)
        ? last5Stats.ratingAvg - prev5Stats.ratingAvg
        : null
      const winDelta5 = (last5Stats.winRate !== null && prev5Stats.winRate !== null)
        ? last5Stats.winRate - prev5Stats.winRate
        : null

      const trendScore = ((ratingDelta5 || 0) * 9) + ((winDelta5 || 0) * 0.55) + (Math.min(last10Stats.matches, 10) * 0.4)

      return {
        playerId,
        role,
        matches: entries.length,
        trendScore,
        last5: last5Stats,
        prev5: prev5Stats,
        last10: last10Stats,
        ratingDelta5,
        winDelta5,
      }
    }).filter(row => row.matches >= 3)
      .sort((a, b) => b.trendScore - a.trendScore || b.matches - a.matches)

    const roles = ['all', ...Array.from(new Set(rows.map(row => row.role))).sort()]

    return {
      rows,
      roles,
    }
  }, [matches, ratings, getPositionGroup])

  // ============ HANDLERS ============

  const handleAdminLogout = () => {
    setIsAdmin(false)
    try {
      localStorage.removeItem('lukto_admin')
    } catch {
      /* Ignore */
    }
    setActiveTab('stats')
  }

  // Add admin email
  const handleAddAdmin = async () => {
    if (!newAdminEmail.trim() || !newAdminEmail.includes('@')) {
      showToast('error', 'Ingresa un email válido')
      return
    }
    try {
      const newList = [...adminEmails, newAdminEmail.trim().toLowerCase()]
      await setDoc(doc(db, 'settings', 'admins'), { emails: newList })
      await logActivity('admin_add', { email: newAdminEmail.trim().toLowerCase() })
      setNewAdminEmail('')
      showToast('success', 'Admin agregado')
    } catch (error) {
      console.error('Error adding admin:', error)
      showToast('error', 'Error al agregar admin')
    }
  }

  // Remove admin email
  const handleRemoveAdmin = async email => {
    const confirmed = await askConfirmation({
      title: 'Quitar permisos de admin',
      message: `¿Quitar permisos de admin a ${email}?`,
      confirmText: 'Quitar permisos',
    })
    if (!confirmed) return
    try {
      const newList = adminEmails.filter(e => e !== email)
      await setDoc(doc(db, 'settings', 'admins'), { emails: newList })
      await logActivity('admin_remove', { email })
      showToast('success', 'Admin removido')
    } catch (error) {
      console.error('Error removing admin:', error)
      showToast('error', 'Error al quitar admin')
    }
  }

  // Player management
  const handleAddPlayer = async () => {
    if (!newPlayerName.trim()) {
      showToast('error', 'Ingresa un nombre')
      return
    }
    const playerData = {
      name: newPlayerName.trim(),
      aliases: newPlayerAliases.split(',').map(a => a.trim()).filter(a => a),
    }
    try {
      if (editingPlayerId) {
        const prevPlayer = players.find(p => p.id === editingPlayerId)
        await updateDoc(doc(db, 'players', editingPlayerId), playerData)
        await logActivity('player_edit', { playerId: editingPlayerId, before: prevPlayer, after: playerData })
        showToast('success', 'Jugador actualizado')
      } else {
        const newPlayerId = Date.now().toString()
        await setDoc(doc(db, 'players', newPlayerId), playerData)
        await logActivity('player_create', { playerId: newPlayerId, data: playerData })
        showToast('success', 'Jugador creado')
      }
      closePlayerModal()
    } catch (error) {
      console.error('Error:', error)
      showToast('error', 'Error al guardar')
    }
  }

  const handleDeletePlayer = async (playerId, playerName) => {
    const confirmed = await askConfirmation({
      title: 'Eliminar jugador',
      message: `¿Eliminar a "${playerName}"? Esta acción no se puede deshacer.`,
      confirmText: 'Eliminar',
    })
    if (!confirmed) return
    try {
      await setDoc(doc(db, 'players', playerId), { deleted: true }, { merge: true })
      // Actually delete
      const batch = writeBatch(db)
      batch.delete(doc(db, 'players', playerId))
      await batch.commit()
      await logActivity('player_delete', { playerId, playerName })
      showToast('success', 'Jugador eliminado')
    } catch (error) {
      console.error('Error:', error)
      showToast('error', 'Error al eliminar')
    }
  }

  const openEditPlayer = player => {
    setEditingPlayerId(player.id)
    setNewPlayerName(player.name)
    setNewPlayerAliases(player.aliases?.join(', ') || '')
    setShowPlayerModal(true)
  }

  const closePlayerModal = () => {
    setShowPlayerModal(false)
    setEditingPlayerId(null)
    setNewPlayerName('')
    setNewPlayerAliases('')
  }

  const openAddEditPlayerModal = () => {
    closePlayerModal()
    setShowPlayerModal(true)
  }

  const triggerMVPConfetti = (matchId, mvpPlayerId) => {
    if (confettiTriggered.current[matchId]) return
    if (mvpPlayerId !== userPlayer) return
    confettiTriggered.current[matchId] = true
    confetti({
      particleCount: 100,
      spread: 70,
      origin: { y: 0.6 },
      colors: ['#10b981', '#ffd700', '#ffffff'],
    })
  }

  const clampRatingScore = value => {
    const parsed = typeof value === 'number' ? value : parseFloat(value)
    if (!Number.isFinite(parsed)) return null
    return Math.min(10, Math.max(0, Math.round(parsed * 10) / 10))
  }

  const formatRatingInputValue = value => {
    const normalized = clampRatingScore(value)
    if (normalized === null) return ''
    return Number.isInteger(normalized) ? String(normalized) : normalized.toFixed(1)
  }

  const hasRatingValue = (ratingsMap, playerId) => Object.prototype.hasOwnProperty.call(ratingsMap, playerId)

  // Rating modal functions
  const openRatingModal = async match => {
    if (!userPlayer) {
      showToast('error', 'Primero debes vincular tu cuenta')
      return
    }
    if (!isMatchPlayed(match)) {
      showToast('error', 'Este partido aún no tiene resultado')
      return
    }

    // Check rating restrictions before opening the modal
    if (blockedUsers.includes(user?.uid)) {
      showToast('error', 'Tu cuenta ha sido bloqueada para calificar')
      return
    }
    if (ratingRestrictions?.users?.includes(user?.uid)) {
      showToast('error', 'No tienes permiso para calificar')
      return
    }
    const matchRatingBlocked = ratingRestrictions?.perMatch?.[match.id] || []
    if (matchRatingBlocked.includes(user?.uid)) {
      showToast('error', 'No tienes permiso para calificar este partido')
      return
    }

    try {
      const matchDoc = await getDoc(doc(db, 'matches', match.id))
      if (matchDoc.exists()) {
        const data = matchDoc.data()
        if (data.ratingsOpen === false) {
          showToast('error', 'Las calificaciones están cerradas para este partido')
          return
        }
      }
    } catch (error) {
      console.error('Error checking match status:', error)
    }

    const allPlayers = [...(match.teamWhite || []), ...(match.teamBlack || [])]
    if (!allPlayers.includes(userPlayer)) {
      showToast('error', 'Solo puedes calificar partidos en los que jugaste')
      return
    }

    const existingRatings = {}
    Object.entries(ratings).forEach(([playerId, playerRatings]) => {
      const myRating = playerRatings.find(
        r => (r.ratedBy === userPlayer || r.odedBy === userPlayer) && r.matchId === match.id
      )
      if (myRating) {
        const normalizedScore = clampRatingScore(myRating.score)
        if (normalizedScore !== null) {
          existingRatings[playerId] = normalizedScore
        }
      }
    })

    setSelectedMatch(match)
    setCurrentRatings(existingRatings)
    setRatingInputs(
      Object.fromEntries(
        Object.entries(existingRatings).map(([playerId, score]) => [playerId, formatRatingInputValue(score)])
      )
    )
    setShowRatingModal(true)
  }

  const handleRatingChange = (playerId, score) => {
    const normalizedScore = clampRatingScore(score)
    if (normalizedScore === null) return

    setCurrentRatings(prev => ({ ...prev, [playerId]: normalizedScore }))
    setRatingInputs(prev => ({ ...prev, [playerId]: formatRatingInputValue(normalizedScore) }))
  }

  const handleRatingInputChange = (playerId, value) => {
    const normalizedValue = value.replace(',', '.').replace(/[^0-9.]/g, '')
    const [integerPart = '', ...decimalParts] = normalizedValue.split('.')
    const sanitizedValue = decimalParts.length > 0
      ? `${integerPart}.${decimalParts.join('')}`
      : integerPart

    setRatingInputs(prev => ({ ...prev, [playerId]: sanitizedValue }))

    if (sanitizedValue === '') {
      setCurrentRatings(prev => {
        const nextRatings = { ...prev }
        delete nextRatings[playerId]
        return nextRatings
      })
      return
    }

    const parsedScore = clampRatingScore(sanitizedValue)
    if (parsedScore === null) return
    setCurrentRatings(prev => ({ ...prev, [playerId]: parsedScore }))
  }

  const handleRatingInputBlur = playerId => {
    const rawValue = ratingInputs[playerId]
    if (!rawValue) {
      setRatingInputs(prev => ({ ...prev, [playerId]: '' }))
      return
    }

    const normalizedScore = clampRatingScore(rawValue)
    if (normalizedScore === null) {
      setRatingInputs(prev => ({ ...prev, [playerId]: '' }))
      setCurrentRatings(prev => {
        const nextRatings = { ...prev }
        delete nextRatings[playerId]
        return nextRatings
      })
      return
    }

    setCurrentRatings(prev => ({ ...prev, [playerId]: normalizedScore }))
    setRatingInputs(prev => ({ ...prev, [playerId]: formatRatingInputValue(normalizedScore) }))
  }

  const submitRatings = async () => {
    if (!selectedMatch || !userPlayer) return

    try {
      const matchDoc = await getDoc(doc(db, 'matches', selectedMatch.id))
      if (matchDoc.exists()) {
        const data = matchDoc.data()
        if (data.ratingsOpen === false) {
          showToast('error', 'Las calificaciones han sido cerradas para este partido')
          setShowRatingModal(false)
          return
        }
      }

      if (blockedUsers.includes(user?.uid)) {
        showToast('error', 'Tu cuenta ha sido bloqueada para calificar')
        return
      }

      if (ratingRestrictions?.users?.includes(user?.uid)) {
        showToast('error', 'No tienes permiso para calificar')
        return
      }

      const matchRatingBlocked = ratingRestrictions?.perMatch?.[selectedMatch.id] || []
      if (matchRatingBlocked.includes(user?.uid)) {
        showToast('error', 'No tienes permiso para calificar este partido')
        return
      }

      const playersToRate = getPlayersToRate(selectedMatch)
      const missingRatings = playersToRate.filter(id => !hasRatingValue(currentRatings, id))

      if (missingRatings.length > 0) {
        const missingNames = missingRatings.map(id => getPlayerName(id)).join(', ')
        showToast('error', `Faltan por calificar: ${missingNames}`)
        return
      }

      const batch = writeBatch(db)

      Object.entries(currentRatings).forEach(([playerId, score]) => {
        const normalizedScore = clampRatingScore(score)
        if (normalizedScore === null) return

        const ratingId = `${userPlayer}_${playerId}_${selectedMatch.id}`
        const ratingRef = doc(db, 'ratings', ratingId)
        batch.set(ratingRef, {
          ratedBy: userPlayer,
          ratedPlayerId: playerId,
          matchId: selectedMatch.id,
          score: normalizedScore,
          timestamp: new Date().toISOString(),
        })
      })

      // Keep rating writes compatible with the current security rules and let
      // other clients know that this match's ratings have changed.
      batch.update(doc(db, 'matches', selectedMatch.id), { ratingsRevision: serverTimestamp() })

      await batch.commit()
      await logActivity('rating', {
        matchId: selectedMatch.id,
        matchDate: selectedMatch.date,
        ratingsCount: Object.keys(currentRatings).length,
      })

      setRatingSuccess(true)
    } catch (error) {
      console.error('Error submitting ratings:', error)
      showToast('error', 'Error al guardar calificaciones. Intenta de nuevo.')
    }
  }

  const closeRatingModal = () => {
    setShowRatingModal(false)
    setSelectedMatch(null)
    setCurrentRatings({})
    setRatingInputs({})
    setRatingSuccess(false)
  }

  const getPlayersToRate = match => {
    const allPlayers = [...(match.teamWhite || []), ...(match.teamBlack || [])]
    return allPlayers.filter(id => id !== userPlayer)
  }

  const hasMyRatings = matchId => {
    if (!userPlayer) return false
    return Object.values(ratings).some(playerRatings =>
      playerRatings.some(
        r => (r.ratedBy === userPlayer || r.odedBy === userPlayer) && r.matchId === matchId
      )
    )
  }


  const handleDeleteMatch = async matchId => {
    const confirmed = await askConfirmation({
      title: 'Eliminar partido',
      message: '¿Eliminar este partido y todas sus calificaciones? Esta acción no se puede deshacer.',
      confirmText: 'Eliminar partido',
    })
    if (!confirmed) return

    try {
      const matchToDelete = matches.find(m => m.id === matchId)
      const batch = writeBatch(db)
      batch.delete(doc(db, 'matches', matchId))

      const ratingsQuery = query(collection(db, 'ratings'), where('matchId', '==', matchId))
      const ratingsSnapshot = await getDocs(ratingsQuery)
      ratingsSnapshot.docs.forEach(docSnap => {
        batch.delete(doc(db, 'ratings', docSnap.id))
      })

      const predictionsQuery = query(collection(db, 'predictions'), where('matchId', '==', matchId))
      const predictionsSnapshot = await getDocs(predictionsQuery)
      predictionsSnapshot.docs.forEach(docSnap => {
        batch.delete(doc(db, 'predictions', docSnap.id))
      })

      await batch.commit()
      await logActivity('match_delete', {
        matchId,
        matchDate: matchToDelete?.date,
        predictionsDeleted: predictionsSnapshot.docs.length
      })
      showToast('success', 'Partido y calificaciones eliminados')
    } catch (error) {
      console.error('Error deleting match:', error)
      showToast('error', 'Error al eliminar partido')
    }
  }

  /* Takes only the id on purpose: a boolean parameter here was silently
     inverted by one of the two call sites, so the toggle wrote back the
     current value and never changed anything. */
  const toggleMatchRatings = async matchId => {
    const match = matches.find(m => m.id === matchId)
    if (!match) {
      showToast('error', 'No se encontró el partido')
      return
    }
    try {
      const newState = match.ratingsOpen === false
      await updateDoc(doc(db, 'matches', matchId), { ratingsOpen: newState })
      await logActivity('ratings_toggle', { matchId, open: newState })
      showToast('success', newState ? 'Calificaciones abiertas' : 'Calificaciones cerradas')
    } catch (error) {
      console.error('Error toggling ratings:', error)
      showToast('error', 'Error al cambiar estado')
    }
  }

  /* Writes the score and nothing else, so teams, positions and whether the
     ratings are open stay exactly as they were. */
  const saveMatchResult = async (match, { scoreWhite, scoreBlack }) => {
    const winner = winnerFromScore(scoreWhite, scoreBlack)
    try {
      await updateDoc(doc(db, 'matches', match.id), { scoreWhite, scoreBlack, winner })
      await logActivity('match_result', {
        matchId: match.id,
        before: { scoreWhite: match.scoreWhite ?? null, scoreBlack: match.scoreBlack ?? null, winner: match.winner || '' },
        after: { scoreWhite, scoreBlack, winner },
      })
      showToast('success', 'Resultado guardado')
      return true
    } catch (error) {
      console.error('Error saving result:', error)
      showToast('error', 'No se pudo guardar el resultado. Intenta de nuevo.')
      return false
    }
  }

  const blockUser = async userId => {
    if (!userId) return
    const newList = [...blockedUsers, userId]
    await setDoc(doc(db, 'settings', 'blockedUsers'), { list: newList })
    await logActivity('user_block', { userId })
    showToast('success', 'Usuario bloqueado')
  }

  const unblockUser = async userId => {
    if (!userId) return
    const newList = blockedUsers.filter(id => id !== userId)
    await setDoc(doc(db, 'settings', 'blockedUsers'), { list: newList })
    await logActivity('user_unblock', { userId })
    showToast('success', 'Usuario desbloqueado')
  }

  const blockRating = async (userId, matchId) => {
    if (!userId) return
    const current = ratingRestrictions || { users: [], perMatch: {} }
    if (matchId) {
      const matchList = current.perMatch?.[matchId] || []
      if (matchList.includes(userId)) return
      const newPerMatch = { ...current.perMatch, [matchId]: [...matchList, userId] }
      await setDoc(doc(db, 'settings', 'ratingRestrictions'), { ...current, perMatch: newPerMatch })
      await logActivity('rating_block_match', { userId, matchId })
      showToast('success', 'Bloqueado para este partido')
    } else {
      if (current.users?.includes(userId)) return
      const newUsers = [...(current.users || []), userId]
      await setDoc(doc(db, 'settings', 'ratingRestrictions'), { ...current, users: newUsers })
      await logActivity('rating_block_global', { userId })
      showToast('success', 'Bloqueado de calificar')
    }
  }

  const unblockRating = async (userId, matchId) => {
    if (!userId) return
    const current = ratingRestrictions || { users: [], perMatch: {} }
    if (matchId) {
      const matchList = (current.perMatch?.[matchId] || []).filter(id => id !== userId)
      const newPerMatch = { ...current.perMatch, [matchId]: matchList }
      await setDoc(doc(db, 'settings', 'ratingRestrictions'), { ...current, perMatch: newPerMatch })
      await logActivity('rating_unblock_match', { userId, matchId })
      showToast('success', 'Acceso restaurado para este partido')
    } else {
      const newUsers = (current.users || []).filter(id => id !== userId)
      await setDoc(doc(db, 'settings', 'ratingRestrictions'), { ...current, users: newUsers })
      await logActivity('rating_unblock_global', { userId })
      showToast('success', 'Acceso a calificaciones restaurado')
    }
  }

  const unlinkUser = async userId => {
    if (!userId) return
    const confirmed = await askConfirmation({
      title: 'Desvincular usuario',
      message: '¿Desvincular este usuario del jugador?',
      confirmText: 'Desvincular',
      tone: 'warning',
    })
    if (!confirmed) return
    const linkRef = doc(db, 'userLinks', userId)
    await updateDoc(linkRef, { playerId: '' })
    await logActivity('user_unlink', { userId })
    showToast('success', 'Usuario desvinculado')
  }

  const handleBulkDeleteRatings = async (matchId) => {
    if (!matchId) return false
    const confirmed = await askConfirmation({
      title: 'Eliminar calificaciones',
      message: '¿Eliminar TODAS las calificaciones de este partido?',
      confirmText: 'Eliminar todas',
    })
    if (!confirmed) return false

    const batch = writeBatch(db)
    const ratingsToDelete = Object.values(ratings).flat().filter(r => r.matchId === matchId)
    ratingsToDelete.forEach(r => {
      const ratingId = `${r.ratedBy}_${r.ratedPlayerId}_${matchId}`
      batch.delete(doc(db, 'ratings', ratingId))
    })
    batch.update(doc(db, 'matches', matchId), { ratingsRevision: serverTimestamp() })
    await batch.commit()
    await logActivity('ratings_bulk_delete', { matchId, count: ratingsToDelete.length })
    showToast('success', 'Calificaciones eliminadas')
    return true
  }

  const deleteRaterRatingsForMatch = async (raterId, raterName, matchId) => {
    const confirmed = await askConfirmation({
      title: 'Eliminar calificaciones',
      message: `¿Eliminar todas las calificaciones de ${raterName} en este partido?`,
      confirmText: 'Eliminar',
    })
    if (!confirmed) return

    const batch = writeBatch(db)
    const ratingsToDelete = Object.values(ratings).flat().filter(
      r => r.matchId === matchId && r.ratedBy === raterId
    )
    ratingsToDelete.forEach(r => {
      const ratingId = `${r.ratedBy}_${r.ratedPlayerId}_${matchId}`
      batch.delete(doc(db, 'ratings', ratingId))
    })
    batch.update(doc(db, 'matches', matchId), { ratingsRevision: serverTimestamp() })
    await batch.commit()
    await logActivity('ratings_rater_delete', { raterId, raterName, matchId, count: ratingsToDelete.length })
    showToast('success', `Calificaciones de ${raterName} eliminadas`)
  }

  // Admin user linking
  const adminLinkUserToPlayer = async (userId, playerId) => {
    if (!isAdmin || !userId || !playerId || playerId === '') return
    if (linkingUser === userId) return

    const playerToLink = players.find(p => p.id === playerId)
    if (!playerToLink) return

    setLinkingUser(userId)

    try {
      const linkRef = doc(db, 'userLinks', userId)
      const pendingUser = pendingUsers.find(p => p.odedBy === userId)

      await updateDoc(linkRef, {
        playerId: String(playerId),
        linkedAt: new Date().toISOString(),
      })

      await logActivity('user_link', {
        linkedUserId: userId,
        linkedUserEmail: pendingUser?.userEmail,
        linkedUserName: pendingUser?.userName,
        playerId: playerId,
        playerName: playerToLink.name,
      })

      setTimeout(() => window.location.reload(), 1000)
    } catch (error) {
      console.error('Error:', error)
    } finally {
      setLinkingUser(null)
    }
  }

  const adminUnlinkUser = async odedBy => {
    if (!isAdmin) return
    const confirmed = await askConfirmation({
      title: 'Desvincular usuario',
      message: '¿Estás seguro de desvincular este usuario?',
      confirmText: 'Desvincular',
      tone: 'warning',
    })
    if (!confirmed) return

    try {
      const linkRef = doc(db, 'userLinks', odedBy)
      await updateDoc(linkRef, { playerId: null })
      showToast('success', 'Usuario desvinculado')
    } catch (error) {
      console.error('Error unlinking user:', error)
      showToast('error', 'Error al desvincular')
    }
  }

  const adminDeleteUser = async (userId, userName) => {
    if (!isAdmin) return
    const confirmed = await askConfirmation({
      title: 'Eliminar cuenta',
      message: `¿Eliminar completamente a "${userName}"? Esta acción no se puede deshacer.`,
      confirmText: 'Eliminar cuenta',
    })
    if (!confirmed) return

    try {
      const batch = writeBatch(db)
      batch.delete(doc(db, 'userLinks', userId))
      await batch.commit()
      await logActivity('user_delete', { userId, userName })
      showToast('success', 'Cuenta eliminada')
    } catch (error) {
      console.error('Error deleting user:', error)
      showToast('error', 'Error al eliminar')
    }
  }

  // Notification functions
  const requestNotificationPermission = async () => {
    if (!('Notification' in window)) {
      showToast('error', 'Tu navegador no soporta notificaciones')
      return
    }

    const permission = await Notification.requestPermission()
    setNotificationPermission(permission)

    if (permission === 'granted') {
      showToast('success', '¡Notificaciones activadas!')
    } else {
      showToast('error', 'Notificaciones bloqueadas')
    }
  }

  const showProfile = useCallback((playerId) => {
    setSelectedPlayerProfile(playerId)
    setShowPlayerProfile(true)
  }, [])

  const closeGlobalSearch = useCallback(() => {
    setShowGlobalSearch(false)
    setGlobalSearchQuery('')
  }, [])

  const matchById = new Map(matches.map(m => [m.id, m]))
  const ratingsList = Object.values(ratings || {}).flat()
  const isWithinDays = (dateValue, days) => {
    if (!dateValue) return false
    const d = new Date(dateValue)
    if (Number.isNaN(d.getTime())) return false
    const now = new Date()
    return now.getTime() - d.getTime() <= days * 24 * 60 * 60 * 1000
  }

  const matchesLast7 = matches.filter(m => isWithinDays(m.date, 7))
  const ratingsLast7 = ratingsList.filter(r => {
    const match = matchById.get(r.matchId)
    return match ? isWithinDays(match.date, 7) : isWithinDays(r.timestamp, 7)
  })
  const activeUsersLast7 = new Set([
    ...ratingsLast7.map(r => r.ratedBy),
  ])

  const alerts = []
  const lowRatings = ratingsLast7.filter(r => r.score <= 2)
  if (lowRatings.length >= 3) {
    alerts.push({ level: 'warning', message: `Calificaciones muy bajas esta semana: ${lowRatings.length}` })
  }
  const highRatings = ratingsLast7.filter(r => r.score >= 9.5)
  if (highRatings.length >= 5) {
    alerts.push({ level: 'info', message: `Calificaciones muy altas esta semana: ${highRatings.length}` })
  }
  const globalSearchResults = useMemo(() => {
    const queryText = globalSearchQuery.trim().toLowerCase()
    const tabs = [
      { id: 'tab-stats', type: 'tab', tab: 'stats', title: 'Ranking', subtitle: 'Abrir ranking general', search: 'ranking estadísticas jugadores calificaciones' },
      { id: 'tab-matches', type: 'tab', tab: 'matches', title: 'Partidos', subtitle: 'Ver historial y próximos partidos', search: 'partidos matches calendario historial' },
      { id: 'tab-analytics', type: 'tab', tab: 'analytics', title: 'Análisis', subtitle: 'Ver analítica avanzada', search: 'analytics analisis records roles comparar' },
    ]
    const adminTabs = isAdmin ? [
      { id: 'tab-dashboard', type: 'tab', tab: 'dashboard', title: 'Panel administrativo', subtitle: 'Panel de control', search: 'administración panel alertas' },
      { id: 'tab-new', type: 'tab', tab: 'new', title: 'Nuevo Partido', subtitle: 'Registrar o editar partido', search: 'nuevo partido crear editar match' },
      { id: 'tab-tools', type: 'tab', tab: 'tools', title: 'Operaciones', subtitle: 'Moderación y ajustes', search: 'tools operaciones moderacion config' },
      { id: 'tab-users', type: 'tab', tab: 'users', title: 'Vincular Usuarios', subtitle: `${pendingUsers.length} pendientes`, search: 'usuarios vincular pendientes' },
      { id: 'tab-players', type: 'tab', tab: 'players', title: 'Jugadores', subtitle: 'Administrar jugadores', search: 'players jugadores editar eliminar' },
    ] : []

    const playerResults = players.map(player => ({
      id: `player-${player.id}`,
      type: 'player',
      playerId: player.id,
      title: player.name,
      subtitle: 'Abrir perfil del jugador',
      search: `${player.name} ${(player.aliases || []).join(' ')} jugador perfil`,
    }))

    const recentMatches = [...matches]
      .reverse()
      .slice(0, 25)
      .map(match => {
        const whiteNames = (match.teamWhite || []).map(pid => getPlayerName(pid)).join(' ')
        const blackNames = (match.teamBlack || []).map(pid => getPlayerName(pid)).join(' ')
        return {
          id: `match-${match.id}`,
          type: 'match',
          matchId: match.id,
          title: `${match.venue || 'Partido'} · ${match.date || ''}`,
          subtitle: `${(match.teamWhite || []).length} vs ${(match.teamBlack || []).length}`,
          search: `${match.venue || ''} ${match.date || ''} ${whiteNames} ${blackNames} partido`,
        }
      })

    const all = [...tabs, ...adminTabs, ...playerResults, ...recentMatches]
    if (!queryText) return all.slice(0, 14)
    return all.filter(item => item.search.toLowerCase().includes(queryText)).slice(0, 24)
  }, [globalSearchQuery, isAdmin, matches, pendingUsers.length, players, getPlayerName])

  const handleGlobalSearchSelect = useCallback((item) => {
    closeGlobalSearch()
    if (item.type === 'tab') {
      setActiveTab(item.tab)
      return
    }
    if (item.type === 'player') {
      setActiveTab('stats')
      showProfile(item.playerId)
      return
    }
    if (item.type === 'match') {
      setActiveTab('matches')
    }
  }, [closeGlobalSearch, setActiveTab, showProfile])

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
  }, [activeTab])

  // ============ RENDER ============

  return (
    <>
      <div className={`app-container ${darkMode ? 'dark' : 'light'}`}>
      {/* Header */}
      <Header
        onShowLoginModal={() => setShowLoginModal(true)}
        onAdminLogout={handleAdminLogout}
        onOpenSearch={() => setShowGlobalSearch(true)}
        onShowProfile={() => setActiveTab('profile')}
        canUseAssistant={Boolean(user && userPlayer)}
        onOpenAssistant={() => setStatsAssistantOpen(true)}
      />
      {/* Nav — fixed bottom on mobile, top tabs on desktop */}
      <BottomNav />

      {/* Admin Bar */}
      {isAdmin && (
        <nav className="admin-bar">
          {[
            { id: 'dashboard', label: 'Panel', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg> },
            { id: 'new', label: '+Partido', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg> },
            { id: 'players', label: 'Jugadores', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/></svg> },
            { id: 'users', label: 'Vincular', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>, badge: pendingUsers.length },
            { id: 'tools', label: 'Ops', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93A10 10 0 005 19.07M21 12a9 9 0 01-9 9M12 3a9 9 0 019 9"/></svg> },
            { id: 'allRatings', label: 'Historial', icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> },
          ].map(item => (
            <button
              key={item.id}
              className={`admin-bar-btn ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => {
                if (item.id === 'new') matchBuilder.startNewMatch()
                setActiveTab(item.id)
              }}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge > 0 && <span className="admin-menu-badge">{item.badge}</span>}
            </button>
          ))}
        </nav>
      )}

      {/* Pending Ratings Notification */}
      {(activeTab === 'stats' || activeTab === 'matches') && (
        <PendingRatingsNotification onOpenRatingModal={openRatingModal} />
      )}

      {/* Loading State - Home */}
      {/* Loading State - Stats */}
      {activeTab === 'stats' && !dataLoaded && (
        <section className="stats-section">
          <h2 className="section-title">Ranking de Jugadores</h2>
          <p className="section-subtitle">Cargando estadísticas...</p>
          <SkeletonTable rows={8} />
        </section>
      )}

      {/* Loading State - Matches */}
      {activeTab === 'matches' && !dataLoaded && (
        <section className="stats-section">
          <h2 className="section-title">Partidos</h2>
          <p className="section-subtitle">Cargando partidos...</p>
          <SkeletonMatchesList count={4} />
        </section>
      )}

      {/* Stats Tab */}
      {activeTab === 'stats' && dataLoaded && (
        <StatsTab
          stats={displayStats}
          playerOfWeek={getPlayerOfWeek()}
          playerOfMonth={getPlayerOfMonth()}
          onPlayerClick={showProfile}
          getWinRateClass={getWinRateClass}
          getRatingClass={getRatingClass}
          weeklyHistory={getWeeklyWinners(8)}
          monthlyHistory={getMonthlyWinners()}
          playerFormMap={playerFormMap}
        />
      )}

      {/* Profile Tab */}
      {activeTab === 'profile' && (
        <ProfileTab
          players={players}
          stats={stats}
          matches={matches}
          ratings={ratings}
          userLinks={userLinks}
          positionAnalytics={positionAnalytics}
          getPlayerPhoto={getPlayerPhoto}
          getPlayerName={getPlayerName}
        />
      )}

      {/* Matches Tab */}
      {activeTab === 'matches' && dataLoaded && (
        <MatchesTab
          onOpenRatingModal={openRatingModal}
          onOpenEditMatch={(match) => { matchBuilder.openEditMatch(match); setActiveTab('new') }}
          onDeleteMatch={handleDeleteMatch}
          onToggleRatings={toggleMatchRatings}
          onSaveResult={saveMatchResult}
          onNewMatch={() => { matchBuilder.startNewMatch(); setActiveTab('new') }}
          triggerMVPConfetti={triggerMVPConfetti}
        />
      )}

      {/* Analytics Tab */}
      {activeTab === 'analytics' && (
        <section className="stats-section analytics-section">
          <div className="analytics-header">
            <h2 className="section-title">Análisis Avanzado</h2>
            <div className="analytics-stats-strip">
              {analyticsOverview.map(item => {
                const targetView = item.id === 'records' ? 'records' : item.id === 'roles' ? 'roles' : null
                const Pill = targetView ? 'button' : 'div'
                return (
                  <Pill
                    key={item.id}
                    className={`ast-pill ${targetView ? 'interactive' : ''}`}
                    type={targetView ? 'button' : undefined}
                    onClick={targetView ? () => setAnalyticsView(targetView) : undefined}
                  >
                    <span className="ast-icon"><AppIcon name={item.icon} size={13} /></span>
                    <span className="ast-value">{item.value}</span>
                    <span className="ast-label">{item.label}</span>
                  </Pill>
                )
              })}
            </div>
          </div>

          <div className="analytics-subtabs">
            {[
              { id: 'teams', label: 'Equipos', icon: 'users' },
              { id: 'roles', label: 'Roles', icon: 'target' },
              { id: 'records', label: 'Récords', icon: 'trophy' },
              { id: 'progress', label: 'Forma', icon: 'arrowUp' },
              { id: 'compare', label: 'Comparar', icon: 'profile' },
            ].map(item => (
              <button
                key={item.id}
                className={`analytics-subtab ${analyticsView === item.id ? 'active' : ''}`}
                onClick={() => setAnalyticsView(item.id)}
              >
                <AppIcon name={item.icon} size={13} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          
          {/* Best Duos & Trios */}
          {analyticsView === 'teams' && (() => {
            // Calculate duo and trio stats. A combo needs MIN_TEAM_GAMES together
            // to be listed, and is ranked by a smoothed win rate so 6-0 beats 2-0.
            const MIN_TEAM_GAMES = 3
            const rankScore = c => (c.wins + 1) / (c.games - (c.ties || 0) + 2)
            const duoStats = {}
            const trioStats = {}
            
            matches.forEach(m => {
              if (m.winner !== 'white' && m.winner !== 'black' && m.winner !== 'tie') return
              
              const processTeam = (team, won) => {
                if (!team || team.length < 2) return
                
                // Duos
                for (let i = 0; i < team.length; i++) {
                  for (let j = i + 1; j < team.length; j++) {
                    const key = [team[i], team[j]].sort().join('_')
                    if (!duoStats[key]) duoStats[key] = { ids: [team[i], team[j]], wins: 0, ties: 0, games: 0 }
                    duoStats[key].games++
                    if (won) duoStats[key].wins++
                    if (m.winner === 'tie') duoStats[key].ties++
                  }
                }
                
                // Trios
                if (team.length >= 3) {
                  for (let i = 0; i < team.length; i++) {
                    for (let j = i + 1; j < team.length; j++) {
                      for (let k = j + 1; k < team.length; k++) {
                        const key = [team[i], team[j], team[k]].sort().join('_')
                        if (!trioStats[key]) trioStats[key] = { ids: [team[i], team[j], team[k]], wins: 0, ties: 0, games: 0 }
                        trioStats[key].games++
                        if (won) trioStats[key].wins++
                        if (m.winner === 'tie') trioStats[key].ties++
                      }
                    }
                  }
                }
              }
              
              processTeam(m.teamWhite, m.winner === 'white')
              processTeam(m.teamBlack, m.winner === 'black')
            })
            
            const topDuos = Object.values(duoStats)
              .filter(d => d.games >= MIN_TEAM_GAMES)
              .map(d => {
                const decidedGames = d.games - (d.ties || 0)
                const winRate = decidedGames > 0 ? Math.round((d.wins / decidedGames) * 100) : 0
                return { ...d, winRate }
              })
              .sort((a, b) => rankScore(b) - rankScore(a) || b.games - a.games)
              .slice(0, 5)

            const topTrios = Object.values(trioStats)
              .filter(t => t.games >= MIN_TEAM_GAMES)
              .map(t => {
                const decidedGames = t.games - (t.ties || 0)
                const winRate = decidedGames > 0 ? Math.round((t.wins / decidedGames) * 100) : 0
                return { ...t, winRate }
              })
              .sort((a, b) => rankScore(b) - rankScore(a) || b.games - a.games)
              .slice(0, 5)
            
            if (topDuos.length === 0 && topTrios.length === 0) {
              return (
                <div className="analytics-pane">
                  <div className="analytics-empty">
                    <AppIcon name="users" size={18} />
                    <span>Aún no hay duplas ni tríos con {MIN_TEAM_GAMES} partidos juntos.</span>
                  </div>
                </div>
              )
            }
            
            return (
              <div className="analytics-pane">
                <div className="team-stats-section">
                {topDuos.length > 0 && (
                  <div className="team-stats-card">
                    <h4 className="ts-title">Mejores Duplas <span className="ts-sub">mín. {MIN_TEAM_GAMES} partidos juntos</span></h4>
                    <div className="team-list">
                      {topDuos.map((duo, idx) => (
                        <div key={idx} className="team-item">
                          <span className="team-rank">#{idx + 1}</span>
                          <div className="team-players">
                            {duo.ids.map(id => (
                              <span key={id} className="team-player">
                                <AvatarImage
                                  src={getPlayerPhoto(id)}
                                  name={getPlayerName(id)}
                                  imgClassName="team-avatar"
                                  fallbackClassName="team-avatar-ph"
                                />
                              </span>
                            ))}
                          </div>
                          <div className="team-names">
                            {duo.ids.map(id => getPlayerName(id)?.split(' ')[0]).join(' & ')}
                          </div>
                          <div className="team-record">
                            <span className={`wr ${getWinRateClass(duo.winRate)}`}>{duo.winRate}%</span>
                            <span className="games">{duo.wins}V-{duo.ties || 0}E-{duo.games - duo.wins - (duo.ties || 0)}D</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                
                {topTrios.length > 0 && (
                  <div className="team-stats-card">
                    <h4 className="ts-title">Mejores Tríos <span className="ts-sub">mín. {MIN_TEAM_GAMES} partidos juntos</span></h4>
                    <div className="team-list">
                      {topTrios.map((trio, idx) => (
                        <div key={idx} className="team-item">
                          <span className="team-rank">#{idx + 1}</span>
                          <div className="team-players">
                            {trio.ids.map(id => (
                              <span key={id} className="team-player">
                                <AvatarImage
                                  src={getPlayerPhoto(id)}
                                  name={getPlayerName(id)}
                                  imgClassName="team-avatar"
                                  fallbackClassName="team-avatar-ph"
                                />
                              </span>
                            ))}
                          </div>
                          <div className="team-names">
                            {trio.ids.map(id => getPlayerName(id)?.split(' ')[0]).join(', ')}
                          </div>
                          <div className="team-record">
                            <span className={`wr ${getWinRateClass(trio.winRate)}`}>{trio.winRate}%</span>
                            <span className="games">{trio.wins}V-{trio.ties || 0}E-{trio.games - trio.wins - (trio.ties || 0)}D</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                </div>
              </div>
            )
          })()}

          {/* Position Rankings */}
          {analyticsView === 'roles' && (() => {
            const roles = Object.keys(roleRatingRankings.rankings || {})
              .filter(r => r !== 'Sin posición')
              .sort((a, b) => a.localeCompare(b))
            if (roles.length === 0) {
              return (
                <div className="analytics-pane">
                  <div className="analytics-empty">
                    <AppIcon name="target" size={18} />
                    <span>Sin suficientes datos por posición todavía.</span>
                  </div>
                </div>
              )
            }
            return (
              <div className="position-rankings analytics-pane">
                <h3 className="position-title">Ranking por Rol/Posición</h3>
                <div className="position-grid">
                  {roles.map(role => {
                    const top = roleRatingRankings.rankings[role]?.slice(0, 5) || []
                    if (top.length === 0) return null
                    return (
                      <div key={role} className="position-card">
                        <div className="position-card-title">{role}</div>
                        {top.map((entry, idx) => (
                          <div key={entry.playerId} className="position-card-row">
                            <span className="position-rank">#{idx + 1}</span>
                            <span className="position-name">{getPlayerName(entry.playerId)}</span>
                            <span className="position-metrics">
                              <AppIcon name="star" size={12} /> {entry.avgRating} · {entry.played} PJ · {entry.winRate}% WR
                            </span>
                          </div>
                        ))}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })()}

          {analyticsView === 'records' && (() => {
            // Compute current win streaks
            const streaks = stats.map(player => {
              const playerMatches = matches
                .filter(m => (m.teamWhite?.includes(player.id) || m.teamBlack?.includes(player.id)) && m.winner)
                .sort((a, b) => new Date(a.date) - new Date(b.date))
              let count = 0, type = null
              for (let i = playerMatches.length - 1; i >= 0; i--) {
                const m = playerMatches[i]
                const inWhite = m.teamWhite?.includes(player.id)
                const won = (inWhite && m.winner === 'white') || (!inWhite && m.winner === 'black')
                const result = m.winner === 'tie' ? 'tie' : won ? 'win' : 'loss'
                if (i === playerMatches.length - 1) { type = result; count = 1 }
                else if (result === type) count++
                else break
              }
              return { id: player.id, name: player.name, count, type }
            }).filter(s => s.count >= 2).sort((a, b) => b.count - a.count)

            return (
              <div className="analytics-pane">
                {/* Win Streaks */}
                {streaks.length > 0 && (
                  <div className="records-section-block">
                    <h4 className="records-block-title">
                      <AppIcon name="arrowUp" size={13} /> Rachas Actuales
                    </h4>
                    <div className="streaks-list">
                      {streaks.slice(0, 6).map(s => (
                        <div key={s.id} className={`streak-item ${s.type}`}>
                          <AvatarImage
                            src={getPlayerPhoto(s.id)}
                            name={s.name}
                            imgClassName="streak-avatar"
                            fallbackClassName="streak-avatar-ph"
                          />
                          <span className="streak-name">{s.name.split(' ')[0]}</span>
                          <span className={`streak-badge ${s.type}`}>
                            {s.count} {s.type === 'win' ? 'victorias' : s.type === 'loss' ? 'derrotas' : 'empates'} seguidas
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Historical Records */}
                <div className="records-section-block">
                  <h4 className="records-block-title">
                    <AppIcon name="trophy" size={13} /> Récords Históricos
                  </h4>
                  {historicalRecords.length > 0 ? (
                    <div className="records-grid">
                      {historicalRecords.map((record, idx) => (
                        <div key={`${record.title}-${idx}`} className="record-card">
                          <div className="record-title">{record.title}</div>
                          <div className="record-value">{record.value}</div>
                          <div className="record-player">
                            {(record.playerIds || []).map(id => getPlayerName(id)).filter(Boolean).join(', ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="analytics-empty">
                      <AppIcon name="trophy" size={18} />
                      <span>Cuando haya más historial aparecerán récords aquí.</span>
                    </div>
                  )}
                </div>
              </div>
            )
          })()}

          {analyticsView === 'progress' && (() => {
            // Build form data for every player with ≥3 played matches
            const playerForms = stats
              .filter(p => (p.played || 0) >= 3)
              .map(player => {
                const playerMatches = matches
                  .filter(m => (m.teamWhite?.includes(player.id) || m.teamBlack?.includes(player.id)) && m.winner)
                  .sort((a, b) => new Date(a.date) - new Date(b.date))

                // Last 5 results as form badges
                const last5 = playerMatches.slice(-5).map(m => {
                  const inWhite = m.teamWhite?.includes(player.id)
                  const won = (inWhite && m.winner === 'white') || (!inWhite && m.winner === 'black')
                  return m.winner === 'tie' ? 'e' : won ? 'v' : 'd'
                })

                // Current win streak
                let streak = 0, streakType = null
                for (let i = playerMatches.length - 1; i >= 0; i--) {
                  const m = playerMatches[i]
                  const inWhite = m.teamWhite?.includes(player.id)
                  const won = (inWhite && m.winner === 'white') || (!inWhite && m.winner === 'black')
                  const r = m.winner === 'tie' ? 'tie' : won ? 'win' : 'loss'
                  if (i === playerMatches.length - 1) { streakType = r; streak = 1 }
                  else if (r === streakType) streak++
                  else break
                }

                // Rating: avg of last 3 rated matches vs avg of previous 3
                const ratedMatches = playerMatches.filter(m =>
                  (ratings?.[player.id] || []).some(r => r.matchId === m.id)
                )
                const getAvg = (slice) => {
                  const scores = slice.flatMap(m =>
                    (ratings?.[player.id] || []).filter(r => r.matchId === m.id).map(r => r.score)
                  )
                  return scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null
                }
                const recentAvg = getAvg(ratedMatches.slice(-3))
                const prevAvg = getAvg(ratedMatches.slice(-6, -3))
                const ratingDelta = recentAvg !== null && prevAvg !== null ? recentAvg - prevAvg : null

                // Career average rating
                const allScores = (ratings?.[player.id] || []).map(r => r.score)
                const careerAvg = allScores.length > 0
                  ? allScores.reduce((a, b) => a + b, 0) / allScores.length
                  : null

                // Matches this month
                const now = new Date()
                const thisMonth = now.getMonth()
                const thisYear = now.getFullYear()
                const matchesThisMonth = playerMatches.filter(m => {
                  const d = new Date(m.date)
                  return d.getMonth() === thisMonth && d.getFullYear() === thisYear
                }).length

                // Category
                let category
                if (streak >= 2 && streakType === 'win') category = 'racha'
                else if (ratingDelta !== null && ratingDelta > 0.3) category = 'mejorando'
                else if (ratingDelta !== null && ratingDelta < -0.3) category = 'bajando'
                else category = 'estable'

                return { ...player, last5, streak, streakType, recentAvg, prevAvg, ratingDelta, category, careerAvg, matchesThisMonth }
              })

            const categoryOrder = { racha: 0, mejorando: 1, estable: 2, bajando: 3 }
            const grouped = {
              racha:     playerForms.filter(p => p.category === 'racha').sort((a, b) => b.streak - a.streak),
              mejorando: playerForms.filter(p => p.category === 'mejorando').sort((a, b) => (b.ratingDelta || 0) - (a.ratingDelta || 0)),
              bajando:   playerForms.filter(p => p.category === 'bajando').sort((a, b) => (a.ratingDelta || 0) - (b.ratingDelta || 0)),
              estable:   playerForms.filter(p => p.category === 'estable'),
            }

            const catConfig = {
              racha:     { emoji: '🔥', label: 'En racha', desc: 'Racha activa de victorias consecutivas', cls: 'racha' },
              mejorando: { emoji: '📈', label: 'Mejorando', desc: 'Calificación subiendo frente a partidos anteriores', cls: 'mejorando' },
              bajando:   { emoji: '📉', label: 'Bajando', desc: 'Calificación bajando frente a partidos anteriores', cls: 'bajando' },
              estable:   { emoji: '➡️', label: 'Estable', desc: 'Rendimiento constante', cls: 'estable' },
            }

            // Summary stats
            const topStreak = playerForms.reduce((best, p) => (!best || p.streak > best.streak) ? p : best, null)

            const streakLabel = (p) => {
              if (!p.streak || !p.streakType) return null
              const typeMap = { win: 'victoria', loss: 'derrota', tie: 'empate' }
              const plural = { win: 'victorias', loss: 'derrotas', tie: 'empates' }
              const label = p.streak === 1 ? typeMap[p.streakType] : plural[p.streakType]
              return `${p.streak} ${label} seguida${p.streak === 1 ? '' : 's'}`
            }

            return (
              <div className="analytics-pane forma-pane">
                {/* Summary strip */}
                {playerForms.length > 0 && (
                  <div className="forma-summary-strip">
                    <div className="forma-sum-item">
                      <span className="forma-sum-val">{grouped.racha.length}</span>
                      <span className="forma-sum-lbl">🔥 En racha</span>
                    </div>
                    <div className="forma-sum-item">
                      <span className="forma-sum-val">{grouped.mejorando.length}</span>
                      <span className="forma-sum-lbl">📈 Mejorando</span>
                    </div>
                    <div className="forma-sum-item">
                      <span className="forma-sum-val">{grouped.bajando.length}</span>
                      <span className="forma-sum-lbl">📉 Bajando</span>
                    </div>
                    {topStreak && topStreak.streak >= 2 && (
                      <div className="forma-sum-item accent">
                        <span className="forma-sum-val">{topStreak.streak}</span>
                        <span className="forma-sum-lbl">Mejor racha ({topStreak.name.split(' ')[0]})</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Legend */}
                <div className="forma-legend">
                  <span className="forma-legend-title">Últimos 5 partidos:</span>
                  <span className="forma-legend-item"><span className="form-badge v">V</span> Victoria</span>
                  <span className="forma-legend-item"><span className="form-badge e">E</span> Empate</span>
                  <span className="forma-legend-item"><span className="form-badge d">D</span> Derrota</span>
                </div>

                {playerForms.length === 0 ? (
                  <div className="analytics-empty">
                    <AppIcon name="note" size={18} />
                    <span>Se necesitan al menos 3 partidos para calcular la forma.</span>
                  </div>
                ) : (
                  ['racha', 'mejorando', 'bajando', 'estable'].map(cat => {
                    const group = grouped[cat]
                    if (group.length === 0) return null
                    const cfg = catConfig[cat]
                    return (
                      <div key={cat} className={`forma-group ${cfg.cls}`}>
                        <div className="forma-group-header">
                          <span className="forma-group-emoji">{cfg.emoji}</span>
                          <span className="forma-group-label">{cfg.label}</span>
                          <span className="forma-group-desc">{cfg.desc}</span>
                          <span className="forma-group-count">{group.length}</span>
                        </div>
                        <div className="forma-list">
                          {group.map(player => (
                            <div key={player.id} className={`forma-row ${cfg.cls}`}>
                              <AvatarImage
                                src={getPlayerPhoto(player.id)}
                                name={player.name}
                                imgClassName="forma-avatar"
                                fallbackClassName="forma-avatar-ph"
                              />
                              <div className="forma-info">
                                <span className="forma-name">{player.name}</span>
                                <span className="forma-streak-label">{streakLabel(player)}</span>
                              </div>
                              <div className="forma-badges">
                                {player.last5.map((r, i) => (
                                  <span key={i} className={`form-badge ${r}`}>
                                    {r === 'v' ? 'V' : r === 'e' ? 'E' : 'D'}
                                  </span>
                                ))}
                              </div>
                              <div className="forma-extra">
                                {player.recentAvg !== null && (
                                  <div className="forma-rating">
                                    <span className="forma-rating-lbl">Cal. reciente</span>
                                    <span className={`forma-now ${(player.ratingDelta || 0) > 0.3 ? 'up' : (player.ratingDelta || 0) < -0.3 ? 'down' : ''}`}>
                                      {player.recentAvg.toFixed(1)}
                                      {player.ratingDelta !== null && (
                                        <span className="forma-delta">
                                          {player.ratingDelta > 0.1 ? ` ▲${player.ratingDelta.toFixed(1)}` : player.ratingDelta < -0.1 ? ` ▼${Math.abs(player.ratingDelta).toFixed(1)}` : ''}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                )}
                                {player.careerAvg !== null && (
                                  <span className="forma-best-rating">Promedio: {player.careerAvg.toFixed(1)}</span>
                                )}
                                {player.matchesThisMonth > 0 && (
                                  <span className="forma-month-badge">{player.matchesThisMonth} este mes</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            )
          })()}
          
          {/* Player Selection */}
          {analyticsView === 'compare' && (
          <div className="analytics-selectors">
            <div className="selector-group">
              <label>Jugador 1</label>
              <select
                value={h2hPlayer1 || ''}
                onChange={e => setH2hPlayer1(e.target.value)}
                className="player-select-dropdown"
              >
                <option value="">Seleccionar...</option>
                {stats.map(player => (
                  <option key={player.id} value={player.id}>{player.name}</option>
                ))}
              </select>
            </div>
            <div className="selector-vs">VS</div>
            <div className="selector-group">
              <label>Jugador 2 (opcional)</label>
              <select
                value={h2hPlayer2 || ''}
                onChange={e => setH2hPlayer2(e.target.value)}
                className="player-select-dropdown"
              >
                <option value="">Seleccionar...</option>
                {stats.filter(p => p.id !== h2hPlayer1).map(player => (
                  <option key={player.id} value={player.id}>{player.name}</option>
                ))}
              </select>
            </div>
          </div>
          )}

          {analyticsView === 'compare' && !h2hPlayer1 && (
            <div className="empty-state">
              <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.5 }}>
                <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM9 17H7v-7h2v7zm4 0h-2V7h2v10zm4 0h-2v-4h2v4z"/>
              </svg>
              <h3>Selecciona un jugador</h3>
              <p>Elige un jugador para ver su análisis o compara dos jugadores</p>
            </div>
          )}
          
          {/* H2H Comparison when both players selected */}
          {analyticsView === 'compare' && h2hPlayer1 && h2hPlayer2 && (() => {
            const p1 = stats.find(s => s.id === h2hPlayer1)
            const p2 = stats.find(s => s.id === h2hPlayer2)
            if (!p1 || !p2) return null
            
            // Calculate H2H stats (when they played together/against)
            const h2hMatches = matches.filter(m => {
              const p1InWhite = m.teamWhite?.includes(h2hPlayer1)
              const p1InBlack = m.teamBlack?.includes(h2hPlayer1)
              const p2InWhite = m.teamWhite?.includes(h2hPlayer2)
              const p2InBlack = m.teamBlack?.includes(h2hPlayer2)
              return (p1InWhite || p1InBlack) && (p2InWhite || p2InBlack)
            })
            
            let sameTeamWins = 0, sameTeamTies = 0, sameTeamGames = 0
            let p1WinsAgainst = 0, p2WinsAgainst = 0, vsTies = 0, vsGames = 0
            
            h2hMatches.forEach(m => {
              const p1InWhite = m.teamWhite?.includes(h2hPlayer1)
              const p2InWhite = m.teamWhite?.includes(h2hPlayer2)
              const sameTeam = p1InWhite === p2InWhite
              const decided = m.winner === 'white' || m.winner === 'black'
              const tied = m.winner === 'tie'
              
              if (!decided && !tied) return

              if (sameTeam) {
                sameTeamGames++
                if (tied) {
                  sameTeamTies++
                } else {
                  const won = (p1InWhite && m.winner === 'white') || (!p1InWhite && m.winner === 'black')
                  if (won) sameTeamWins++
                }
              } else {
                vsGames++
                if (tied) {
                  vsTies++
                } else if (p1InWhite && m.winner === 'white') {
                  p1WinsAgainst++
                } else if (!p1InWhite && m.winner === 'black') {
                  p1WinsAgainst++
                } else {
                  p2WinsAgainst++
                }
              }
            })
            
            return (
              <div className="h2h-comparison">
                <h3 className="h2h-title">Comparación Directa</h3>
                
                {/* Stats Comparison */}
                <div className="h2h-stats-grid">
                  <div className="h2h-player">
                    <div className="h2h-avatar">
                      <AvatarImage src={getPlayerPhoto(h2hPlayer1)} name={p1.name} />
                    </div>
                    <span className="h2h-name">{p1.name.split(' ')[0]}</span>
                  </div>

                  <div className="h2h-stats">
                    {[
                      { label: 'Efectividad', v1: p1.winRate || 0, v2: p2.winRate || 0, fmt: v => `${Math.round(v)}%`, max: 100 },
                      { label: 'Calificación ★', v1: parseFloat(p1.avgRating) || 0, v2: parseFloat(p2.avgRating) || 0, fmt: v => v > 0 ? v.toFixed(1) : '-', max: 10 },
                      { label: 'MVPs', v1: p1.mvps || 0, v2: p2.mvps || 0, fmt: v => v, max: Math.max(p1.mvps || 0, p2.mvps || 0) || 1 },
                      { label: 'Partidos', v1: p1.played || 0, v2: p2.played || 0, fmt: v => v, max: Math.max(p1.played || 0, p2.played || 0) || 1 },
                    ].map(({ label, v1, v2, fmt }) => {
                      const total = v1 + v2
                      const pct1 = total > 0 ? Math.round((v1 / total) * 100) : 50
                      const pct2 = 100 - pct1
                      const w1 = v1 > v2
                      const w2 = v2 > v1
                      return (
                        <div key={label} className="h2h-bar-row">
                          <span className={`h2h-bar-val left ${w1 ? 'winner' : ''}`}>{fmt(v1)}</span>
                          <div className="h2h-bar-track">
                            <div className={`h2h-bar-fill left ${w1 ? 'win' : ''}`} style={{ width: `${pct1}%` }} />
                            <span className="h2h-bar-label">{label}</span>
                            <div className={`h2h-bar-fill right ${w2 ? 'win' : ''}`} style={{ width: `${pct2}%` }} />
                          </div>
                          <span className={`h2h-bar-val right ${w2 ? 'winner' : ''}`}>{fmt(v2)}</span>
                        </div>
                      )
                    })}
                  </div>

                  <div className="h2h-player">
                    <div className="h2h-avatar">
                      <AvatarImage src={getPlayerPhoto(h2hPlayer2)} name={p2.name} />
                    </div>
                    <span className="h2h-name">{p2.name.split(' ')[0]}</span>
                  </div>
                </div>
                
                {/* H2H Record */}
                {h2hMatches.length > 0 && (
                  <div className="h2h-record">
                    <h4 className="h2h-subtitle">Historial Directo ({h2hMatches.length} partidos)</h4>
                    <div className="h2h-record-cards">
                      {sameTeamGames > 0 && (
                        <div className="h2h-record-card together">
                          <span className="hrc-title">Juntos</span>
                          <span className="hrc-value">{sameTeamWins}V - {sameTeamTies}E - {sameTeamGames - sameTeamWins - sameTeamTies}D</span>
                          <span className="hrc-percent">{Math.round((sameTeamWins / Math.max(1, sameTeamGames - sameTeamTies)) * 100)}% WR</span>
                        </div>
                      )}
                      {vsGames > 0 && (
                        <div className="h2h-record-card versus">
                          <span className="hrc-title">Enfrentados</span>
                          <span className="hrc-value">{p1.name?.split(' ')[0]}: {p1WinsAgainst} | {p2.name?.split(' ')[0]}: {p2WinsAgainst}</span>
                          <span className="hrc-percent">{vsGames} partidos · {vsTies} Empates</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}

          {analyticsView === 'compare' && h2hPlayer1 && (() => {
            const playerData = stats.find(s => s.id === h2hPlayer1)
            const playerRatings = ratings[h2hPlayer1] || []
            
            // Calculate performance by match
            const matchPerformance = matches
              .filter(m => m.teamWhite?.includes(h2hPlayer1) || m.teamBlack?.includes(h2hPlayer1))
              .map(m => {
                const matchRatings = playerRatings.filter(r => r.matchId === m.id)
                const avgScore = matchRatings.length > 0 
                  ? matchRatings.reduce((sum, r) => sum + r.score, 0) / matchRatings.length 
                  : 0
                const inWhite = m.teamWhite?.includes(h2hPlayer1)
                const won = (inWhite && m.winner === 'white') || (!inWhite && m.winner === 'black')
                const result = m.winner === 'tie' ? 'tie' : won ? 'win' : 'loss'
                return {
                  date: m.date,
                  avgScore: typeof avgScore === 'number' ? avgScore.toFixed(1) : '0.0',
                  result,
                  venue: m.venue
                }
              })
              .sort((a, b) => new Date(a.date) - new Date(b.date))

            // Best/Worst teammates
            const teammateStats = {}
            matches.forEach(m => {
              const inWhite = m.teamWhite?.includes(h2hPlayer1)
              const inBlack = m.teamBlack?.includes(h2hPlayer1)
              if (!inWhite && !inBlack) return
              
              const team = inWhite ? m.teamWhite : m.teamBlack
              const won = (inWhite && m.winner === 'white') || (inBlack && m.winner === 'black')
              
              team?.forEach(tid => {
                if (tid === h2hPlayer1) return
                if (!teammateStats[tid]) teammateStats[tid] = { wins: 0, games: 0 }
                teammateStats[tid].games++
                if (won) teammateStats[tid].wins++
              })
            })

            const teammateRankings = Object.entries(teammateStats)
              .filter(([_, s]) => s.games >= 2)
              .map(([id, s]) => ({
                id,
                name: getPlayerName(id),
                winRate: s.games > 0 ? Math.round((s.wins / s.games) * 100) : 0,
                games: s.games
              }))
              .sort((a, b) => Number(b.winRate) - Number(a.winRate))

            const bestTeammate = teammateRankings[0]
            const worstTeammate = teammateRankings[teammateRankings.length - 1]

            return (
              <div className="analytics-content">
                {/* Player Summary Card */}
                <div className="analytics-summary-card">
                  <div className="asc-header">
                    <AvatarImage
                      src={getPlayerPhoto(h2hPlayer1)}
                      name={getPlayerName(h2hPlayer1)}
                      imgClassName="asc-avatar"
                      fallbackClassName="asc-avatar-placeholder"
                    />
                    <div className="asc-info">
                      <h3>{getPlayerName(h2hPlayer1)}</h3>
                    </div>
                  </div>
                  <div className="asc-stats">
                    <div className="asc-stat">
                      <span className="asc-stat-value">{typeof playerData?.winRate === 'number' ? Math.round(playerData.winRate) : 0}%</span>
                      <span className="asc-stat-label">Efectividad</span>
                    </div>
                    <div className="asc-stat">
                      <span className="asc-stat-value">{typeof playerData?.avgRating === 'number' ? playerData.avgRating.toFixed(1) : (playerData?.avgRating || '-')}</span>
                      <span className="asc-stat-label">Calificación</span>
                    </div>
                    <div className="asc-stat">
                      <span className="asc-stat-value">{playerData?.mvps || 0}</span>
                      <span className="asc-stat-label">MVPs</span>
                    </div>
                    <div className="asc-stat">
                      <span className="asc-stat-value">{playerData?.played || 0}</span>
                      <span className="asc-stat-label">Partidos</span>
                    </div>
                  </div>
                </div>

                {/* Teammate Analysis */}
                {(bestTeammate || worstTeammate) && (
                  <div className="analytics-teammates">
                    <h4 className="analytics-subtitle">Compañeros de Equipo</h4>
                    <div className="teammates-grid">
                      {bestTeammate && (
                        <div className="teammate-card best">
                          <span className="tc-label">Mejor Compañero</span>
                          <span className="tc-name">{bestTeammate.name}</span>
                          <span className="tc-stat">{bestTeammate.winRate}% WR ({bestTeammate.games} juegos)</span>
                        </div>
                      )}
                      {worstTeammate && worstTeammate.id !== bestTeammate?.id && (
                        <div className="teammate-card worst">
                          <span className="tc-label">Peor Compañero</span>
                          <span className="tc-name">{worstTeammate.name}</span>
                          <span className="tc-stat">{worstTeammate.winRate}% WR ({worstTeammate.games} juegos)</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Match History */}
                <div className="analytics-history">
                  <h4 className="analytics-subtitle">Historial de Partidos</h4>
                  <div className="match-history-list">
                    {matchPerformance.length > 0 ? (
                      matchPerformance.slice(-10).reverse().map((m, idx) => (
                        <div key={idx} className={`match-history-item ${m.result}`}>
                          <div className="mhi-left">
                            <span className={`mhi-result ${m.result}`}>
                              {m.result === 'win' ? 'V' : m.result === 'tie' ? 'E' : 'D'}
                            </span>
                            <div className="mhi-info">
                              <span className="mhi-date">
                                {new Date(m.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}
                              </span>
                              <span className="mhi-venue">{m.venue}</span>
                            </div>
                          </div>
                          <div className="mhi-rating">
                            {m.avgScore > 0 ? (
                              <span className={`rating-badge ${getRatingClass(parseFloat(m.avgScore))}`}>
                                {m.avgScore}
                              </span>
                            ) : (
                              <span className="no-rating">-</span>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="no-data-text">Sin partidos registrados</p>
                    )}
                  </div>
                </div>
              </div>
            )
          })()}
        </section>
      )}

      {/* Admin: Users Tab */}
      {activeTab === 'users' && isAdmin && (
        <section className="stats-section">
          <h2 className="section-title">Vincular Usuarios con Jugadores</h2>
          <p className="section-subtitle">
            Solo tú puedes decidir qué cuenta de Google corresponde a cada jugador
          </p>

          {pendingUsers.length > 0 && (
            <div className="pending-users-section">
              <h3 className="subsection-title">Usuarios Pendientes ({pendingUsers.length})</h3>
              <div className="user-links-list">
                {pendingUsers.map(pending => (
                  <PendingUserCard
                    key={pending.odedBy}
                    pending={pending}
                    players={players}
                    linkingUser={linkingUser}
                    onLink={adminLinkUserToPlayer}
                    onDelete={adminDeleteUser}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="linked-users-section">
            <h3 className="subsection-title">Usuarios Vinculados</h3>
            <div className="user-links-list">
              {Object.entries(userLinks).filter(([_, data]) => data.playerId).length > 0 ? (
                Object.entries(userLinks)
                  .filter(([_, data]) => data.playerId)
                  .map(([odedBy, data]) => (
                    <div key={odedBy} className="user-link-card linked">
                      <div className="user-link-info">
                        <img
                          src={data.userPhoto || data.odedByPhoto}
                          alt=""
                          className="user-link-avatar"
                        />
                        <div>
                          <div className="user-link-name">{data.userName || data.odedByName}</div>
                          <div className="user-link-email">{data.userEmail || data.odedByEmail}</div>
                        </div>
                      </div>
                      <div className="user-link-player">
                        → <strong>{getPlayerName(data.playerId)}</strong>
                      </div>
                      <div className="user-link-actions">
                        <button 
                          className="unlink-btn" 
                          onClick={() => adminUnlinkUser(odedBy)}
                          title="Desvincular"
                        >
                          <AppIcon name="close" size={14} />
                        </button>
                        <button 
                          className="delete-user-btn" 
                          onClick={() => adminDeleteUser(odedBy, data.userName || data.userEmail)}
                          title="Eliminar cuenta"
                        >
                          <AppIcon name="trash" size={14} />
                        </button>
                      </div>
                    </div>
                  ))
              ) : (
                <div className="empty-state small">
                  <p>No hay usuarios vinculados aún</p>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Admin: New Match Tab */}
      {activeTab === 'new' && isAdmin && (
        <MatchBuilderTab mb={matchBuilder} />
      )}


      {/* Admin: Players Tab */}
      {activeTab === 'players' && isAdmin && (
        <section className="stats-section">
          <h2 className="section-title">Lista de Jugadores</h2>
          <div className="players-grid">
            {players.map(player => (
              <div key={player.id} className="player-card">
                <AvatarImage
                  src={getPlayerPhoto(player.id)}
                  name={player.name}
                  imgClassName="player-avatar-img"
                  fallbackClassName="player-avatar"
                />
                <div className="player-card-info">
                  <h3>{player.name}</h3>
                  {player.aliases && player.aliases.length > 0 && (
                    <div className="aliases">aka: {player.aliases.join(', ')}</div>
                  )}
                </div>
                <div className="player-card-actions">
                  <button className="edit-player-btn" onClick={() => openEditPlayer(player)}>
                    Editar
                  </button>
                  <button 
                    className="delete-player-btn" 
                    onClick={() => handleDeletePlayer(player.id, player.name)}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
            <div className="add-player-card" onClick={() => { closePlayerModal(); setShowPlayerModal(true); }}>
              <span style={{ fontSize: '1.2rem', fontWeight: '300' }}>+</span>
              Agregar Jugador
            </div>
          </div>
        </section>
      )}

      {/* Admin: Dashboard Tab */}
      {activeTab === 'dashboard' && isAdmin && (
        <section className="stats-section dashboard-section">
          <h2 className="section-title">Panel de Administración</h2>
          
          {/* Stats Grid */}
          <div className="dashboard-stats-grid">
            <div className="dash-stat-card">
              <div className="dash-stat-icon"><AppIcon name="users" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">{Object.keys(userLinks).length}</span>
                <span className="dash-stat-label">Usuarios</span>
              </div>
            </div>
            <div className="dash-stat-card">
              <div className="dash-stat-icon"><AppIcon name="ball" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">{matches.length}</span>
                <span className="dash-stat-label">Partidos</span>
              </div>
            </div>
            <div className="dash-stat-card accent">
              <div className="dash-stat-icon"><AppIcon name="star" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">
                  {Object.values(ratings).reduce((sum, r) => sum + r.length, 0)}
                </span>
                <span className="dash-stat-label">Calificaciones</span>
              </div>
            </div>
            <div className="dash-stat-card warning">
              <div className="dash-stat-icon"><AppIcon name="info" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">{pendingUsers.length}</span>
                <span className="dash-stat-label">Pendientes</span>
              </div>
            </div>
          </div>

          {/* Ops Metrics */}
          <div className="dashboard-ops-grid">
            <div className="dash-stat-card">
              <div className="dash-stat-icon"><AppIcon name="calendar" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">{matchesLast7.length}</span>
                <span className="dash-stat-label">Partidos (7 días)</span>
              </div>
            </div>
            <div className="dash-stat-card">
              <div className="dash-stat-icon"><AppIcon name="note" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">{ratingsLast7.length}</span>
                <span className="dash-stat-label">Calificaciones (7 días)</span>
              </div>
            </div>
            <div className="dash-stat-card">
              <div className="dash-stat-icon"><AppIcon name="check" size={18} /></div>
              <div className="dash-stat-info">
                <span className="dash-stat-value">{activeUsersLast7.size}</span>
                <span className="dash-stat-label">Usuarios activos</span>
              </div>
            </div>
          </div>

          <div className="dashboard-layout">
            <div className="dashboard-main-column">
              {/* Alerts */}
              <div className="dashboard-alerts">
                <h3 className="dash-section-title">Alertas Operativas</h3>
                {alerts.length === 0 ? (
                  <p className="no-data-text">Sin alertas recientes</p>
                ) : (
                  <div className="alert-list">
                    {alerts.map((alert, idx) => (
                      <div key={idx} className={`alert-item ${alert.level}`}>
                        <span>{alert.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Matches */}
              <div className="dashboard-recent">
                <h3 className="dash-section-title">Partidos Recientes</h3>
                <div className="recent-matches-list">
                  {matches.slice(-5).reverse().map(match => {
                    const matchRatingsCount = Object.values(ratings)
                      .flat()
                      .filter(r => r.matchId === match.id).length
                    return (
                      <div key={match.id} className="recent-match-item">
                        <div className="recent-match-info">
                          <span className="recent-match-date">
                            {new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', {
                              day: 'numeric', month: 'short'
                            })}
                          </span>
                          <span className="recent-match-teams">
                            {match.teamWhite?.length || 0} vs {match.teamBlack?.length || 0}
                          </span>
                          <span className={`recent-match-winner ${match.winner || 'pending'}`}>
                            {match.winner === 'white'
                              ? 'Blanco'
                              : match.winner === 'black'
                                ? 'Negro'
                                : match.winner === 'tie'
                                  ? 'Empate'
                                  : 'Por jugar'}
                          </span>
                        </div>
                        <div className="recent-match-stats">
                          <span className="recent-match-ratings"><AppIcon name="star" size={12} /> {matchRatingsCount}</span>
                          <span className={`recent-match-status ${match.ratingsOpen !== false ? 'open' : 'closed'}`}>
                            {match.ratingsOpen !== false ? 'Abierto' : 'Cerrado'}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Activity Logs */}
              <div className="dashboard-activity">
                <h3 className="dash-section-title">Actividad Reciente</h3>
                <div className="activity-list compact">
                  {activityLogs.slice(0, 12).map(log => (
                    <div key={log.id} className="activity-item">
                      <span className="activity-type">{LOG_TYPE_LABELS[log.type] || log.type}</span>
                      <span className="activity-meta">{log.userEmail?.split('@')[0] || log.userName || 'Sistema'}</span>
                      <span className="activity-time">
                        {new Date(log.timestamp).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <aside className="dashboard-side-column">
              {/* Quick Actions */}
              <div className="dashboard-quick-actions">
                <h3 className="dash-section-title">Acciones Rápidas</h3>
                <div className="quick-actions-grid">
                  <button className="quick-action-btn" onClick={() => { matchBuilder.startNewMatch(); setActiveTab('new') }}>
                    <span className="qa-icon"><AppIcon name="plus" size={14} /></span>
                    <span>Nuevo Partido</span>
                  </button>
                  <button className="quick-action-btn" onClick={() => setActiveTab('players')}>
                    <span className="qa-icon"><AppIcon name="profile" size={14} /></span>
                    <span>Jugadores</span>
                  </button>
                  <button className="quick-action-btn" onClick={() => setActiveTab('users')}>
                    <span className="qa-icon"><AppIcon name="link" size={14} /></span>
                    <span>Vincular</span>
                    {pendingUsers.length > 0 && <span className="qa-badge">{pendingUsers.length}</span>}
                  </button>
                  <button className="quick-action-btn" onClick={() => setActiveTab('tools')}>
                    <span className="qa-icon"><AppIcon name="settings" size={14} /></span>
                    <span>Herramientas</span>
                  </button>
                </div>
              </div>

              {/* Top Raters */}
              <div className="dashboard-top-raters">
                <h3 className="dash-section-title">Usuarios Más Activos</h3>
                <div className="top-raters-list">
                  {(() => {
                    const raterCounts = {}
                    Object.values(ratings).flat().forEach(r => {
                      if (r.ratedBy) {
                        raterCounts[r.ratedBy] = (raterCounts[r.ratedBy] || 0) + 1
                      }
                    })
                    return Object.entries(raterCounts)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 5)
                      .map(([playerId, count], idx) => {
                        const userLink = Object.values(userLinks).find(l => l.playerId === playerId)
                        return (
                          <div key={playerId} className="top-rater-item">
                            <span className="top-rater-pos">{idx + 1}</span>
                            <AvatarImage
                              src={userLink?.userPhoto || getPlayerPhoto(playerId)}
                              name={getPlayerName(playerId)}
                              imgClassName="top-rater-avatar"
                              fallbackClassName="top-rater-avatar top-rater-avatar-fallback"
                            />
                            <span className="top-rater-name">{getPlayerName(playerId)}</span>
                            <span className="top-rater-count">{count} votos</span>
                          </div>
                        )
                      })
                  })()}
                </div>
              </div>
            </aside>
          </div>
        </section>
      )}

      {/* Admin: Tools Tab */}
      {activeTab === 'tools' && isAdmin && (
        <section className="stats-section tools-section">
          <h2 className="section-title">Operaciones y Moderación</h2>

          <div className="tools-grid">

            <div className="tools-category-header">
              <span className="tools-cat-icon"><AppIcon name="users" size={14} /></span>
              Usuarios &amp; Acceso
            </div>

            {/* Gestionar Admins */}
            <div className="tool-card">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="crown" size={16} /></span>
                <h3 className="tool-title">Administradores</h3>
              </div>
              <p className="tool-desc">Super Admin: {SUPER_ADMIN_EMAIL}</p>
              <div className="admin-list">
                {adminEmails.map(email => (
                  <div key={email} className="admin-item">
                    <span>{email}</span>
                    <button className="remove-btn" onClick={() => handleRemoveAdmin(email)}>×</button>
                  </div>
                ))}
              </div>
              <div className="add-admin-form">
                <input
                  type="email"
                  placeholder="email@ejemplo.com"
                  value={newAdminEmail}
                  onChange={e => setNewAdminEmail(e.target.value)}
                />
                <button onClick={handleAddAdmin} className="add-btn">Agregar</button>
              </div>
            </div>

            {/* Moderación Rápida */}
            <div className="tool-card">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="shield" size={16} /></span>
                <h3 className="tool-title">Moderación Rápida</h3>
              </div>
              <p className="tool-desc">Bloquear o desvincular</p>
              <div className="moderation-form">
                <select
                  className="block-user-select"
                  value={moderationUserId}
                  onChange={e => setModerationUserId(e.target.value)}
                >
                  <option value="">Seleccionar usuario...</option>
                  {Object.entries(userLinks).map(([uid, data]) => (
                    <option key={uid} value={uid}>{data.userName || data.userEmail}</option>
                  ))}
                </select>
                <div className="moderation-actions">
                  <button
                    className="block-btn"
                    onClick={() => {
                      if (!moderationUserId) return
                      if (blockedUsers.includes(moderationUserId)) {
                        unblockUser(moderationUserId)
                      } else {
                        blockUser(moderationUserId)
                      }
                    }}
                  >
                    {blockedUsers.includes(moderationUserId) ? 'Desbloquear' : 'Bloquear'}
                  </button>
                  <button
                    className="block-btn secondary"
                    onClick={() => unlinkUser(moderationUserId)}
                  >
                    Desvincular
                  </button>
                </div>
              </div>
              {blockedUsers.length > 0 ? (
                <div className="blocked-list">
                  {blockedUsers.map(userId => {
                    const userLink = Object.values(userLinks).find(l => l.odedBy === userId)
                    return (
                      <div key={userId} className="blocked-item">
                        <span>{userLink?.userName || userLink?.userEmail || userId}</span>
                        <button className="unblock-btn" onClick={() => unblockUser(userId)}>Desbloquear</button>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="no-data-text">Sin bloqueados</p>
              )}
            </div>

            {/* Rating Restrictions */}
            <div className="tool-card">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="star" size={16} /></span>
                <h3 className="tool-title">Restricciones de Calificación</h3>
              </div>
              <p className="tool-desc">Impedir que un usuario califique en general o en un partido específico</p>

              <div className="rating-restrict-form">
                <select
                  value={ratingBlockUserId}
                  onChange={e => setRatingBlockUserId(e.target.value)}
                  className="block-user-select"
                >
                  <option value="">Seleccionar usuario...</option>
                  {Object.entries(userLinks).map(([uid, data]) => (
                    <option key={uid} value={uid}>{data.userName || data.userEmail}</option>
                  ))}
                </select>

                <select
                  value={ratingBlockMatchId}
                  onChange={e => setRatingBlockMatchId(e.target.value)}
                  className="block-user-select"
                >
                  <option value="">Bloquear en todos los partidos</option>
                  {matches.slice(-10).reverse().map(match => (
                    <option key={match.id} value={match.id}>
                      {new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}
                      {' — '}
                      {match.teamWhite?.length ?? 0}v{match.teamBlack?.length ?? 0}
                    </option>
                  ))}
                </select>

                <div className="moderation-actions">
                  <button
                    className="block-btn"
                    disabled={!ratingBlockUserId}
                    onClick={() => blockRating(ratingBlockUserId, ratingBlockMatchId || null)}
                  >
                    Bloquear calificación
                  </button>
                  <button
                    className="block-btn secondary"
                    disabled={!ratingBlockUserId}
                    onClick={() => unblockRating(ratingBlockUserId, ratingBlockMatchId || null)}
                  >
                    Restaurar acceso
                  </button>
                </div>
              </div>

              {/* Currently restricted users */}
              {(ratingRestrictions?.users?.length > 0 || Object.values(ratingRestrictions?.perMatch || {}).some(arr => arr.length > 0)) && (
                <div className="blocked-list">
                  {(ratingRestrictions?.users || []).map(uid => {
                    const data = userLinks[uid]
                    return (
                      <div key={uid} className="blocked-item">
                        <span>{data?.userName || data?.userEmail || uid}</span>
                        <span className="blocked-tag">General</span>
                        <button className="unblock-btn" onClick={() => unblockRating(uid, null)}>Restaurar</button>
                      </div>
                    )
                  })}
                  {Object.entries(ratingRestrictions?.perMatch || {}).flatMap(([matchId, uids]) =>
                    uids.map(uid => {
                      const data = userLinks[uid]
                      const match = matches.find(m => m.id === matchId)
                      return (
                        <div key={`${matchId}-${uid}`} className="blocked-item">
                          <span>{data?.userName || uid}</span>
                          <span className="blocked-tag">
                            {match ? new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : matchId.slice(-4)}
                          </span>
                          <button className="unblock-btn" onClick={() => unblockRating(uid, matchId)}>Restaurar</button>
                        </div>
                      )
                    })
                  )}
                </div>
              )}
            </div>

            <div className="tools-category-header">
              <span className="tools-cat-icon"><AppIcon name="ball" size={14} /></span>
              Partidos &amp; Calificaciones
            </div>

            {/* Gestionar Partidos */}
            <div className="tool-card">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="ball" size={16} /></span>
                <h3 className="tool-title">Partidos</h3>
              </div>
              <p className="tool-desc">Abrir/cerrar calificaciones</p>
              <div className="matches-control-list">
                {matches.slice(-5).reverse().map(match => (
                  <div key={match.id} className="match-control-item">
                    <span className="match-control-date">
                      {new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}
                    </span>
                    <button
                      className={`match-toggle-btn ${match.ratingsOpen !== false ? 'open' : 'closed'}`}
                      onClick={() => toggleMatchRatings(match.id)}
                    >
                      {match.ratingsOpen !== false ? 'Abierto' : 'Cerrado'}
                    </button>
                    {match.winner && (
                      <button
                        className="match-toggle-btn"
                        onClick={async () => {
                          const confirmed = await askConfirmation({
                            title: 'Quitar ganador',
                            message: '¿Quitar el ganador? Si el partido tiene marcador, el marcador se queda guardado.',
                            confirmText: 'Quitar ganador',
                            tone: 'warning',
                          })
                          if (!confirmed) return
                          await updateDoc(doc(db, 'matches', match.id), { winner: '' })
                          await logActivity('match_reopen', { matchId: match.id })
                          showToast('success', 'Ganador eliminado')
                        }}
                      >
                        Quitar ganador
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Eliminar Calificaciones */}
            <div className="tool-card">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="trash" size={16} /></span>
                <h3 className="tool-title">Eliminar Calificaciones</h3>
              </div>
              <p className="tool-desc">Borrar todas las calificaciones de un partido</p>
              <select
                className="delete-ratings-select"
                onChange={async e => {
                  const matchId = e.target.value
                  if (!matchId) return
                  const match = matches.find(m => m.id === matchId)
                  const dateStr = match ? new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : matchId
                  const ratingCount = Object.values(ratings).flat().filter(r => r.matchId === matchId).length
                  const confirmed = await askConfirmation({
                    title: 'Eliminar calificaciones',
                    message: `¿Eliminar las ${ratingCount} calificaciones del partido del ${dateStr}? Esta acción no se puede deshacer.`,
                    confirmText: 'Eliminar',
                    tone: 'danger',
                  })
                  if (confirmed) await handleBulkDeleteRatings(matchId)
                  e.target.value = ''
                }}
              >
                <option value="">Seleccionar partido...</option>
                {matches.slice(-10).reverse().map(match => (
                  <option key={match.id} value={match.id}>
                    {new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}
                    {' - '}
                    {Object.values(ratings).flat().filter(r => r.matchId === match.id).length} calificaciones
                  </option>
                ))}
              </select>
            </div>

            <div className="tools-category-header">
              <span className="tools-cat-icon"><AppIcon name="settings" size={14} /></span>
              Sistema &amp; Configuración
            </div>

            {/* Configuración Liga */}
            <div className="tool-card">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="settings" size={16} /></span>
                <h3 className="tool-title">Configuración</h3>
              </div>
              <div className="config-form">
                <label>
                  <span>Votos mínimos para MVP</span>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={leagueSettings.mvpMinVotes}
                    onChange={async e => {
                      const val = parseInt(e.target.value) || 1
                      await setDoc(doc(db, 'settings', 'league'), { ...leagueSettings, mvpMinVotes: val })
                    }}
                  />
                </label>
              </div>
            </div>

            {/* Logs de actividad */}
            <div className="tool-card wide">
              <div className="tool-header">
                <span className="tool-icon"><AppIcon name="receipt" size={16} /></span>
                <h3 className="tool-title">Logs de Actividad</h3>
              </div>
              <p className="tool-desc">Últimos eventos del sistema</p>
              <div className="activity-list compact">
                {activityLogs.slice(0, 20).map(log => (
                  <div key={log.id} className="activity-item">
                    <span className="activity-type">{LOG_TYPE_LABELS[log.type] || log.type}</span>
                    <span className="activity-meta">{log.userEmail?.split('@')[0] || log.userName || 'Sistema'}</span>
                    <span className="activity-time">
                      {new Date(log.timestamp).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>
            </div>

          </div>
        </section>
      )}

      {/* Admin: All Ratings Tab */}
      {activeTab === 'allRatings' && isAdmin && (
        <section className="stats-section history-section">
          <h2 className="section-title">Historial de Calificaciones</h2>
          <p className="section-subtitle">Detalle de quién calificó a quién en cada partido</p>

          <div className="all-ratings-search-bar">
            <AppIcon name="search" size={15} />
            <input
              className="all-ratings-search-input"
              placeholder="Buscar por jugador o calificador..."
              value={allRatingsSearch}
              onChange={e => setAllRatingsSearch(e.target.value)}
            />
            {allRatingsSearch && (
              <button className="all-ratings-search-clear" onClick={() => setAllRatingsSearch('')}>×</button>
            )}
          </div>

          <div className="ratings-history">
            {[...matches].reverse().map(match => {
              const matchRatings = []
              Object.entries(ratings).forEach(([playerId, playerRatings]) => {
                playerRatings.filter(r => r.matchId === match.id).forEach(r => {
                  const raterLink = Object.values(userLinks).find(l => l.playerId === r.ratedBy)
                  matchRatings.push({
                    ...r,
                    ratedPlayerName: getPlayerName(playerId),
                    raterName: getPlayerName(r.ratedBy),
                    raterEmail: raterLink?.userEmail || 'Desconocido',
                    raterPhoto: raterLink?.userPhoto
                  })
                })
              })

              if (matchRatings.length === 0) return null

              // Group by rater
              const groupedByRater = {}
              matchRatings.forEach(r => {
                if (!groupedByRater[r.ratedBy]) {
                  groupedByRater[r.ratedBy] = {
                    raterName: r.raterName,
                    raterEmail: r.raterEmail,
                    raterPhoto: r.raterPhoto,
                    ratings: []
                  }
                }
                groupedByRater[r.ratedBy].ratings.push(r)
              })

              // Filter by search
              const q = allRatingsSearch.toLowerCase()
              if (q) {
                const matchesQuery = matchRatings.some(r =>
                  r.raterName?.toLowerCase().includes(q) ||
                  r.ratedPlayerName?.toLowerCase().includes(q) ||
                  r.raterEmail?.toLowerCase().includes(q)
                )
                if (!matchesQuery) return null
              }

              return (
                <div key={match.id} className="history-match-card">
                  <div className="history-match-header">
                    <div className="history-match-date">
                      <span className="history-day">
                        {new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric' })}
                      </span>
                      <span className="history-month">
                        {new Date(match.date + 'T12:00:00').toLocaleDateString('es-ES', { month: 'short' })}
                      </span>
                    </div>
                    <div className="history-match-info">
                      <span className="history-match-title">
                        {match.teamWhite?.length || 0} vs {match.teamBlack?.length || 0} • {match.venue}
                      </span>
                      <span className="history-match-stats">
                        {matchRatings.length} calificaciones • {Object.keys(groupedByRater).length} calificadores
                      </span>
                    </div>
                  </div>
                  
                  <div className="history-raters-list">
                    {Object.entries(groupedByRater).map(([raterId, raterData]) => (
                      <div key={raterId} className="history-rater-card">
                        <div className="history-rater-header">
                          {raterData.raterPhoto ? (
                            <img src={raterData.raterPhoto} alt="" className="history-rater-avatar" />
                          ) : (
                            <div className="history-rater-avatar-placeholder">
                              {raterData.raterName?.charAt(0) || '?'}
                            </div>
                          )}
                          <div className="history-rater-info">
                            <span className="history-rater-name">{raterData.raterName}</span>
                            <span className="history-rater-email">{raterData.raterEmail}</span>
                          </div>
                          {user?.email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() && (
                            <button
                              className="btn-icon btn-danger-ghost history-rater-delete"
                              title="Eliminar calificaciones de este usuario en este partido"
                              onClick={() => deleteRaterRatingsForMatch(raterId, raterData.raterName, match.id)}
                            >
                              <AppIcon name="trash" size={14} />
                            </button>
                          )}
                        </div>
                        <div className="history-ratings-grid">
                          {raterData.ratings.map((r, idx) => (
                            <div key={idx} className="history-rating-item">
                              <span className="history-rated-player">{r.ratedPlayerName}</span>
                              <span className={`history-rating-score ${getRatingClass(r.score)}`}>
                                {r.score}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Global Search Modal */}
      {showGlobalSearch && (
        <div className="modal-overlay" onClick={closeGlobalSearch}>
          <div
            className="modal global-search-modal modal-glass"
            role="dialog"
            aria-modal="true"
            aria-label="Búsqueda global"
            onClick={e => e.stopPropagation()}
          >
            <div className="global-search-input-wrap">
              <AppIcon name="search" size={16} className="global-search-icon" />
              <input
                ref={globalSearchInputRef}
                className="global-search-input"
                placeholder="Buscar jugador, partido o sección..."
                aria-label="Buscar jugador, partido o sección"
                value={globalSearchQuery}
                onChange={e => setGlobalSearchQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && globalSearchResults[0]) {
                    handleGlobalSearchSelect(globalSearchResults[0])
                  }
                }}
              />
              <button className="global-search-close" onClick={closeGlobalSearch} aria-label="Cerrar búsqueda">
                <AppIcon name="close" size={14} />
              </button>
            </div>
            <p className="global-search-hint">Consejo: usa Cmd/Ctrl + K para abrir esta búsqueda</p>
            <div className="global-search-results">
              {globalSearchResults.length > 0 ? globalSearchResults.map(item => (
                <button
                  key={item.id}
                  className={`global-search-item ${item.type}`}
                  onClick={() => handleGlobalSearchSelect(item)}
                >
                  <span className="global-search-item-icon">
                    <AppIcon
                      name={item.type === 'player' ? 'profile' : item.type === 'match' ? 'ball' : 'note'}
                      size={14}
                    />
                  </span>
                  <span className="global-search-item-text">
                    <span className="global-search-item-title">{item.title}</span>
                    <span className="global-search-item-subtitle">{item.subtitle}</span>
                  </span>
                </button>
              )) : (
                <div className="global-search-empty">Sin resultados para "{globalSearchQuery}"</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmDialog.open && (
        <div className="modal-overlay" onClick={() => resolveConfirmation(false)}>
          <div className="modal confirm-action-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{confirmDialog.title}</h2>
              <button className="modal-close" onClick={() => resolveConfirmation(false)}>×</button>
            </div>
            <p className="confirm-action-message">{confirmDialog.message}</p>
            <div className="modal-actions">
              <button className="cancel-btn" onClick={() => resolveConfirmation(false)}>
                {confirmDialog.cancelText}
              </button>
              <button
                className={`submit-btn confirm-action-btn ${confirmDialog.tone === 'warning' ? 'warning' : 'danger'}`}
                onClick={() => resolveConfirmation(true)}
              >
                {confirmDialog.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Login Modal */}
      {showLoginModal && <AdminLoginModal onClose={() => setShowLoginModal(false)} />}

      {/* Player Profile Modal */}
      <PlayerProfileModal 
        show={showPlayerProfile}
        playerId={selectedPlayerProfile}
        onClose={() => setShowPlayerProfile(false)}
        players={players}
        stats={stats}
        matches={matches}
        ratings={ratings}
        userLinks={userLinks}
        positionAnalytics={positionAnalytics}
        getPlayerPhoto={getPlayerPhoto}
        getPlayerName={getPlayerName}
      />

      {/* Player Add/Edit Modal */}
      {showPlayerModal && (
        <div className="modal-overlay" onClick={closePlayerModal}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{editingPlayerId ? 'Editar Jugador' : 'Nuevo Jugador'}</h2>
              <button className="modal-close" onClick={closePlayerModal}>×</button>
            </div>
            <div className="form-group">
              <label>Nombre</label>
              <input
                type="text"
                value={newPlayerName}
                onChange={e => setNewPlayerName(e.target.value)}
                placeholder="Nombre del jugador"
                autoFocus
              />
            </div>
            <div className="form-group">
              <label>Aliases (separados por coma)</label>
              <input
                type="text"
                value={newPlayerAliases}
                onChange={e => setNewPlayerAliases(e.target.value)}
                placeholder="Apodo1, Apodo2..."
              />
            </div>
            <div className="modal-actions">
              <button className="cancel-btn" onClick={closePlayerModal}>Cancelar</button>
              <button className="submit-btn" onClick={handleAddPlayer}>
                {editingPlayerId ? 'Guardar Cambios' : 'Crear Jugador'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pending User Modal */}
      {user && !userPlayer && !isAdmin && userLinksLoaded && <PendingUserModal />}

      {/* Rating Modal */}
      {showRatingModal && selectedMatch && (
        <div className="modal-overlay" onClick={closeRatingModal}>
          <div className="modal rating-modal" onClick={e => e.stopPropagation()}>
            {ratingSuccess ? (
              <div className="success-state">
                <div className="success-icon">✓</div>
                <h2>Calificaciones guardadas</h2>
                <p>Tus calificaciones se han guardado correctamente</p>
                <button className="submit-btn" onClick={closeRatingModal}>
                  Aceptar
                </button>
              </div>
            ) : (
              <>
                <div className="modal-header">
                  <h2>{hasMyRatings(selectedMatch.id) ? 'Editar' : 'Calificar'} Jugadores</h2>
                  <button className="modal-close" onClick={closeRatingModal}>
                    ×
                  </button>
                </div>
                <p className="modal-subtitle">
                  {formatDate(selectedMatch.date)} - {selectedMatch.venue}
                </p>

                <div className="rating-list">
                  {getPlayersToRate(selectedMatch).map(playerId => {
                    const rated = hasRatingValue(currentRatings, playerId)
                    const ratingValue = rated ? currentRatings[playerId] : 5
                    const ratingProgress = `${(ratingValue / 10) * 100}%`
                    const playerInputId = `rating-input-${playerId}`

                    return (
                      <div key={playerId} className={`rating-item ${rated ? 'filled' : ''}`}>
                        <div className="rating-item-top">
                          <div className="rating-player">
                            <AvatarImage
                              src={getPlayerPhoto(playerId)}
                              name={getPlayerName(playerId)}
                              imgClassName="player-avatar-img"
                              fallbackClassName="player-avatar"
                            />
                            <span>{getPlayerName(playerId)}</span>
                          </div>
                          <div className={`rating-score-badge ${rated ? 'filled' : ''}`}>
                            {rated ? ratingValue.toFixed(1) : '--'}
                          </div>
                        </div>

                        <div className="rating-input-row">
                          <label htmlFor={playerInputId} className="rating-input-label">
                            Nota
                          </label>
                          <input
                            id={playerInputId}
                            className="rating-decimal-input"
                            type="text"
                            inputMode="decimal"
                            placeholder="7.5 o 5,3"
                            value={ratingInputs[playerId] ?? ''}
                            onChange={e => handleRatingInputChange(playerId, e.target.value)}
                            onBlur={() => handleRatingInputBlur(playerId)}
                          />
                        </div>

                        <div className="rating-slider-row">
                          <span>0.0</span>
                          <input
                            className="rating-slider"
                            type="range"
                            min="0"
                            max="10"
                            step="0.1"
                            value={ratingValue}
                            style={{
                              background: `linear-gradient(90deg, rgba(122, 132, 255, 0.95) 0%, rgba(100, 181, 246, 0.9) ${ratingProgress}, rgba(255, 255, 255, 0.08) ${ratingProgress}, rgba(255, 255, 255, 0.08) 100%)`,
                            }}
                            onChange={e => handleRatingChange(playerId, e.target.value)}
                          />
                          <span>10.0</span>
                        </div>

                      </div>
                    )
                  })}
                </div>

                <div className="modal-actions rating-modal-actions">
                  <button className="cancel-btn" onClick={closeRatingModal}>
                    Cancelar
                  </button>
                  <button
                    className="submit-btn"
                    onClick={submitRatings}
                    disabled={Object.keys(currentRatings).length === 0}
                  >
                    {Object.keys(currentRatings).length < getPlayersToRate(selectedMatch).length
                      ? `Faltan ${getPlayersToRate(selectedMatch).length - Object.keys(currentRatings).length} jugadores`
                      : hasMyRatings(selectedMatch.id)
                        ? 'Actualizar'
                        : 'Guardar'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom Navigation */}
      {/* Floating Action Button - Admin Only */}
      {isAdmin && !['new', 'matches'].includes(activeTab) && (
        <FloatingActionButton
          menuItems={[
            { 
              label: 'Nuevo Partido', 
              icon: <AppIcon name="ball" size={14} />,
              onClick: () => { matchBuilder.startNewMatch(); setActiveTab('new') }
            },
            { 
              label: 'Agregar Jugador', 
              icon: <AppIcon name="profile" size={14} />,
              onClick: () => openAddEditPlayerModal()
            },
            { 
              label: 'Ver Dashboard', 
              icon: <AppIcon name="note" size={14} />,
              onClick: () => setActiveTab('dashboard')
            },
          ]}
          ariaLabel="Acciones rápidas"
        />
      )}

      <AssistantSheet
        open={statsAssistantOpen}
        onClose={() => setStatsAssistantOpen(false)}
        title="Pregúntale a Lucato"
        placeholder="¿Con quién gano más?"
        emptyHint="Pregunta por tus rachas, tus compañeros o cualquier número del grupo. Respondo con los datos del periodo que tengas seleccionado."
        linked={!!userPlayer}
        assistant={statsAssistant}
        chips={[
          '¿Cómo voy este periodo?',
          '¿Con quién gano más?',
          '¿Quién está en mejor racha?',
          '¿Quién es el mejor portero?',
        ]}
      />

      {/* Premium Toast Notification */}
      {toast && (
        <div className="toast-premium">
          <div className="toast-content">
            <span className="toast-icon">
              {toast.type === 'success' ? <AppIcon name="check" size={14} /> : toast.type === 'error' ? <AppIcon name="close" size={14} /> : <AppIcon name="info" size={14} />}
            </span>
            <span className="toast-message">{toast.message}</span>
          </div>
        </div>
      )}
    </div>
    </>
  )
}

export default App
