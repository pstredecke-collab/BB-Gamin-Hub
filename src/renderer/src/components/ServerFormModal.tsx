import { useEffect, useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import type { GameId, GameRecord, OwnServerInput, ServerInput, ServerWithStatus } from '@shared/types'
import { SERVER_TAGS, SERVER_TAG_LIMIT, type ServerTagId } from '@shared/serverTags'
import { cn } from '@/lib/format'
import { Modal } from './Modal'
import { Spinner, Toggle } from './ui'
import { api, getErrorMessage } from '@/lib/api'
import { useApp } from '@/context/AppContext'

interface FormState {
  gameId: GameId
  name: string
  host: string
  port: string
  queryPort: string
  description: string
  gameMode: string
  enabled: boolean
  tags: ServerTagId[]
}

function emptyForm(game?: GameRecord, initialGameId?: GameId | null): FormState {
  return {
    gameId: initialGameId ?? game?.id ?? 'minecraft',
    name: '',
    host: '',
    port: String(game?.defaultPort ?? ''),
    queryPort: String(game?.defaultQueryPort ?? ''),
    description: '',
    gameMode: '',
    enabled: true,
    tags: []
  }
}

export function ServerFormModal({
  open,
  server,
  games,
  initialGameId,
  memberMode = false,
  onClose,
  onSaved
}: {
  open: boolean
  server: ServerWithStatus | null
  games: GameRecord[]
  initialGameId?: GameId | null
  /** True when opened from „Server von Mitgliedern“: new servers belong to the current user. */
  memberMode?: boolean
  onClose: () => void
  onSaved?: (server: ServerWithStatus, mode: 'create' | 'edit') => void
}): React.JSX.Element {
  const { toast, reloadServers, refreshServerStatus, session } = useApp()
  const [form, setForm] = useState<FormState>(() => emptyForm(games[0], initialGameId))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mode: 'create' | 'edit' = server ? 'edit' : 'create'
  const isAdmin = session?.user.role === 'admin'
  const isOwnFlow = Boolean(memberMode) || !isAdmin
  const showEnabledSwitch = isAdmin && (mode === 'edit' || !isOwnFlow)

  const selectableGames = useMemo(
    () => games.filter((game) => game.enabled || (mode === 'edit' && game.id === server?.gameId)),
    [games, mode, server?.gameId]
  )
  const selectedGame = games.find((game) => game.id === form.gameId)

  useEffect(() => {
    if (!open) return
    setError(null)
    setSaving(false)
    if (server) {
      setForm({
        gameId: server.gameId,
        name: server.name,
        host: server.host,
        port: String(server.port),
        queryPort: String(server.queryPort),
        description: server.description,
        gameMode: server.gameMode,
        enabled: server.enabled,
        tags: [...server.tags]
      })
    } else {
      const preferred = initialGameId ? games.find((game) => game.id === initialGameId && game.enabled) : undefined
      const firstEnabled = preferred ?? games.find((game) => game.enabled)
      setForm(emptyForm(firstEnabled, initialGameId && preferred ? initialGameId : firstEnabled?.id))
    }
    // Reset only when the dialog opens or switches server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, server?.id])

  const update = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  const toggleTag = (tag: ServerTagId): void => {
    setForm((previous) => {
      if (previous.tags.includes(tag)) {
        return { ...previous, tags: previous.tags.filter((entry) => entry !== tag) }
      }
      if (previous.tags.length >= SERVER_TAG_LIMIT) return previous
      return { ...previous, tags: [...previous.tags, tag] }
    })
  }

  const handleGameChange = (gameId: GameId): void => {
    const game = games.find((entry) => entry.id === gameId)
    setForm((previous) => ({
      ...previous,
      gameId,
      port: game ? String(game.defaultPort) : previous.port,
      queryPort: game ? String(game.defaultQueryPort) : previous.queryPort
    }))
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setError(null)
    const port = Number(form.port)
    const queryPort = Number(form.queryPort)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError('Der Game-Port muss eine ganze Zahl zwischen 1 und 65535 sein.')
      return
    }
    if (!Number.isInteger(queryPort) || queryPort < 1 || queryPort > 65535) {
      setError('Der Abfrage-Port muss eine ganze Zahl zwischen 1 und 65535 sein.')
      return
    }
    const baseInput: OwnServerInput = {
      name: form.name.trim(),
      gameId: form.gameId,
      host: form.host.trim(),
      port,
      queryPort,
      description: form.description.trim(),
      gameMode: form.gameMode.trim(),
      tags: form.tags
    }
    setSaving(true)
    try {
      let saved: ServerWithStatus
      if (mode === 'edit' && server) {
        const input: ServerInput = {
          ...baseInput,
          enabled: showEnabledSwitch ? form.enabled : server.enabled
        }
        saved = await api('servers.update', { id: server.id, input })
      } else if (isOwnFlow) {
        saved = await api('servers.createOwn', baseInput)
      } else {
        saved = await api('servers.create', { ...baseInput, enabled: form.enabled })
      }
      await reloadServers()
      if (saved.reviewStatus === 'approved') void refreshServerStatus(saved.id)
      if (mode === 'edit') {
        if (saved.reviewStatus === 'pending') {
          toast.success('Änderungen gespeichert', 'Der Server wird erneut von einem Administrator geprüft, bevor er im Serverbrowser erscheint.')
        } else {
          toast.success('Server aktualisiert', 'Die Änderungen wurden gespeichert und der Status wird neu abgefragt.')
        }
      } else if (isOwnFlow) {
        if (saved.reviewStatus === 'pending') {
          toast.success(
            'Server eingetragen',
            'Dein Server wartet jetzt auf die Prüfung durch einen Administrator. Danach erscheint er unter „Server von Mitgliedern“ und im Serverbrowser.'
          )
        } else {
          toast.success(
            'Server eingetragen',
            'Dein Server ist jetzt unter „Server von Mitgliedern“ und im Serverbrowser zu sehen. Der Live-Status wird abgefragt.'
          )
        }
      } else {
        toast.success('Server hinzugefügt', 'Der Live-Status wird jetzt abgefragt.')
      }
      onSaved?.(saved, mode)
      onClose()
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={saving}
      size="lg"
      eyebrow={mode === 'edit' ? (isOwnFlow ? 'Server von Mitgliedern' : 'Serververwaltung') : isOwnFlow ? 'Server von Mitgliedern' : 'Neuer Gameserver'}
      title={mode === 'edit' ? 'Server bearbeiten' : isOwnFlow ? 'Eigenen Server eintragen' : 'Server hinzufügen'}
      subtitle={
        mode === 'edit'
          ? isOwnFlow && !isAdmin
            ? 'Änderungen werden erneut von einem Administrator geprüft; danach wird der Live-Status neu abgefragt.'
            : 'Änderungen an Adresse oder Ports setzen den Live-Status zurück.'
          : isOwnFlow
            ? isAdmin
              ? 'Trage die echten Daten deines eigenen Servers ein. Als Administrator wird er sofort freigegeben.'
              : 'Trage die echten Daten deines eigenen Servers ein. Ein Administrator prüft den Eintrag; danach erscheint er unter „Server von Mitgliedern“ und im Serverbrowser.'
            : 'Trage die echten Daten deines Servers ein. Es werden keine Server oder Statuswerte erfunden.'
      }
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="server-form" className="btn btn--primary" disabled={saving || selectableGames.length === 0}>
            {saving && <Spinner size={16} />}
            {mode === 'edit' ? 'Änderungen speichern' : isOwnFlow ? 'Server eintragen' : 'Server hinzufügen'}
          </button>
        </>
      }
    >
      <form id="server-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && <div className="form-error" role="alert">{error}</div>}

        {selectableGames.length === 0 ? (
          <div className="form-notice">
            {isOwnFlow && !isAdmin ? (
              'Derzeit ist kein Spiel für neue Server freigegeben. Bitte wende dich an einen Administrator.'
            ) : (
              <>
                Alle Spiele sind deaktiviert. Aktiviere zuerst unter <strong>Admin → Spiele</strong> mindestens ein Spiel.
              </>
            )}
          </div>
        ) : (
          <>
            <div className="field-grid field-grid--2">
              <label className="field">
                <span className="field__label">Spiel</span>
                <select
                  className="input"
                  value={form.gameId}
                  onChange={(event) => handleGameChange(event.target.value as GameId)}
                  disabled={saving}
                >
                  {selectableGames.map((game) => (
                    <option key={game.id} value={game.id}>
                      {game.name}
                      {!game.enabled ? ' (deaktiviert)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Spielmodus</span>
                <input
                  className="input"
                  value={form.gameMode}
                  onChange={(event) => update('gameMode', event.target.value)}
                  placeholder="z. B. Survival, Vanilla, Roleplay"
                  maxLength={48}
                  disabled={saving}
                />
              </label>
            </div>

            <label className="field">
              <span className="field__label">Servername</span>
              <input
                className="input"
                value={form.name}
                onChange={(event) => update('name', event.target.value)}
                placeholder="z. B. Beerenbande Survival"
                maxLength={60}
                required
                disabled={saving}
              />
            </label>

            <div className="field-grid field-grid--address">
              <label className="field">
                <span className="field__label">IP-Adresse oder Hostname</span>
                <input
                  className="input mono"
                  value={form.host}
                  onChange={(event) => update('host', event.target.value)}
                  placeholder="z. B. play.beerenbande.de oder 203.0.113.10"
                  maxLength={260}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  disabled={saving}
                />
              </label>
              <label className="field">
                <span className="field__label">Game-Port</span>
                <input
                  className="input mono"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(event) => update('port', event.target.value)}
                  required
                  disabled={saving}
                />
              </label>
              <label className="field">
                <span className="field__label">Abfrage-Port</span>
                <input
                  className="input mono"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={form.queryPort}
                  onChange={(event) => update('queryPort', event.target.value)}
                  required
                  disabled={saving}
                />
              </label>
            </div>

            {selectedGame && (
              <div className="form-hint">
                <span>
                  <strong>Statusabfrage ({selectedGame.queryProtocol}):</strong> {selectedGame.statusNote}
                </span>
              </div>
            )}

            <label className="field">
              <span className="field__label">Beschreibung</span>
              <textarea
                className="input textarea"
                rows={3}
                value={form.description}
                onChange={(event) => update('description', event.target.value)}
                placeholder="Was erwartet die Community auf diesem Server?"
                maxLength={1000}
                disabled={saving}
              />
            </label>

            <div className="field">
              <span className="field__label">
                Tags <small className="field__count">{form.tags.length} / {SERVER_TAG_LIMIT} ausgewählt</small>
              </span>
              <div className="tag-picker" role="group" aria-label="Server-Tags auswählen">
                {SERVER_TAGS.map((tag) => {
                  const active = form.tags.includes(tag.id)
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={cn('tag-option', active && 'is-active')}
                      aria-pressed={active}
                      onClick={() => toggleTag(tag.id)}
                      disabled={saving || (!active && form.tags.length >= SERVER_TAG_LIMIT)}
                      title={tag.hint}
                    >
                      {active && <Check size={13} />} {tag.label}
                    </button>
                  )
                })}
              </div>
              <span className="field__hint">
                Hilf anderen bei der Auswahl – wähle bis zu {SERVER_TAG_LIMIT} Tags. Mitglieder können zusätzlich nach Tags filtern und die Suche findet sie ebenfalls.
              </span>
            </div>

            {showEnabledSwitch ? (
              <div className="form-switch-row">
                <div>
                  <div className="form-switch-row__title">Server aktiv</div>
                  <div className="form-switch-row__hint">
                    Deaktivierte Server bleiben gespeichert, werden aber nicht abgefragt und können nicht verbunden werden.
                  </div>
                </div>
                <Toggle checked={form.enabled} onChange={(next) => update('enabled', next)} disabled={saving} label="Server aktiv" />
              </div>
            ) : mode === 'edit' && server && !server.enabled ? (
              <div className="form-notice">
                Dieser Server wurde von einem Administrator deaktiviert. Du kannst die Angaben ändern, ihn aber nicht selbst wieder aktivieren.
              </div>
            ) : null}
          </>
        )}
      </form>
    </Modal>
  )
}
