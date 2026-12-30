import { useEffect, useState } from 'react'
import { Check, Eye, EyeOff, Globe, Lock } from 'lucide-react'
import {
  VOICE_ROOM_NAME_MAX,
  VOICE_ROOM_NAME_MIN,
  VOICE_ROOM_PASSWORD_MAX,
  VOICE_ROOM_PASSWORD_MIN
} from '@shared/voice'
import type { VoiceRoom } from '@shared/types'
import { api, getErrorMessage } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import { cn } from '@/lib/format'
import { Modal } from './Modal'
import { Badge, Spinner } from './ui'

/**
 * Creates or edits a voice chat room. Rooms can be public (everyone can join) or
 * password protected. When editing a protected room, an empty password field keeps
 * the existing password.
 */
export function VoiceRoomModal({
  open,
  room,
  onClose,
  onCreated
}: {
  open: boolean
  room: VoiceRoom | null
  onClose: () => void
  onCreated?: (room: VoiceRoom, password?: string) => void
}): React.JSX.Element | null {
  const { toast } = useApp()
  const [name, setName] = useState('')
  const [isPublic, setIsPublic] = useState(true)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(room?.name ?? '')
    setIsPublic(room ? room.isPublic : true)
    setPassword('')
    setShowPassword(false)
    setSaving(false)
    setError(null)
  }, [open, room])

  if (!open) return null

  const editing = Boolean(room)
  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    const trimmedName = name.trim()
    if (trimmedName.length < VOICE_ROOM_NAME_MIN) {
      setError(`Der Name muss mindestens ${VOICE_ROOM_NAME_MIN} Zeichen lang sein.`)
      return
    }
    if (trimmedName.length > VOICE_ROOM_NAME_MAX) {
      setError(`Der Name darf höchstens ${VOICE_ROOM_NAME_MAX} Zeichen lang sein.`)
      return
    }
    if (!isPublic) {
      const needsPassword = !editing || !room?.hasPassword
      if (password === '' && needsPassword) {
        setError(`Passwortgeschützte Sprachchats brauchen ein Passwort (mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen).`)
        return
      }
      if (password !== '' && password.length < VOICE_ROOM_PASSWORD_MIN) {
        setError(`Das Passwort muss mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen lang sein.`)
        return
      }
    }
    setSaving(true)
    setError(null)
    try {
      if (room) {
        const updated = await api('voice.update', {
          id: room.id,
          name: trimmedName,
          isPublic,
          password: !isPublic && password !== '' ? password : undefined
        })
        toast.success('Sprachchat gespeichert', `„${updated.name}“ wurde aktualisiert.`)
        onCreated?.(updated)
        onClose()
      } else {
        const created = await api('voice.create', {
          name: trimmedName,
          isPublic,
          password: !isPublic ? password : undefined
        })
        toast.success('Sprachchat erstellt', `„${created.name}“ ist jetzt verfügbar.`)
        onCreated?.(created, !isPublic ? password : undefined)
        onClose()
      }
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
      size="md"
      eyebrow={editing ? 'Sprachchat bearbeiten' : 'Neuer Sprachchat'}
      title={editing ? `„${room?.name}“ bearbeiten` : 'Sprachchat erstellen'}
      subtitle={
        editing
          ? 'Ändere Name, Sichtbarkeit oder Passwort deines Sprachchats. Laufende Gespräche bleiben verbunden.'
          : 'Erstelle deinen eigenen Sprachchat – offen für alle oder mit Passwort geschützt. Ohne Textkanäle, nur Sprache.'
      }
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="voice-room-form" className="btn btn--primary" disabled={saving}>
            {saving ? <Spinner size={16} /> : isPublic ? <Globe size={15} /> : <Lock size={15} />}
            {editing ? 'Speichern' : 'Erstellen & beitreten'}
          </button>
        </>
      }
    >
      <form id="voice-room-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <label className="field">
          <span className="field__label">
            Name des Sprachchats{' '}
            <small className="field__count">
              {name.length} / {VOICE_ROOM_NAME_MAX}
            </small>
          </span>
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="z. B. Feierabendrunde"
            maxLength={VOICE_ROOM_NAME_MAX}
            autoFocus
            disabled={saving}
          />
        </label>

        <div className="status-picker" role="radiogroup" aria-label="Sichtbarkeit wählen">
          <button
            type="button"
            role="radio"
            aria-checked={isPublic}
            className={cn('status-option', isPublic && 'is-active')}
            onClick={() => setIsPublic(true)}
            disabled={saving}
          >
            <span className="status-option__mark is-success" aria-hidden="true" />
            <span className="status-option__text">
              <span className="status-option__title">
                <strong>Öffentlich</strong>
                <Badge tone="success">Jeder kann beitreten</Badge>
              </span>
              <span className="status-option__desc">Der Sprachchat erscheint für alle Mitglieder und ist ohne Passwort beizutreten.</span>
            </span>
            {isPublic && <Check size={16} className="status-option__check" aria-hidden="true" />}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!isPublic}
            className={cn('status-option', !isPublic && 'is-active')}
            onClick={() => setIsPublic(false)}
            disabled={saving}
          >
            <span className="status-option__mark is-warning" aria-hidden="true" />
            <span className="status-option__text">
              <span className="status-option__title">
                <strong>Passwortgeschützt</strong>
                <Badge tone="warning">Nur mit Passwort</Badge>
              </span>
              <span className="status-option__desc">
                Nur wer das Passwort kennt, kann beitreten. Du kannst das Passwort jederzeit ändern oder entfernen.
              </span>
            </span>
            {!isPublic && <Check size={16} className="status-option__check" aria-hidden="true" />}
          </button>
        </div>

        {!isPublic && (
          <label className="field">
            <span className="field__label">Passwort</span>
            <span className="voice-password-field">
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={
                  editing && room?.hasPassword ? 'Leer lassen, um das bestehende Passwort zu behalten' : `Mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen`
                }
                maxLength={VOICE_ROOM_PASSWORD_MAX}
                autoComplete="new-password"
                disabled={saving}
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                title={showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                disabled={saving}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </span>
            <span className="field__hint">
              {editing && room?.hasPassword
                ? 'Leer lassen, um das bestehende Passwort zu behalten. Gib ein neues Passwort ein, um es zu ändern.'
                : `Mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen. Das Passwort wird verschlüsselt gespeichert und nie angezeigt.`}
            </span>
          </label>
        )}

        {isPublic && editing && room?.hasPassword && (
          <div className="access-info">
            <Globe size={15} />
            <span>Wenn du auf Öffentlich umstellst, wird das bisherige Passwort entfernt und jeder kann beitreten.</span>
          </div>
        )}
      </form>
    </Modal>
  )
}
