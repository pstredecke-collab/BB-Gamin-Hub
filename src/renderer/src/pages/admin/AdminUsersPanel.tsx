import { useCallback, useEffect, useState } from 'react'
import { Eye, EyeOff, KeyRound, RefreshCw, ShieldCheck, UserPlus, Users } from 'lucide-react'
import type { Role, UserAdminView } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { formatDate, roleLabel } from '@/lib/format'
import { Avatar, Badge, EmptyState, Spinner, SpinnerBlock, Toggle } from '@/components/ui'
import { Modal } from '@/components/Modal'

function CreateUserModal({
  open,
  onClose,
  onCreated
}: {
  open: boolean
  onClose: () => void
  onCreated: () => Promise<void>
}): React.JSX.Element {
  const { toast } = useApp()
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState<Role>('member')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setUsername('')
    setDisplayName('')
    setRole('member')
    setPassword('')
    setRepeat('')
    setShow(false)
    setError(null)
    setSaving(false)
  }, [open])

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setError(null)
    if (password.length < 8 || !/[A-Za-zÄÖÜäöüß]/.test(password) || !/\d/.test(password)) {
      setError('Das Passwort muss mindestens 8 Zeichen sowie Buchstaben und eine Zahl enthalten.')
      return
    }
    if (password !== repeat) {
      setError('Die Passwörter stimmen nicht überein.')
      return
    }
    setSaving(true)
    try {
      const created = await api('users.create', { username: username.trim(), displayName: displayName.trim(), password, role })
      toast.success('Benutzer angelegt', `${created.displayName} (@${created.username}) kann sich jetzt anmelden.`)
      await onCreated()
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
      size="md"
      eyebrow="Benutzerverwaltung"
      title="Neues Mitglied anlegen"
      subtitle="Der Benutzer kann sich sofort mit dem hier vergebenen Passwort anmelden."
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="create-user-form" className="btn btn--primary" disabled={saving}>
            {saving && <Spinner size={15} />} Benutzer anlegen
          </button>
        </>
      }
    >
      <form id="create-user-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field-grid field-grid--2">
          <label className="field">
            <span className="field__label">Anzeigename</span>
            <input className="input" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={32} required disabled={saving} />
          </label>
          <label className="field">
            <span className="field__label">Benutzername</span>
            <input
              className="input"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="z. B. beere.lena"
              maxLength={24}
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={saving}
            />
            <span className="field__hint">3–24 Zeichen: Buchstaben, Zahlen, . _ -</span>
          </label>
        </div>
        <label className="field">
          <span className="field__label">Rolle</span>
          <select className="input" value={role} onChange={(event) => setRole(event.target.value as Role)} disabled={saving}>
            <option value="member">Mitglied – nutzt Server, Favoriten und Profil</option>
            <option value="moderator">Moderator – moderiert den Chat und verhängt Timeouts</option>
            <option value="admin">Administrator – verwaltet Server, Spiele, Benutzer und Inhalte</option>
          </select>
        </label>
        <div className="field-grid field-grid--2">
          <label className="field">
            <span className="field__label">Passwort</span>
            <div className="input-icon">
              <KeyRound size={16} />
              <input
                className="input"
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Min. 8 Zeichen mit Buchstabe & Zahl"
                autoComplete="new-password"
                disabled={saving}
              />
              <button type="button" className="input-icon__button" onClick={() => setShow((value) => !value)} aria-label={show ? 'Passwort verbergen' : 'Passwort anzeigen'} tabIndex={-1}>
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          <label className="field">
            <span className="field__label">Passwort wiederholen</span>
            <input
              className="input"
              type={show ? 'text' : 'password'}
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
              autoComplete="new-password"
              disabled={saving}
            />
          </label>
        </div>
      </form>
    </Modal>
  )
}

