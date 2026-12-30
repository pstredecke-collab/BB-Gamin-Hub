import { useCallback, useEffect, useState } from 'react'
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react'
import type { AnnouncementInput, AnnouncementLevel, LauncherAnnouncement } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import {
  announcementLevelLabel,
  announcementTone,
  formatDateTime,
  formatRelative,
  fromDateTimeLocal,
  isAnnouncementExpired,
  toDateTimeLocal
} from '@/lib/format'
import { Badge, EmptyState, Spinner, SpinnerBlock, Toggle } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { ConfirmDialog } from '@/components/ConfirmDialog'

function AnnouncementFormModal({
  open,
  item,
  onClose,
  onSaved
}: {
  open: boolean
  item: LauncherAnnouncement | null
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const { toast, reloadAnnouncements } = useApp()
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [level, setLevel] = useState<AnnouncementLevel>('info')
  const [active, setActive] = useState(true)
  const [expiresAt, setExpiresAt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(item?.title ?? '')
    setMessage(item?.message ?? '')
    setLevel(item?.level ?? 'info')
    setActive(item?.active ?? true)
    setExpiresAt(toDateTimeLocal(item?.expiresAt))
    setError(null)
    setSaving(false)
  }, [open, item?.id, item?.expiresAt])

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setError(null)
    const input: AnnouncementInput = {
      title: title.trim(),
      message: message.trim(),
      level,
      active,
      expiresAt: fromDateTimeLocal(expiresAt)
    }
    setSaving(true)
    try {
      if (item) await api('announcements.update', { id: item.id, input })
      else await api('announcements.create', input)
      toast.success(item ? 'Ankündigung aktualisiert' : 'Ankündigung veröffentlicht', active ? 'Das Banner erscheint bei allen Mitgliedern im Launcher.' : 'Die Ankündigung ist gespeichert, aber inaktiv.')
      await reloadAnnouncements()
      await onSaved()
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
      eyebrow="Launcher-Ankündigung"
      title={item ? 'Ankündigung bearbeiten' : 'Neue Ankündigung'}
      subtitle="Aktive Ankündigungen erscheinen als Banner oben im Launcher – für alle Mitglieder, bis sie ablaufen oder deaktiviert werden."
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="announcement-form" className="btn btn--primary" disabled={saving}>
            {saving && <Spinner size={15} />} {item ? 'Änderungen speichern' : 'Ankündigung speichern'}
          </button>
        </>
      }
    >
      <form id="announcement-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <label className="field">
          <span className="field__label">Titel</span>
          <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="z. B. Wartung heute Abend" maxLength={100} required disabled={saving} />
        </label>
        <label className="field">
          <span className="field__label">Nachricht</span>
          <textarea className="input textarea" rows={3} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Kurze, klare Information für alle Mitglieder." maxLength={600} required disabled={saving} />
        </label>
        <div className="field-grid field-grid--2">
          <label className="field">
            <span className="field__label">Art</span>
            <select className="input" value={level} onChange={(event) => setLevel(event.target.value as AnnouncementLevel)} disabled={saving}>
              <option value="info">Info – neutrale Hinweise</option>
              <option value="warning">Wichtig – erhöhte Aufmerksamkeit</option>
              <option value="maintenance">Wartung – Ausfälle angekündigt</option>
              <option value="update">Update – neue Launcher-Version</option>
            </select>
          </label>
          <label className="field">
            <span className="field__label">Gültig bis <small>(optional)</small></span>
            <input className="input" type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} disabled={saving} />
            <span className="field__hint">Leer lassen = unbegrenzt gültig.</span>
          </label>
        </div>
        <div className="form-switch-row">
          <div>
            <div className="form-switch-row__title">Sofort aktiv</div>
            <div className="form-switch-row__hint">Deaktivierte Ankündigungen werden gespeichert, aber nicht angezeigt.</div>
          </div>
          <Toggle checked={active} onChange={setActive} disabled={saving} label="Ankündigung aktiv" />
        </div>
      </form>
    </Modal>
  )
}

