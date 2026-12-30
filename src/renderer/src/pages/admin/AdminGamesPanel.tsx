import { useEffect, useState } from 'react'
import { ChevronDown, Gamepad2, Info, Radio, Save, Wifi } from 'lucide-react'
import type { GameRecord } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { GAME_ART } from '@/lib/gameVisuals'
import { GameTile, Spinner, Toggle } from '@/components/ui'

function GameConfigCard({ game }: { game: GameRecord }): React.JSX.Element {
  const { reloadGames, toast } = useApp()
  const [description, setDescription] = useState(game.description)
  const [port, setPort] = useState(String(game.defaultPort))
  const [queryPort, setQueryPort] = useState(String(game.defaultQueryPort))
  const [launchPath, setLaunchPath] = useState(game.launchPath ?? '')
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)

  useEffect(() => {
    setDescription(game.description)
    setPort(String(game.defaultPort))
    setQueryPort(String(game.defaultQueryPort))
    setLaunchPath(game.launchPath ?? '')
    // Sync local drafts after the game record was saved/reloaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.updatedAt])

  const dirty =
    description.trim() !== game.description ||
    Number(port) !== game.defaultPort ||
    Number(queryPort) !== game.defaultQueryPort ||
    (game.id === 'minecraft' && (launchPath.trim() || null) !== game.launchPath)

  const toggleEnabled = async (next: boolean): Promise<void> => {
    if (toggling) return
    setToggling(true)
    try {
      await api('games.update', { id: game.id, input: { enabled: next } })
      await reloadGames()
      toast.success(
        next ? `${game.name} aktiviert` : `${game.name} deaktiviert`,
        next
          ? 'Bestehende Server dieses Spiels werden wieder abgefragt.'
          : 'Bestehende Server bleiben gespeichert, werden aber weder abgefragt noch verbunden.'
      )
    } catch (error) {
      toast.error('Spiel konnte nicht geändert werden', getErrorMessage(error))
    } finally {
      setToggling(false)
    }
  }

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving || !dirty) return
    const defaultPort = Number(port)
    const defaultQueryPort = Number(queryPort)
    if (!Number.isInteger(defaultPort) || defaultPort < 1 || defaultPort > 65535) {
      toast.error('Ungültiger Standard-Port', 'Der Game-Port muss zwischen 1 und 65535 liegen.')
      return
    }
    if (!Number.isInteger(defaultQueryPort) || defaultQueryPort < 1 || defaultQueryPort > 65535) {
      toast.error('Ungültiger Abfrage-Port', 'Der Abfrage-Port muss zwischen 1 und 65535 liegen.')
      return
    }
    setSaving(true)
    try {
      await api('games.update', {
        id: game.id,
        input: {
          description: description.trim(),
          defaultPort,
          defaultQueryPort,
          ...(game.id === 'minecraft' ? { launchPath: launchPath.trim() ? launchPath.trim() : null } : {})
        }
      })
      await reloadGames()
      toast.success(`${game.name} gespeichert`, 'Die Spielkonfiguration wurde aktualisiert. Standard-Ports gelten für neue Server.')
    } catch (error) {
      toast.error('Spielkonfiguration nicht gespeichert', getErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className={cn('panel game-admin-card', !game.enabled && 'is-disabled')}
      style={{ ['--game-accent' as string]: game.accent }}
      onSubmit={(event) => void save(event)}
    >
      <div className="game-admin-card__banner">
        <img src={GAME_ART[game.id]} alt="" aria-hidden="true" />
        <div className="game-admin-card__shade" />
        <div className="game-admin-card__title">
          <GameTile gameId={game.id} accent={game.accent} size="lg" muted={!game.enabled} />
          <div>
            <span>{game.shortName}</span>
            <h4>{game.name}</h4>
          </div>
        </div>
        <label className="game-admin-card__toggle">
          <span>{game.enabled ? 'Aktiv' : 'Deaktiviert'}</span>
          <Toggle
            checked={game.enabled}
            onChange={(next) => void toggleEnabled(next)}
            disabled={toggling}
            label={`${game.name} aktivieren oder deaktivieren`}
          />
        </label>
      </div>

      <div className="game-admin-card__body">
        <div className="game-admin-proto">
          <div>
            <span className="game-admin-proto__label">
              <Radio size={13} /> Statusabfrage
            </span>
            <strong>{game.queryProtocol}</strong>
          </div>
          <div>
            <span className="game-admin-proto__label">
              <Wifi size={13} /> Verbindungsweg
            </span>
            <strong>{game.connectMechanism}</strong>
          </div>
        </div>

        <label className="field">
          <span className="field__label">Beschreibung</span>
          <textarea
            className="input textarea"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={700}
            disabled={saving}
          />
        </label>

        <div className="field-grid field-grid--2">
          <label className="field">
            <span className="field__label">Standard Game-Port</span>
            <input
              className="input mono"
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(event) => setPort(event.target.value)}
              disabled={saving}
            />
          </label>
          <label className="field">
            <span className="field__label">Standard Abfrage-Port</span>
            <input
              className="input mono"
              type="number"
              min={1}
              max={65535}
              value={queryPort}
              onChange={(event) => setQueryPort(event.target.value)}
              disabled={saving}
            />
          </label>
        </div>
        <div className="form-hint form-hint--small">
          <Info size={14} /> {game.statusNote} Standard-Ports gelten für neue Server; bestehende Server behalten ihre eingetragenen
          Ports.
        </div>

        {game.id === 'minecraft' ? (
          <label className="field">
            <span className="field__label">Startprogramm für Quick Play <small>(optional)</small></span>
            <input
              className="input mono"
              value={launchPath}
              onChange={(event) => setLaunchPath(event.target.value)}
              placeholder="C:\Program Files\Java\jre-…\bin\javaw.exe"
              disabled={saving}
              spellCheck={false}
            />
            <span className="field__hint">{game.launchPathHint}</span>
          </label>
        ) : (
          <div className="form-hint form-hint--small">
            <Gamepad2 size={14} /> Für {game.name} ist kein lokaler Spielpfad nötig. Die Verbindung übergibt der Launcher direkt an
            Steam bzw. FiveM.
          </div>
        )}

        <details className="game-admin-card__more">
          <summary>
            Hinweise zu Verbindung & Status <ChevronDown size={15} />
          </summary>
          <p>
            <strong>Status:</strong> {game.statusNote}
          </p>
          <p>
            <strong>Verbindung:</strong> {game.connectNote}
          </p>
        </details>
      </div>

      <div className="game-admin-card__foot">
        <span className={dirty ? 'dirty-flag' : 'dirty-flag is-clean'}>{dirty ? 'Ungespeicherte Änderungen' : 'Gespeichert'}</span>
        <button type="submit" className="btn btn--primary btn--small" disabled={saving || !dirty}>
          {saving ? <Spinner size={14} /> : <Save size={14} />} Speichern
        </button>
      </div>
    </form>
  )
}

export function AdminGamesPanel(): React.JSX.Element {
  const { games } = useApp()
  return (
    <div className="admin-panel">
      <div className="admin-panel__head">
        <div>
          <h3>
            <Gamepad2 size={19} /> Spiele
          </h3>
          <p>
            Verwalte die fünf integrierten Spiele. Jedes Spiel besitzt einen eigenen Status- und Verbindungsadapter. Deaktivierte
            Spiele verschwinden nicht aus der Datenbank – ihre Server werden nur nicht mehr abgefragt oder verbunden.
          </p>
        </div>
      </div>
      <div className="games-admin-grid">
        {games.map((game) => (
          <GameConfigCard key={game.id} game={game} />
        ))}
      </div>
    </div>
  )
}
