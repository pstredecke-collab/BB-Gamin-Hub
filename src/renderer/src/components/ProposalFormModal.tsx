import { useEffect, useMemo, useState } from 'react'
import type { GameId, GameRecord, ProposalInput, ServerProposal } from '@shared/types'
import { Modal } from './Modal'
import { Spinner } from './ui'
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
}

function emptyForm(game?: GameRecord): FormState {
  return {
    gameId: game?.id ?? 'minecraft',
    name: '',
    host: '',
    port: String(game?.defaultPort ?? ''),
    queryPort: String(game?.defaultQueryPort ?? ''),
    description: '',
    gameMode: ''
  }
}

export function ProposalFormModal({
  open,
  onClose,
  onCreated
}: {
  open: boolean
  onClose: () => void
  onCreated: (proposal: ServerProposal) => void
}): React.JSX.Element {
  const { games, toast } = useApp()
  const [form, setForm] = useState<FormState>(() => emptyForm(games.find((game) => game.enabled)))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectableGames = useMemo(() => games.filter((game) => game.enabled), [games])
  const selectedGame = games.find((game) => game.id === form.gameId)

  useEffect(() => {
    if (!open) return
    setError(null)
    setSaving(false)
    const firstEnabled = games.find((game) => game.enabled)
    setForm(emptyForm(firstEnabled))
    // Reset only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const update = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
    setForm((previous) => ({ ...previous, [key]: value }))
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
    const input: ProposalInput = {
      name: form.name.trim(),
      gameId: form.gameId,
      host: form.host.trim(),
      port,
      queryPort,
      description: form.description.trim(),
      gameMode: form.gameMode.trim()
    }
    setSaving(true)
    try {
      const created = await api('proposals.create', input)
      toast.success('Vorschlag eingereicht', 'Alle Mitglieder können jetzt für deinen Vorschlag abstimmen.')
      onCreated(created)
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
      eyebrow="Community-Vorschlag"
      title="Server vorschlagen"
      subtitle="Schlage einen echten Gameserver vor. Andere Mitglieder stimmen ab, ein Administrator nimmt ihn danach als Server auf."
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="proposal-form" className="btn btn--primary" disabled={saving || selectableGames.length === 0}>
            {saving && <Spinner size={16} />}
            Vorschlag einreichen
          </button>
        </>
      }
    >
      <form id="proposal-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        {selectableGames.length === 0 ? (
          <div className="form-notice">
            Alle Spiele sind deaktiviert. Ein Vorschlag ist erst möglich, wenn ein Administrator unter <strong>Admin → Spiele</strong>{' '}
            mindestens ein Spiel aktiviert.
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
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">
                  Spielmodus <small>(optional)</small>
                </span>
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
              <span className="field__label">
                Beschreibung <small>(optional)</small>
              </span>
              <textarea
                className="input textarea"
                rows={3}
                value={form.description}
                onChange={(event) => update('description', event.target.value)}
                placeholder="Was macht diesen Server interessant? Warum sollte die Community dafür stimmen?"
                maxLength={1000}
                disabled={saving}
              />
            </label>

            <div className="form-hint form-hint--small">
              <span>
                <strong>So geht es weiter:</strong> Nach dem Einreichen können alle Mitglieder für deinen Vorschlag stimmen. Ein
                Administrator prüft die Angaben und nimmt den Vorschlag als Server auf – erst dann erscheint er im Serverbrowser.
              </span>
            </div>
          </>
        )}
      </form>
    </Modal>
  )
}