export function AdminAnnouncementsPanel(): React.JSX.Element {
  const { announcements, reloadAnnouncements, toast } = useApp()
  const [items, setItems] = useState<LauncherAnnouncement[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<LauncherAnnouncement | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<LauncherAnnouncement | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setItems(await api('announcements.list', { includeInactive: true }))
    } catch (error) {
      toast.error('Ankündigungen konnten nicht geladen werden', getErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announcements])

  const openCreate = (): void => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (item: LauncherAnnouncement): void => {
    setEditing(item)
    setFormOpen(true)
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api('announcements.delete', { id: deleteTarget.id })
      toast.success('Ankündigung gelöscht', `„${deleteTarget.title}“ wurde entfernt.`)
      setDeleteTarget(null)
      await Promise.all([reloadAnnouncements(), load()])
    } catch (error) {
      toast.error('Löschen fehlgeschlagen', getErrorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  const list = items ?? []
  const activeNow = list.filter((item) => item.active && !isAnnouncementExpired(item)).length

  return (
    <div className="admin-panel">
      <div className="admin-panel__head">
        <div>
          <h3>
            <Megaphone size={19} /> Launcher-Ankündigungen
          </h3>
          <p>
            {list.length} {list.length === 1 ? 'Ankündigung' : 'Ankündigungen'} gespeichert · {activeNow} derzeit sichtbar. Banner erscheinen
            oberhalb der Seite und können von jedem Mitglied ausgeblendet werden.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={openCreate}>
          <Plus size={17} /> Ankündigung erstellen
        </button>
      </div>

      {loading && items === null ? (
        <SpinnerBlock label="Ankündigungen werden geladen …" />
      ) : list.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="Keine Launcher-Ankündigungen"
          text="Informiere alle Mitglieder über Wartungen, wichtige Hinweise oder neue Launcher-Versionen."
          action={
            <button type="button" className="btn btn--primary" onClick={openCreate}>
              <Plus size={16} /> Erste Ankündigung erstellen
            </button>
          }
        />
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-table--announcements">
            <thead>
              <tr>
                <th>Ankündigung</th>
                <th>Status</th>
                <th>Gültig bis</th>
                <th>Erstellt</th>
                <th className="align-right">Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {list.map((item) => {
                const expired = isAnnouncementExpired(item)
                return (
                  <tr key={item.id} className={!item.active || expired ? 'is-muted' : undefined}>
                    <td>
                      <div className="admin-announcement-cell">
                        <Badge tone={announcementTone(item.level)}>{announcementLevelLabel(item.level)}</Badge>
                        <strong>{item.title}</strong>
                        <span>{item.message}</span>
                      </div>
                    </td>
                    <td>
                      {!item.active ? (
                        <Badge tone="muted" dot>
                          Inaktiv
                        </Badge>
                      ) : expired ? (
                        <Badge tone="muted" dot>
                          Abgelaufen
                        </Badge>
                      ) : (
                        <Badge tone="success" dot pulse>
                          Sichtbar
                        </Badge>
                      )}
                    </td>
                    <td>
                      <span className="admin-cell-main">{item.expiresAt ? formatDateTime(item.expiresAt) : 'Unbegrenzt'}</span>
                      {item.expiresAt && <small className="admin-cell-sub">{expired ? 'Abgelaufen' : formatRelative(item.expiresAt)}</small>}
                    </td>
                    <td>
                      <span className="admin-cell-main">{formatRelative(item.createdAt)}</span>
                      <small className="admin-cell-sub">{formatDateTime(item.createdAt)}</small>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <button type="button" className="icon-btn" onClick={() => openEdit(item)} title="Bearbeiten" aria-label="Bearbeiten">
                          <Pencil size={16} />
                        </button>
                        <button type="button" className="icon-btn icon-btn--danger" onClick={() => setDeleteTarget(item)} title="Löschen" aria-label="Löschen">
                          <Trash2 size={16} />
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

      <AnnouncementFormModal open={formOpen} item={editing} onClose={() => setFormOpen(false)} onSaved={load} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Ankündigung löschen?"
        text={deleteTarget ? `„${deleteTarget.title}“ wird dauerhaft entfernt und erscheint nicht mehr im Launcher.` : ''}
        confirmLabel="Endgültig löschen"
        tone="danger"
        loading={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