function ResetPasswordModal({
  user,
  onClose
}: {
  user: UserAdminView | null
  onClose: () => void
}): React.JSX.Element {
  const { toast } = useApp()
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setPassword('')
    setRepeat('')
    setShow(false)
    setError(null)
    setSaving(false)
  }, [user?.id])

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!user || saving) return
    setError(null)
    if (password.length < 8 || !/[A-Za-zÄÖÜäöüß]/.test(password) || !/\d/.test(password)) {
      setError('Das neue Passwort muss mindestens 8 Zeichen sowie Buchstaben und eine Zahl enthalten.')
      return
    }
    if (password !== repeat) {
      setError('Die Passwörter stimmen nicht überein.')
      return
    }
    setSaving(true)
    try {
      await api('users.resetPassword', { id: user.id, newPassword: password })
      toast.success('Passwort zurückgesetzt', `${user.displayName} muss sich mit dem neuen Passwort anmelden. Bestehende Sitzungen dieses Kontos wurden beendet.`)
      onClose()
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      closeDisabled={saving}
      size="sm"
      eyebrow="Passwort zurücksetzen"
      title={user ? `Neues Passwort für ${user.displayName}` : ''}
      subtitle="Bestehende Sitzungen dieses Kontos werden beendet. Teile das neue Passwort sicher mit der Person."
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="reset-password-form" className="btn btn--primary" disabled={saving}>
            {saving && <Spinner size={15} />} Passwort speichern
          </button>
        </>
      }
    >
      <form id="reset-password-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field">
          <span className="field__label">Neues Passwort</span>
          <div className="input-icon">
            <KeyRound size={16} />
            <input
              className="input"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Min. 8 Zeichen mit Buchstabe & Zahl"
              autoComplete="new-password"
              disabled={saving}
            />
            <button type="button" className="input-icon__button" onClick={() => setShow((value) => !value)} aria-label={show ? 'Passwort verbergen' : 'Passwort anzeigen'} tabIndex={-1}>
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </label>
        <label className="field">
          <span className="field__label">Passwort wiederholen</span>
          <input
            className="input"
            type={show ? 'text' : 'password'}
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
            autoComplete="new-password"
            disabled={saving}
          />
        </label>
      </form>
    </Modal>
  )
}

