import { useState } from 'react'
import { Check, Eye, Flag, Info, KeyRound, Pencil, Plus, Server as ServerIcon, ShieldCheck, Trash2, X } from 'lucide-react'
import type { ServerWithStatus } from '@shared/types'
import { SERVER_CONDITION_META } from '@shared/serverConditions'
import { SERVER_ACCESS_META } from '@shared/serverAccess'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { formatAddress, formatPlayers, formatRelative, gameName } from '@/lib/format'
import { Badge, EmptyState, GameTile, Toggle } from '@/components/ui'
import { StatusPill } from '@/components/StatusPill'
import { ServerFormModal } from '@/components/ServerFormModal'
import { ServerDetailsModal } from '@/components/ServerDetailsModal'
import { ServerStatusModal } from '@/components/ServerStatusModal'
import { ServerAccessModal } from '@/components/ServerAccessModal'
import { ConfirmDialog } from '@/components/ConfirmDialog'

export function AdminServersPanel(): React.JSX.Element {
  const { servers, games, gamesById, reloadServers, refreshServerStatus, startConnect, toast } = useApp()
  const [formOpen, setFormOpen] = useState(false)
  const [editingServer, setEditingServer] = useState<ServerWithStatus | null>(null)
  const [statusServerId, setStatusServerId] = useState<number | null>(null)
  const [accessServerId, setAccessServerId] = useState<number | null>(null)
  const [detailServerId, setDetailServerId] = useState<number | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ServerWithStatus | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [toggleBusyId, setToggleBusyId] = useState<number | null>(null)
  const [rejectTarget, setRejectTarget] = useState<ServerWithStatus | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reviewBusyId, setReviewBusyId] = useState<number | null>(null)

  const pendingServers = servers.filter((server) => server.reviewStatus === 'pending')
  const approvedServers = servers.filter((server) => server.reviewStatus === 'approved')
  const detailServer = detailServerId !== null ? servers.find((server) => server.id === detailServerId) ?? null : null
  const statusServer = statusServerId !== null ? servers.find((server) => server.id === statusServerId) ?? null : null
  const accessServer = accessServerId !== null ? servers.find((server) => server.id === accessServerId) ?? null : null
  const activeCount = approvedServers.filter((server) => server.enabled).length
  const memberCount = approvedServers.filter((server) => server.ownerId !== null).length
  const openAccessCount = approvedServers.reduce((sum, server) => sum + server.pendingAccessCount, 0)

  const approveServer = async (server: ServerWithStatus): Promise<void> => {
    if (reviewBusyId !== null) return
    setReviewBusyId(server.id)
    try {
      await api('servers.approve', { id: server.id })
      await reloadServers()
      void refreshServerStatus(server.id)
      toast.success('Server freigegeben', `„${server.name}“ ist jetzt im Serverbrowser sichtbar. Der Live-Status wird abgefragt.`)
    } catch (error) {
      toast.error('Server konnte nicht freigegeben werden', getErrorMessage(error))
    } finally {
      setReviewBusyId(null)
    }
  }

  const confirmReject = async (): Promise<void> => {
    if (!rejectTarget || rejecting) return
    setRejecting(true)
    try {
      await api('servers.reject', { id: rejectTarget.id })
      toast.success('Server abgelehnt', `„${rejectTarget.name}“ wurde entfernt. Der Eintrag erscheint nicht im Serverbrowser.`)
      setRejectTarget(null)
      await reloadServers()
    } catch (error) {
      toast.error('Server konnte nicht abgelehnt werden', getErrorMessage(error))
    } finally {
      setRejecting(false)
    }
  }

  const openCreate = (): void => {
    setEditingServer(null)
    setFormOpen(true)
  }

  const openEdit = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    setEditingServer(server)
    setFormOpen(true)
  }

  const openStatus = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    setStatusServerId(server.id)
  }

  const openAccess = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    setStatusServerId(null)
    setAccessServerId(server.id)
  }

  const toggleEnabled = async (server: ServerWithStatus, next: boolean): Promise<void> => {
    if (toggleBusyId !== null) return
    setToggleBusyId(server.id)
    try {
      await api('servers.update', {
        id: server.id,
        input: {
          name: server.name,
          gameId: server.gameId,
          host: server.host,
          port: server.port,
          queryPort: server.queryPort,
          description: server.description,
          gameMode: server.gameMode,
          enabled: next
        }
      })
      await reloadServers()
      if (next) void refreshServerStatus(server.id)
      toast.success(next ? 'Server aktiviert' : 'Server deaktiviert', next ? 'Der Live-Status wird abgefragt.' : `${server.name} wird nicht mehr abgefragt und ist für Mitglieder nicht verbindbar.`)
    } catch (error) {
      toast.error('Server konnte nicht geändert werden', getErrorMessage(error))
    } finally {
      setToggleBusyId(null)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      await api('servers.delete', { id: pendingDelete.id })
      toast.success('Server gelöscht', `${pendingDelete.name} wurde entfernt.`)
      if (detailServerId === pendingDelete.id) setDetailServerId(null)
      setPendingDelete(null)
      await reloadServers()
    } catch (error) {
      toast.error('Löschen fehlgeschlagen', getErrorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="admin-panel">
      <div className="admin-panel__head">
        <div>
          <h3>
            <ServerIcon size={19} /> Gameserver
          </h3>
          <p>
            {approvedServers.length} {approvedServers.length === 1 ? 'Server' : 'Server'} gespeichert · {activeCount} aktiv
            {memberCount > 0 ? ` · ${memberCount} von Mitgliedern` : ''}
            {pendingServers.length > 0 ? ` · ${pendingServers.length} in Prüfung` : ''}
            {openAccessCount > 0 ? ` · ${openAccessCount} offene Zugriffs${openAccessCount === 1 ? 'anfrage' : 'anfragen'}` : ''}. Über „Details“ siehst du Live-Spielerlisten, soweit der
            jeweilige Server sie freigibt.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={openCreate}>
          <Plus size={17} /> Server hinzufügen
        </button>
      </div>

      {pendingServers.length > 0 && (
        <section className="admin-review" aria-label="Server in Prüfung">
          <div className="admin-review__head">
            <span className="admin-review__icon">
              <ShieldCheck size={18} />
            </span>
            <div>
              <strong>Prüfung ausstehend ({pendingServers.length})</strong>
              <span>Von Mitgliedern eingetragen. Erst nach „Freigeben“ erscheint der Server im Serverbrowser und wird live abgefragt.</span>
            </div>
          </div>
          <div className="admin-review__list">
            {pendingServers.map((server) => {
              const game = gamesById[server.gameId]
              return (
                <article key={server.id} className="admin-review__item">
                  <GameTile gameId={server.gameId} accent={game?.accent} size="sm" />
                  <div className="admin-review__info">
                    <strong>{server.name}</strong>
                    <span>
                      {game?.name ?? gameName(server.gameId)}
                      {server.gameMode ? ` · ${server.gameMode}` : ''} · {formatAddress(server.host, server.port)}
                      {server.ownerUsername ? ` · von @${server.ownerUsername}` : ''}
                    </span>
                    {server.description && <small>{server.description}</small>}
                  </div>
                  <div className="admin-review__actions">
                    <button
                      type="button"
                      className="btn btn--primary btn--small"
                      onClick={() => void approveServer(server)}
                      disabled={reviewBusyId === server.id}
                    >
                      <Check size={15} /> Freigeben
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--small"
                      onClick={() => setRejectTarget(server)}
                      disabled={reviewBusyId === server.id}
                    >
                      <X size={15} /> Ablehnen
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {approvedServers.length === 0 ? (
        <EmptyState
          icon={ServerIcon}
          title={pendingServers.length > 0 ? 'Keine freigegebenen Server' : 'Noch keine Gameserver'}
          text={
            pendingServers.length > 0
              ? 'Die eingereichten Server oben warten auf deine Prüfung. Zusätzlich kannst du jederzeit eigene Server anlegen.'
              : 'Lege den ersten Server an. Wähle das Spiel und trage die echten Verbindungsdaten ein – der Live-Status wird sofort abgefragt.'
          }
          action={
            <button type="button" className="btn btn--primary" onClick={openCreate}>
              <Plus size={16} /> Ersten Server hinzufügen
            </button>
          }
        />
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Server</th>
                <th>Adresse</th>
                <th>Status</th>
                <th>Spieler</th>
                <th>Aktiv</th>
                <th className="align-right">Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {approvedServers.map((server) => {
                const game = gamesById[server.gameId]
                return (
                  <tr key={server.id} className={!server.enabled ? 'is-muted' : undefined}>
                    <td>
                      <div className="admin-server-cell">
                        <GameTile gameId={server.gameId} accent={game?.accent} size="sm" muted={!server.enabled} />
                        <div>
                          <strong>{server.name}</strong>
                          <span>
                            {game?.name ?? gameName(server.gameId)}
                            {server.gameMode ? ` · ${server.gameMode}` : ''}
                            {server.ownerUsername ? ` · von @${server.ownerUsername}` : ''}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <code className="admin-code">{formatAddress(server.host, server.port)}</code>
                      <small className="admin-cell-sub">Query-Port {server.queryPort}</small>
                    </td>
                    <td>
                      <div className="admin-status-badges">
                        {server.condition !== 'normal' && (
                          <Badge tone={SERVER_CONDITION_META[server.condition].tone} dot>
                            {SERVER_CONDITION_META[server.condition].label}
                          </Badge>
                        )}
                        {server.accessMode !== 'open' && (
                          <Badge tone={SERVER_ACCESS_META[server.accessMode].tone} dot>
                            {SERVER_ACCESS_META[server.accessMode].label}
                          </Badge>
                        )}
                        <StatusPill server={server} gameEnabled={game?.enabled ?? true} />
                      </div>
                      <small className="admin-cell-sub">
                        {server.status.lastCheckedAt ? formatRelative(server.status.lastCheckedAt) : 'Noch nicht geprüft'}
                      </small>
                    </td>
                    <td>
                      <span className="admin-players">{formatPlayers(server)}</span>
                      <small className="admin-cell-sub">
                        {server.status.playerNames && server.status.playerNames.length > 0
                          ? `${server.status.playerNames.length} Namen verfügbar`
                          : server.status.state === 'online'
                            ? 'Keine Namen verfügbar'
                            : 'Keine Live-Daten'}
                      </small>
                    </td>
                    <td>
                      <Toggle
                        checked={server.enabled}
                        onChange={(next) => void toggleEnabled(server, next)}
                        disabled={toggleBusyId === server.id}
                        label={`${server.name} aktivieren oder deaktivieren`}
                      />
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <button
                          type="button"
                          className="icon-btn icon-btn--access"
                          onClick={() => openAccess(server)}
                          title={
                            server.pendingAccessCount > 0
                              ? `${server.pendingAccessCount} offene Zugriffs${server.pendingAccessCount === 1 ? 'anfrage' : 'anfragen'} verwalten`
                              : 'Zugang und Anfragen verwalten'
                          }
                          aria-label="Zugang und Anfragen verwalten"
                        >
                          <KeyRound size={16} />
                          {server.pendingAccessCount > 0 && (
                            <span className="icon-badge">{server.pendingAccessCount > 9 ? '9+' : server.pendingAccessCount}</span>
                          )}
                        </button>
                        <button type="button" className="icon-btn" onClick={() => openStatus(server)} title="Serverstatus setzen" aria-label="Serverstatus setzen">
                          <Flag size={16} />
                        </button>
                        <button type="button" className="icon-btn" onClick={() => setDetailServerId(server.id)} title="Details & Spielerliste" aria-label="Details & Spielerliste">
                          <Eye size={16} />
                        </button>
                        <button type="button" className="icon-btn" onClick={() => openEdit(server)} title="Bearbeiten" aria-label="Bearbeiten">
                          <Pencil size={16} />
                        </button>
                        <button type="button" className="icon-btn icon-btn--danger" onClick={() => setPendingDelete(server)} title="Löschen" aria-label="Löschen">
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

      <div className="admin-note">
        <Info size={14} />
        <span>
          Deaktivierte Server bleiben gespeichert, werden aber weder abgefragt noch für Mitglieder freigegeben. Beim Löschen werden
          Favoriten und Verlaufseinträge bereinigt.
        </span>
      </div>

      <ServerStatusModal server={statusServer} onClose={() => setStatusServerId(null)} />

      <ServerAccessModal server={accessServer} onClose={() => setAccessServerId(null)} />

      <ServerFormModal open={formOpen} server={editingServer} games={games} onClose={() => setFormOpen(false)} />

      <ServerDetailsModal
        server={detailServer}
        game={detailServer ? gamesById[detailServer.gameId] : undefined}
        onClose={() => setDetailServerId(null)}
        onConnect={(server) => {
          setDetailServerId(null)
          void startConnect(server)
        }}
        onEdit={openEdit}
        onStatus={openStatus}
        onAccess={openAccess}
      />

      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title="Server ablehnen?"
        text={
          rejectTarget
            ? `„${rejectTarget.name}“ (${formatAddress(rejectTarget.host, rejectTarget.port)})${
                rejectTarget.ownerUsername ? ` von @${rejectTarget.ownerUsername}` : ''
              } wird nicht freigegeben und dauerhaft entfernt. Der Eintrag erscheint nicht im Serverbrowser.`
            : ''
        }
        confirmLabel="Ablehnen & entfernen"
        tone="danger"
        loading={rejecting}
        onCancel={() => {
          if (!rejecting) setRejectTarget(null)
        }}
        onConfirm={() => void confirmReject()}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Server löschen?"
        text={
          pendingDelete
            ? `„${pendingDelete.name}“ (${formatAddress(pendingDelete.host, pendingDelete.port)}) wird dauerhaft entfernt. Favoriten und Verlaufseinträge zu diesem Server werden bereinigt. Das kann nicht rückgängig gemacht werden.`
            : ''
        }
        confirmLabel="Endgültig löschen"
        tone="danger"
        loading={deleting}
        onCancel={() => {
          if (!deleting) setPendingDelete(null)
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
