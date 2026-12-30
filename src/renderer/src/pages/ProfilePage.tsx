import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CalendarDays,
  Camera,
  Check,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Play,
  ShieldCheck,
  Star,
  Trash2,
  UserRound
} from 'lucide-react'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn, formatAddress, formatDate, formatRelative, gameName, roleLabel } from '@/lib/format'
import { Avatar, Badge, EmptyState, GameTile, Spinner } from '@/components/ui'

const MAX_AVATAR_BYTES = 2_000_000

export function ProfilePage(): React.JSX.Element {
  const { session, servers, recent, gamesById, updateProfileInfo, startConnect, toast, maintenance } = useApp()
  const [displayName, setDisplayName] = useState(session?.user.displayName ?? '')
  const [savingName, setSavingName] = useState(false)
  const [savingAvatar, setSavingAvatar] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [repeatPassword, setRepeatPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setDisplayName(session?.user.displayName ?? '')
  }, [session?.user.displayName])

  const favoriteCount = useMemo(() => servers.filter((server) => server.favorite && server.enabled).length, [servers])
  const successCount = useMemo(() => recent.filter((entry) => entry.success).length, [recent])

  if (!session) return <></>
  const { user } = session

  const handleAvatarFile = (file: File | undefined): void => {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('Nicht unterstütztes Bildformat', 'Bitte eine PNG-, JPEG- oder WebP-Datei wählen.')
      return
    }
    if (file.size > MAX_AVATAR_BYTES) {
      toast.error('Bild zu groß', 'Das Profilbild darf höchstens 2 MB groß sein.')
      return
    }
    const reader = new FileReader()
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return
      setSavingAvatar(true)
      const ok = await updateProfileInfo({ avatar: reader.result })
      setSavingAvatar(false)
      if (ok) toast.success('Profilbild aktualisiert')
    }
    reader.onerror = () => toast.error('Bild konnte nicht gelesen werden')
    reader.readAsDataURL(file)
  }

  const removeAvatar = async (): Promise<void> => {
    setSavingAvatar(true)
    const ok = await updateProfileInfo({ avatar: null })
    setSavingAvatar(false)
    if (ok) toast.success('Profilbild entfernt')
  }

  const saveDisplayName = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = displayName.trim()
    if (trimmed.length < 2) {
      toast.error('Anzeigename zu kurz', 'Der Anzeigename muss mindestens 2 Zeichen lang sein.')
      return
    }
    if (trimmed === user.displayName) return
    setSavingName(true)
    const ok = await updateProfileInfo({ displayName: trimmed })
    setSavingName(false)
    if (ok) toast.success('Anzeigename gespeichert')
  }

  const changePassword = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (changingPassword) return
    setPasswordError(null)
    if (newPassword.length < 8) {
      setPasswordError('Das neue Passwort muss mindestens 8 Zeichen lang sein.')
      return
    }
    if (!/[A-Za-zÄÖÜäöüß]/.test(newPassword) || !/\d/.test(newPassword)) {
      setPasswordError('Das neue Passwort muss Buchstaben und mindestens eine Zahl enthalten.')
      return
    }
    if (newPassword !== repeatPassword) {
      setPasswordError('Die neuen Passwörter stimmen nicht überein.')
      return
    }
    setChangingPassword(true)
    try {
      await api('auth.changePassword', { currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setRepeatPassword('')
      toast.success('Passwort geändert', 'Dein neues Passwort ist ab sofort gültig.')
    } catch (error) {
      setPasswordError(getErrorMessage(error))
    } finally {
      setChangingPassword(false)
    }
  }

  return (
    <div className="profile-page">
      <section className="profile-hero panel">
        <div className="profile-hero__cover" aria-hidden="true" />
        <div className="profile-hero__content">
          <div className="profile-avatar">
            <Avatar name={user.displayName} src={user.avatar} size={96} />
            <button
              type="button"
              className="profile-avatar__edit"
              onClick={() => fileInputRef.current?.click()}
              disabled={savingAvatar}
              title="Profilbild ändern"
              aria-label="Profilbild ändern"
            >
              {savingAvatar ? <Spinner size={16} /> : <Camera size={17} />}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="visually-hidden"
              onChange={(event) => {
                handleAvatarFile(event.target.files?.[0])
                event.target.value = ''
              }}
            />
          </div>
          <div className="profile-hero__info">
            <div className="profile-hero__badges">
              <Badge tone={user.role === 'admin' ? 'violet' : user.role === 'moderator' ? 'info' : 'default'} dot>
                {roleLabel(user.role, user.isOwner)}
              </Badge>
              {user.isOwner && <Badge tone="violet">Ersteller der App</Badge>}
              <span className="profile-hero__username">@{user.username}</span>
            </div>
            <h2>{user.displayName}</h2>
            <p>
              <CalendarDays size={14} /> Mitglied seit {formatDate(user.createdAt)}
            </p>
          </div>
          <div className="profile-hero__actions">
            <button type="button" className="btn btn--ghost" onClick={() => fileInputRef.current?.click()} disabled={savingAvatar}>
              <Camera size={15} /> Bild ändern
            </button>
            {user.avatar && (
              <button type="button" className="btn btn--ghost btn--danger-text" onClick={() => void removeAvatar()} disabled={savingAvatar}>
                <Trash2 size={15} /> Entfernen
              </button>
            )}
          </div>
        </div>
        <div className="profile-stats">
          <Link to="/favorites" className="profile-stat">
            <span className="profile-stat__icon">
              <Star size={17} />
            </span>
            <div>
              <strong>{favoriteCount}</strong>
              <span>{favoriteCount === 1 ? 'Favorit' : 'Favoriten'}</span>
            </div>
          </Link>
          <div className="profile-stat">
            <span className="profile-stat__icon">
              <Check size={17} />
            </span>
            <div>
              <strong>{successCount}</strong>
              <span>{successCount === 1 ? 'erfolgreiche Verbindung' : 'erfolgreiche Verbindungen'}</span>
            </div>
          </div>
          <div className="profile-stat">
            <span className="profile-stat__icon">
              <ShieldCheck size={17} />
            </span>
            <div>
              <strong>{roleLabel(user.role, user.isOwner)}</strong>
              <span>
                {user.isOwner
                  ? 'Ersteller der App · voller Zugriff auf die Verwaltung'
                  : user.role === 'admin'
                    ? 'voller Zugriff auf die Verwaltung'
                    : user.role === 'moderator'
                      ? 'darf den Chat moderieren und Timeouts verhängen'
                      : 'Mitgliedskonto'}
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="profile-columns">
        <div className="profile-col">
          <section className="panel form-panel">
            <div className="panel-head">
              <div>
                <span className="eyebrow">Konto</span>
                <h3>
                  <UserRound size={18} /> Persönliche Daten
                </h3>
              </div>
            </div>
            <form className="form" onSubmit={(event) => void saveDisplayName(event)}>
              <label className="field">
                <span className="field__label">Anzeigename</span>
                <input
                  className="input"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={32}
                  disabled={savingName}
                />
                <span className="field__hint">So sehen dich andere Mitglieder im Launcher.</span>
              </label>
              <label className="field">
                <span className="field__label">Benutzername</span>
                <input className="input" value={`@${user.username}`} disabled readOnly />
                <span className="field__hint">Der Benutzername kann nicht geändert werden.</span>
              </label>
              <div className="form-actions">
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={savingName || displayName.trim() === user.displayName || displayName.trim().length < 2}
                >
                  {savingName && <Spinner size={15} />} Anzeigename speichern
                </button>
              </div>
            </form>
          </section>

          <section className="panel form-panel">
            <div className="panel-head">
              <div>
                <span className="eyebrow">Sicherheit</span>
                <h3>
                  <KeyRound size={18} /> Passwort ändern
                </h3>
              </div>
            </div>
            <form className="form" onSubmit={(event) => void changePassword(event)}>
              {passwordError && (
                <div className="form-error" role="alert">
                  {passwordError}
                </div>
              )}
              <label className="field">
                <span className="field__label">Aktuelles Passwort</span>
                <div className="input-icon">
                  <KeyRound size={16} />
                  <input
                    className="input"
                    type={showPasswords ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    autoComplete="current-password"
                    disabled={changingPassword}
                  />
                </div>
              </label>
              <div className="field-grid field-grid--2">
                <label className="field">
                  <span className="field__label">Neues Passwort</span>
                  <div className="input-icon">
                    <KeyRound size={16} />
                    <input
                      className="input"
                      type={showPasswords ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      placeholder="Min. 8 Zeichen mit Buchstabe & Zahl"
                      autoComplete="new-password"
                      disabled={changingPassword}
                    />
                  </div>
                </label>
                <label className="field">
                  <span className="field__label">Neues Passwort wiederholen</span>
                  <div className="input-icon">
                    <KeyRound size={16} />
                    <input
                      className="input"
                      type={showPasswords ? 'text' : 'password'}
                      value={repeatPassword}
                      onChange={(event) => setRepeatPassword(event.target.value)}
                      autoComplete="new-password"
                      disabled={changingPassword}
                    />
                  </div>
                </label>
              </div>
              <label className="checkbox-inline">
                <input type="checkbox" checked={showPasswords} onChange={(event) => setShowPasswords(event.target.checked)} />
                {showPasswords ? <EyeOff size={15} /> : <Eye size={15} />}
                <span>Passwörter anzeigen</span>
              </label>
              <div className="form-actions">
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={changingPassword || !currentPassword || !newPassword || !repeatPassword}
                >
                  {changingPassword && <Spinner size={15} />} Passwort aktualisieren
                </button>
              </div>
            </form>
          </section>
        </div>

        <div className="profile-col">
          <section className="panel">
            <div className="panel-head">
              <div>
                <span className="eyebrow">Aktivität</span>
                <h3>
                  <History size={18} /> Letzte Verbindungen
                </h3>
              </div>
              <span className="panel-head__note">max. 20 Einträge</span>
            </div>
            {recent.length === 0 ? (
              <EmptyState
                icon={History}
                title="Noch keine Verbindungen"
                text="Starte über den Serverbrowser oder deine Favoriten deine erste Verbindung. Erfolgreiche und fehlgeschlagene Versuche werden hier festgehalten."
                action={
                  <Link to="/servers" className="btn btn--ghost">
                    <Play size={15} /> Serverbrowser öffnen
                  </Link>
                }
                compact
              />
            ) : (
              <ul className="history-list">
                {recent.map((entry) => {
                  const liveServer = entry.serverId !== null ? servers.find((server) => server.id === entry.serverId) : undefined
                  const game = gamesById[entry.gameId]
                  const canConnect = Boolean(liveServer && liveServer.enabled && (game?.enabled ?? true) && !maintenance.active)
                  return (
                    <li key={entry.id} className="history-row">
                      <GameTile gameId={entry.gameId} accent={game?.accent} size="sm" />
                      <div className="history-row__info">
                        <strong>{entry.serverName}</strong>
                        <span>
                          {game?.name ?? gameName(entry.gameId)} · <code>{formatAddress(entry.host, entry.port)}</code>
                        </span>
                      </div>
                      <div className="history-row__meta">
                        <Badge tone={entry.success ? 'success' : 'danger'} dot>
                          {entry.success ? 'Verbunden' : 'Fehlgeschlagen'}
                        </Badge>
                        <small title={entry.message}>
                          {formatRelative(entry.connectedAt)}
                        </small>
                      </div>
                      {liveServer && canConnect ? (
                        <button type="button" className="btn btn--ghost btn--small" onClick={() => void startConnect(liveServer)}>
                          <Play size={13} fill="currentColor" /> Verbinden
                        </button>
                      ) : (
                        <span className="history-row__gone">
                          {liveServer ? (maintenance.active ? 'Wartung' : 'Deaktiviert') : 'Server entfernt'}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="panel profile-tip">
            <span className="profile-tip__icon">
              <Star size={18} />
            </span>
            <div>
              <strong>Favoriten & Einstellungen</strong>
              <p>
                Deine Favoriten, letzte Verbindungen und persönlichen Einstellungen werden zu deinem Konto gespeichert. Unter{' '}
                <Link to="/settings" className="text-link">
                  Einstellungen
                </Link>{' '}
                kannst du Darstellung, Startverhalten und Datenexport verwalten.
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
