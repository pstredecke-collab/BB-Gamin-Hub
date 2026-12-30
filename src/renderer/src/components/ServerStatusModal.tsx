import { useEffect, useState } from 'react'
import { Check, Flag } from 'lucide-react'
import {
  SERVER_CONDITIONS,
  SERVER_CONDITION_META,
  SERVER_CONDITION_NOTE_MAX,
  type ServerCondition
} from '@shared/serverConditions'
import type { ServerWithStatus } from '@shared/types'
import { api, getErrorMessage } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import { cn } from '@/lib/format'
import { Modal } from './Modal'
import { Badge, Spinner } from './ui'

/**
 * Lets the owner of a server (or an administrator) pick a visible status such as
 * „Wartung“ or „Im Aufbau“ and an optional short note. The real live status stays
 * untouched; blocking statuses disable joining.
 */
export function ServerStatusModal({
  server,
  onClose,
  onSaved
}: {
  server: ServerWithStatus | null
  onClose: () => void
  onSaved?: (server: ServerWithStatus) => void
}): React.JSX.Element | null {
  const { toast, reloadServers } = useApp()
  const [condition, setCondition] = useState<ServerCondition>('normal')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const serverId = server?.id ?? null
  const serverCondition = server?.condition ?? 'normal'
  const serverNote = server?.conditionNote ?? ''

  useEffect(() => {
    if (serverId === null) return
    setCondition(serverCondition)
    setNote(serverNote)
    setSaving(false)
    setError(null)
  }, [serverId, serverCondition, serverNote])

  if (!server) return null

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const saved = await api('servers.setStatus', { id: server.id, condition, note: note.trim() })
      await reloadServers()
      toast.success('Serverstatus gespeichert', `„${server.name}“ steht jetzt auf „${SERVER_CONDITION_META[condition].label}“.`)
      onSaved?.(saved)
      onClose()
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      closeDisabled={saving}
      size="lg"
      eyebrow="Serverstatus"
      title={`Status für „${server.name}“`}
      subtitle="Lege fest, wie andere Mitglieder den Server sehen. Der echte Live-Status (Online/Offline) bleibt unabhängig davon sichtbar."
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="server-status-form" className="btn btn--primary" disabled={saving}>
            {saving ? <Spinner size={16} /> : <Flag size={15} />}
            Status speichern
          </button>
        </>
      }
    >
      <form id="server-status-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="status-picker" role="radiogroup" aria-label="Serverstatus wählen">
          {SERVER_CONDITIONS.map((id) => {
            const meta = SERVER_CONDITION_META[id]
            const active = condition === id
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('status-option', active && 'is-active')}
                onClick={() => setCondition(id)}
                disabled={saving}
              >
                <span className={cn('status-option__mark', `is-${meta.tone}`)} aria-hidden="true" />
                <span className="status-option__text">
                  <span className="status-option__title">
                    <strong>{meta.label}</strong>
                    <Badge tone={meta.blocksConnect ? 'muted' : 'success'}>
                      {meta.blocksConnect ? 'Beitritt gesperrt' : 'Beitritt möglich'}
                    </Badge>
                  </span>
                  <span className="status-option__desc">{meta.description}</span>
                </span>
                {active && <Check size={16} className="status-option__check" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
        <label className="field">
          <span className="field__label">
            Kurzer Hinweis{' '}
            <small className="field__count">
              {note.length} / {SERVER_CONDITION_NOTE_MAX}
            </small>
          </span>
          <input
            className="input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="z. B. Neue Map ab Freitag"
            maxLength={SERVER_CONDITION_NOTE_MAX}
            disabled={saving}
          />
          <span className="field__hint">
            Optional. Der Hinweis erscheint zusammen mit dem Status auf der Serverkarte und in den Details.
          </span>
        </label>
      </form>
    </Modal>
  )
}
