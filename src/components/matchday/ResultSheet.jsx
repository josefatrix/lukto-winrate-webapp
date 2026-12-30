/**
 * "Poner resultado": two goal counters and one button. The winner comes out of
 * the score, so there is nothing else to choose.
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AppIcon } from '../common'
import { MAX_GOALS, isValidScore, parseScore, winnerFromScore } from '../../utils/matchResult.js'

const OUTCOME = { white: 'Gana Blanco', black: 'Gana Negro', tie: 'Empate' }

function GoalCounter({ team, label, value, onChange, inputRef }) {
  const goals = parseScore(value) ?? 0
  return (
    <div className="rs-team">
      <span className="rs-team-name"><span className={`mh-team-dot ${team}`} />{label}</span>
      <div className="rs-counter">
        <button
          type="button"
          className="rs-step"
          onClick={() => onChange(String(Math.max(0, goals - 1)))}
          disabled={goals <= 0}
          aria-label={`Quitar gol a ${label}`}
        >
          −
        </button>
        <input
          ref={inputRef}
          className="rs-goals"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={2}
          value={value}
          placeholder="0"
          onFocus={e => e.target.select()}
          onChange={e => onChange(e.target.value.replace(/\D/g, ''))}
          aria-label={`Goles de ${label}`}
        />
        <button
          type="button"
          className="rs-step"
          onClick={() => onChange(String(Math.min(MAX_GOALS, goals + 1)))}
          disabled={goals >= MAX_GOALS}
          aria-label={`Sumar gol a ${label}`}
        >
          +
        </button>
      </div>
    </div>
  )
}

export function ResultSheet({ match, dateLabel, onSave, onClose }) {
  const stored = value => (parseScore(value) === null ? '' : String(value))
  const [white, setWhite] = useState(() => stored(match.scoreWhite))
  const [black, setBlack] = useState(() => stored(match.scoreBlack))
  const [saving, setSaving] = useState(false)
  const sheetRef = useRef(null)

  useEffect(() => {
    const previous = document.activeElement
    sheetRef.current?.focus()
    return () => previous?.focus?.()
  }, [])

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Nobody has touched the counters yet: 0–0 here means "empty", not a draw
  const untouched = white === '' && black === ''
  const scoreWhite = parseScore(white) ?? 0
  const scoreBlack = parseScore(black) ?? 0
  const valid = !untouched && isValidScore(scoreWhite) && isValidScore(scoreBlack)
  const outcome = OUTCOME[winnerFromScore(scoreWhite, scoreBlack)]

  const save = async () => {
    if (!valid || saving) return
    setSaving(true)
    const ok = await onSave(match, { scoreWhite, scoreBlack })
    if (ok) onClose()
    else setSaving(false)
  }

  return createPortal(
    <div className="rs-overlay" onClick={onClose}>
      <div
        ref={sheetRef}
        className="rs-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rs-title"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <div className="rs-head">
          <div>
            <h3 id="rs-title">¿Cómo quedó?</h3>
            <p>{dateLabel}</p>
          </div>
          <button type="button" className="rs-close" onClick={onClose} aria-label="Cerrar">
            <AppIcon name="close" size={16} />
          </button>
        </div>

        <GoalCounter team="white" label="Blanco" value={white} onChange={setWhite} />
        <GoalCounter team="black" label="Negro" value={black} onChange={setBlack} />

        <p className="rs-outcome" aria-live="polite">
          {untouched
            ? 'Suma los goles de cada equipo'
            : valid ? `${outcome} · ${scoreWhite}–${scoreBlack}` : `Máximo ${MAX_GOALS} goles por equipo`}
        </p>

        <button type="button" className="mh-btn primary block rs-save" onClick={save} disabled={!valid || saving}>
          {saving ? 'Guardando…' : 'Guardar resultado'}
        </button>
        {untouched && (
          <button type="button" className="rs-nil" onClick={() => { setWhite('0'); setBlack('0') }}>
            Quedó 0–0
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}