export function AdminUsersPanel(): React.JSX.Element {
  const { session, toast } = useApp()
  const [users, setUsers] = useState<UserAdminView[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [resetTarget, setResetTarget] = useState<UserAdminView | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const loadUsers = useCallback(async (): Promise<void> => {
    setLoading(true)
    setLoadError(null)
    try {
      setUsers(await api('users.list'))
    } catch (error) {
      setLoadError(getErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  const updateUser = async (user: UserAdminView, patch: { role?: Role; disabled?: boolean }): Promise<void> => {
    if (busyId !== null) return
    setBusyId(user.id)
    try {
      const updated = await api('users.update', { id: user.id, ...patch })
      setUsers((previous) => (previous ? previous.map((entry) => (entry.id === updated.id ? updated : entry)) : previous))
      if (patch.disabled !== undefined) {
        toast.success(updated.disabled ? 'Konto deaktiviert' : 'Konto aktiviert', updated.disabled ? `${updated.displayName} kann sich nicht mehr anmelden.` : `${updated.displayName} kann sich wieder anmelden.`)
      } else if (patch.role !== undefined) {
        toast.success('Rolle geändert', `${updated.displayName} ist jetzt ${roleLabel(updated.role, updated.isOwner)}.`)
      }
    } catch (error) {
      toast.error('Benutzer konnte nicht geändert werden', getErrorMessage(error))
    } finally {
      setBusyId(null)
    }
  }

  const adminCount = (users ?? []).filter((user) => user.role === 'admin' && !user.disabled).length
  const moderatorCount = (users ?? []).filter((user) => user.role === 'moderator' && !user.disabled).length
  const disabledCount = (users ?? []).filter((user) => user.disabled).length

  return (
    <div className="admin-panel">
      <div className="admin-panel__head">
        <div>
          <h3>
            <Users size={19} /> Benutzer & Rollen
          </h3>
          <p>
            {users?.length ?? 0} Konten · {adminCount} aktive Administratoren · {moderatorCount} Moderatoren · {disabledCount} deaktiviert. Rollen und
            Sperren werden bei jeder Aktion im Hauptprozess geprüft.
          </p>
        </div>
        <div className="admin-panel__head-actions">
          <button type="button" className="btn btn--ghost" onClick={() => void loadUsers()} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : undefined} /> Aktualisieren
          </button>
          <button type="button" className="btn btn--primary" onClick={() => setCreateOpen(true)}>
            <UserPlus size={17} /> Benutzer anlegen
          </button>
        </div>
      </div>

      {loadError ? (
        <EmptyState
          icon={Users}
          title="Benutzer konnten nicht geladen werden"
          text={loadError}
          action={
            <button type="button" className="btn btn--ghost" onClick={() => void loadUsers()}>
              Erneut versuchen
            </button>
          }
        />
      ) : loading && users === null ? (
        <SpinnerBlock label="Benutzer werden geladen …" />
      ) : (users ?? []).length === 0 ? (
        <EmptyState icon={Users} title="Keine Benutzer" text="Lege das erste Mitgliedskonto an." />
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-table--users">
            <thead>
              <tr>
                <th>Benutzer</th>
                <th>Rolle</th>
                <th>Status</th>
                <th>Mitglied seit</th>
                <th className="align-right">Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {(users ?? []).map((user) => {
                const isSelf = user.id === session?.user.id
                const isBusy = busyId === user.id
                return (
                  <tr key={user.id} className={user.disabled ? 'is-muted' : undefined}>
                    <td>
                      <div className="admin-user-cell">
                        <Avatar name={user.displayName} src={user.avatar} size={36} />
                        <div>
                          <strong>
                            {user.displayName}
                            {isSelf && <span className="self-tag">Du</span>}
                          </strong>
                          <span>@{user.username}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      {user.isOwner ? (
                        <div className="admin-user-role">
                          <Badge tone="violet" dot>
                            Inhaber
                          </Badge>
                          <span className="admin-user-role__note">Ersteller der App</span>
                        </div>
                      ) : (
                        <select
                          className="input input--compact"
                          value={user.role}
                          onChange={(event) => void updateUser(user, { role: event.target.value as Role })}
                          disabled={isSelf || isBusy}
                          title={isSelf ? 'Die eigene Rolle kann nicht geändert werden.' : 'Rolle ändern'}
                          aria-label={`Rolle von ${user.displayName}`}
                        >
                          <option value="admin">Administrator</option>
                          <option value="moderator">Moderator</option>
                          <option value="member">Mitglied</option>
                        </select>
                      )}
                    </td>
                    <td>
                      <div className="admin-user-status">
                        <span title={user.isOwner ? 'Der Inhaber-Account kann nicht deaktiviert werden.' : undefined}>
                          <Toggle
                            checked={!user.disabled}
                            onChange={(next) => void updateUser(user, { disabled: !next })}
                            disabled={isSelf || isBusy || user.isOwner}
                            label={`${user.displayName} aktivieren oder deaktivieren`}
                          />
                        </span>
                        <Badge tone={user.disabled ? 'muted' : 'success'} dot>
                          {user.disabled ? 'Deaktiviert' : 'Aktiv'}
                        </Badge>
                      </div>
                    </td>
                    <td>
                      <span className="admin-cell-main">{formatDate(user.createdAt)}</span>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--small"
                          onClick={() => setResetTarget(user)}
                          title="Neues Passwort vergeben"
                        >
                          <KeyRound size={14} /> Passwort
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="admin-note">
        <ShieldCheck size={14} />
        <span>
          Mindestens ein aktiver Administrator muss bestehen bleiben. Das eigene Konto kann weder deaktiviert noch herabgestuft
          werden. Der Inhaber-Account (Ersteller der App) kann weder herabgestuft noch deaktiviert werden. Wird ein Konto deaktiviert
          oder ein Passwort zurückgesetzt, enden dessen aktive Sitzungen sofort. Moderatoren dürfen den Chat moderieren (Nachrichten löschen) und
          Mitglieder für eine gewählte Zeit stummschalten. Chat-Banns und die Prüfung von Mitglieder-Servern bleiben Administratoren vorbehalten.
        </span>
      </div>

      <CreateUserModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={loadUsers} />
      <ResetPasswordModal user={resetTarget} onClose={() => setResetTarget(null)} />
    </div>
  )
}
