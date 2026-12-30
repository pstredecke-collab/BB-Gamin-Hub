import { useEffect, useState } from 'react'
import { Info, Play, RefreshCw, Square, Wrench } from 'lucide-react'
import { DEFAULT_MAINTENANCE_MESSAGE } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { formatDateTime, formatRelative } from '@/lib/format'
import { Badge, Spinner } from '@/components/ui'

const MESSAGE_MAX = 300

export function AdminMaintenancePanel(): React.JSX.Element {
  const { maintenance, setMaintenanceMode, toast } = useApp()
  const [message, setMessage] = useState(maintenance.message)
  const [saving, setSaving] = useState(false)

  // Keep the field in sync when another admin or window changes the state.
  useEffect(() => {
    setMessage(maintenance.message)
  }, [maintenance.active, maintenance.message, maintenance.startedAt])

  const trimmed = message.trim()
  const changed = trimmed !== maintenance.message

  const start = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    const state = await setMaintenanceMode({ active: true, message: trimmed })
    setSaving(false)
    if (state) {
      toast.success('Wartungsmodus gestartet', 'Alle Mitglieder sehen jetzt den Wartungshinweis im Launcher.')
    }
  }

  const updateMessage = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    const state = await setMaintenanceMode({ active: true, message: trimmed })
    setSaving(false)
    if (state) {
      toast.success('Wartungsnachricht aktualisiert', 'Die neue Nachricht wird sofort bei allen Mitgliedern angezeigt.')
    }
  }

  const stop = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    const state = await setMaintenanceMode({ active: false })
    setSaving(false)
    if (state) {
      toast.success('Wartungsmodus beendet', 'Der Wartungshinweis wurde bei allen Mitgliedern ausgeblendet.')
    }
  }

  return (
    <div className="admin-panel">
      <div className="admin-panel__head">
        <div>
          <h3>
            <Wrench size={19} /> Wartungsmodus
          </h3>
          <p>
            Ein Klick genügt: Ist der Wartungsmodus aktiv, sehen alle Mitglieder sofort einen festen Wartungshinweis oben im
            Launcher (auch auf der Anmeldeseite). Alle Server zeigen „Wartung“ und „Verbinden“ ist gesperrt. Beim Beenden wird
            alles wieder freigegeben.
          </p>
        </div>
        {maintenance.active ? (
          <Badge tone="danger" dot pulse>
            Wartung läuft
          </Badge>
        ) : (
          <Badge tone="muted" dot>
            Kein Wartungsmodus
          </Badge>
        )}
      </div>

      <div className={maintenance.active ? 'admin-maintenance admin-maintenance--active' : 'admin-maintenance'}>
        <div className="admin-maintenance__status">
          <span className="admin-maintenance__icon" aria-hidden="true">
            <Wrench size={20} />
          </span>
          <div>
            <strong>{maintenance.active ? 'Wartungsarbeiten sind aktiv' : 'Aktuell läuft keine Wartung'}</strong>
            <span>
              {maintenance.active
                ? `${maintenance.startedBy ? `Gestartet von ${maintenance.startedBy}` : 'Gestartet'}${
                    maintenance.startedAt
                      ? ` · ${formatDateTime(maintenance.startedAt)} (${formatRelative(maintenance.startedAt)})`
                      : ''
                  }`
                : 'Beim Starten erscheint der Hinweis bei allen Konten und Fenstern dieser Installation.'}
            </span>
          </div>
        </div>

        <label className="field">
          <span className="field__label">
            Nachricht an alle <small>(optional)</small>
          </span>
          <textarea
            className="input textarea"
            rows={3}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder={DEFAULT_MAINTENANCE_MESSAGE}
            maxLength={MESSAGE_MAX}
            disabled={saving}
          />
          <span className="field__hint">
            {message.length}/{MESSAGE_MAX} Zeichen · Leer lassen für die Standardnachricht: „{DEFAULT_MAINTENANCE_MESSAGE}“
          </span>
        </label>

        <div className="admin-maintenance__actions">
          {maintenance.active ? (
            <>
              {changed && (
                <button type="button" className="btn btn--primary" onClick={() => void updateMessage()} disabled={saving}>
                  {saving ? <Spinner size={15} /> : <RefreshCw size={16} />} Nachricht aktualisieren
                </button>
              )}
              <button type="button" className="btn btn--danger" onClick={() => void stop()} disabled={saving}>
                {saving ? <Spinner size={15} /> : <Square size={15} />} Wartung beenden
              </button>
            </>
          ) : (
            <button type="button" className="btn btn--primary" onClick={() => void start()} disabled={saving}>
              {saving ? <Spinner size={15} /> : <Play size={16} />} Wartung starten
            </button>
          )}
        </div>
      </div>

      <div className="admin-note">
        <Info size={15} />
        <span>
          Der Wartungsmodus sperrt niemanden aus und stoppt keine Gameserver. Solange er aktiv ist, zeigen alle Server im Launcher
          den Status „Wartung“ und „Verbinden“ ist gesperrt – in allen Konten und Fenstern dieser Installation. Die echten
          Gameserver stellst du weiterhin über dein Server-Panel ab. Für Launcher auf anderen PCs wäre ein zentraler Server nötig.
        </span>
      </div>
    </div>
  )
}
