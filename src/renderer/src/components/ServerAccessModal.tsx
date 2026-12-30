import { useCallback, useEffect, useState } from 'react'
import {
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Inbox,
  KeyRound,
  Lock,
  RefreshCw,
  Send,
  X,
  XCircle
} from 'lucide-react'
import {
  SERVER_ACCESS_META,
  SERVER_ACCESS_MODES,
  SERVER_ACCESS_NOTE_MAX,
  SERVER_ACCESS_REASON_MAX,
  SERVER_ACCESS_REQUEST_STATUS_META,
  getServerAccessOutcome,
  normalizeServerAccessMode,
  serverAccessHint,
  type ServerAccessMode
} from '@shared/serverAccess'
import type { ServerAccessRequest, ServerWithStatus } from '@shared/types'
import { api, getErrorMessage, onEvent } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import { cn, formatAddress, formatDateTime, formatRelative, roleLabel } from '@/lib/format'
import { Modal } from './Modal'
import { Avatar, Badge, Spinner } from './ui'

function RequestCard({
  request,
  busy,
  onDecide,
  onRevoke
}: {
  request: ServerAccessRequest
  busy: boolean
  onDecide: (request: ServerAccessRequest, decision: 'accepted' | 'rejected') => void
  onRevoke: (request: ServerAccessRequest) => void
}): React.JSX.Element {
  const statusMeta = SERVER_ACCESS_REQUEST_STATUS_META[request.status]
  return (
    <article className={cn('access-request', `is-${request.status}`)}>
      <div className="access-request__head">
        <Avatar name={request.displayName} src={request.avatar} size={38} />
        <div className="access-request__who">
          <strong>
            {request.displayName}
            {request.requesterIsOwner && <Badge tone="accent">Inhaber</Badge>}
            {request.requesterRole !== 'member' && !request.requesterIsOwner && (
              <Badge tone={request.requesterRole === 'admin' ? 'info' : 'violet'}>{roleLabel(request.requesterRole)}</Badge>
            )}
          </strong>
          <span title={formatDateTime(request.createdAt)}>
            @{request.username} · angefragt {formatRelative(request.createdAt)}
          </span>
        </div>
        <Badge tone={statusMeta.tone} dot>
          {statusMeta.label}
        </Badge>
      </div>
      {request.reason ? (
        <p className="access-request__reason">„{request.reason}“</p>
      ) : (
        <p className="access-request__reason access-request__reason--empty">Keine Begründung angegeben.</p>
      )}
      <div className="access-request__actions">
        {request.status === 'pending' && (
          <>
            <button
              type="button"
              className="btn btn--primary btn--small"
              onClick={() => onDecide(request, 'accepted')}
              disabled={busy}
            >
              <Check size={15} /> Annehmen
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => onDecide(request, 'rejected')}
              disabled={busy}
            >
              <X size={15} /> Ablehnen
            </button>
          </>
        )}
        {request.status === 'accepted' && (
          <button type="button" className="btn btn--ghost btn--small" onClick={() => onRevoke(request)} disabled={busy}>
            <Ban size={15} /> Zugriff entziehen
          </button>
        )}
        {request.status !== 'pending' && (
          <span className="access-request__meta">
            {request.status === 'accepted' ? 'Angenommen' : 'Abgelehnt'}
            {request.decidedAt ? ` ${formatRelative(request.decidedAt)}` : ''}
            {request.decidedByName ? ` von ${request.decidedByName}` : ''}
          </span>
        )}
      </div>
    </article>
  )
}

/**
 * Access management for server owners/administrators (mode, hint, requests with
 * accept/reject/revoke) and the request/status view for members (reason, status,
 * withdraw, request again). The server address (IP) is always shown.
 */
export function ServerAccessModal({
  server,
  onClose
}: {
  server: ServerWithStatus | null
  onClose: () => void
}): React.JSX.Element | null {
  const { session, isAdmin, toast, reloadServers } = useApp()
  const serverId = server?.id ?? null
  const canManage = Boolean(server && session && (isAdmin || (server.ownerId !== null && server.ownerId === session.user.id)))

  const [mode, setMode] = useState<ServerAccessMode>('open')
  const [note, setNote] = useState('')
  const [savingMode, setSavingMode] = useState(false)
  const [modeError, setModeError] = useState<string | null>(null)

  const [requests, setRequests] = useState<ServerAccessRequest[]>([])
  const [requestsLoading, setRequestsLoading] = useState(false)
  const [requestsError, setRequestsError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState<number | null>(null)

  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)

  const loadRequests = useCallback(async (): Promise<void> => {
    if (serverId === null || !canManage) return
    setRequestsLoading(true)
    setRequestsError(null)
    try {
      setRequests(await api('servers.accessRequests', { serverId }))
    } catch (error) {
      setRequestsError(getErrorMessage(error))
    } finally {
      setRequestsLoading(false)
    }
  }, [serverId, canManage])

  useEffect(() => {
    if (!server) return
    setMode(normalizeServerAccessMode(server.accessMode))
    setNote(server.accessNote)
    setModeError(null)
    setReason('')
    setRequestError(null)
    setActionBusy(null)
    // Only reset the form when another server is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId])

  useEffect(() => {
    setRequests([])
    setRequestsError(null)
    if (serverId !== null && canManage) void loadRequests()
    else setRequestsLoading(false)
  }, [serverId, canManage, loadRequests])

  useEffect(() => {
    if (serverId === null || !canManage) return
    return onEvent('servers:access', (payload) => {
      if (payload.serverId === serverId) void loadRequests()
    })
  }, [serverId, canManage, loadRequests])

  if (!server) return null

  const address = formatAddress(server.host, server.port)
  const modeMeta = SERVER_ACCESS_META[normalizeServerAccessMode(server.accessMode)]
  const outcome = getServerAccessOutcome(server, session?.user ?? null)
  const pendingReview = server.reviewStatus === 'pending'
  const pendingRequests = requests.filter((request) => request.status === 'pending')
  const acceptedRequests = requests.filter((request) => request.status === 'accepted')
  const rejectedRequests = requests.filter((request) => request.status === 'rejected')
  const hintText = serverAccessHint(outcome, server.accessMode, server.accessNote, address)
  const canSubmitRequest = !canManage && !pendingReview && (outcome === 'request' || outcome === 'rejected')

  const saveAccess = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (savingMode) return
    setSavingMode(true)
    setModeError(null)
    try {
      await api('servers.setAccess', { id: server.id, mode, note: note.trim() })
      await reloadServers()
      toast.success('Zugang gespeichert', `„${server.name}“ ist jetzt „${SERVER_ACCESS_META[mode].label}“.`)
    } catch (error) {
      setModeError(getErrorMessage(error))
    } finally {
      setSavingMode(false)
    }
  }

  const decide = async (request: ServerAccessRequest, decision: 'accepted' | 'rejected'): Promise<void> => {
    if (actionBusy !== null) return
    setActionBusy(request.id)
    try {
      await api('servers.decideAccess', { id: request.id, decision })
      await reloadServers()
      await loadRequests()
      toast.success(
        decision === 'accepted' ? 'Anfrage angenommen' : 'Anfrage abgelehnt',
        decision === 'accepted'
          ? `${request.displayName} (@${request.username}) kann jetzt auf „${server.name}“ verbinden.`
          : `${request.displayName} (@${request.username}) wurde über die Ablehnung informiert.`
      )
    } catch (error) {
      toast.error('Aktion fehlgeschlagen', getErrorMessage(error))
    } finally {
      setActionBusy(null)
    }
  }

  const revoke = async (request: ServerAccessRequest): Promise<void> => {
    if (actionBusy !== null) return
    setActionBusy(request.id)
    try {
      await api('servers.revokeAccess', { id: request.id })
      await reloadServers()
      await loadRequests()
      toast.success('Zugriff entzogen', `${request.displayName} (@${request.username}) kann nicht mehr über die Freigabe verbinden.`)
    } catch (error) {
      toast.error('Aktion fehlgeschlagen', getErrorMessage(error))
    } finally {
      setActionBusy(null)
    }
  }

  const submitRequest = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setRequestError(null)
    try {
      await api('servers.requestAccess', { id: server.id, reason: reason.trim() })
      await reloadServers()
      setReason('')
      toast.success('Anfrage gesendet', `Deine Anfrage für „${server.name}“ wartet auf die Antwort des Eigentümers.`)
    } catch (error) {
      setRequestError(getErrorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  const cancelRequest = async (): Promise<void> => {
    if (cancelling) return
    setCancelling(true)
    setRequestError(null)
    try {
      await api('servers.cancelAccessRequest', { serverId: server.id })
      await reloadServers()
      toast.info('Anfrage zurückgezogen', `Deine Anfrage für „${server.name}“ wurde zurückgezogen.`)
    } catch (error) {
      setRequestError(getErrorMessage(error))
    } finally {
      setCancelling(false)
    }
  }

  const footer = canManage ? (
    <>
      <button type="button" className="btn btn--ghost" onClick={onClose} disabled={savingMode}>
        Schließen
      </button>
      <button type="submit" form="server-access-form" className="btn btn--primary" disabled={savingMode || pendingReview}>
        {savingMode ? <Spinner size={16} /> : <KeyRound size={15} />}
        Zugang speichern
      </button>
    </>
  ) : (
    <>
      <button type="button" className="btn btn--ghost" onClick={onClose} disabled={submitting}>
        Schließen
      </button>
      {canSubmitRequest && (
        <button type="submit" form="server-access-request-form" className="btn btn--primary" disabled={submitting}>
          {submitting ? <Spinner size={16} /> : <Send size={15} />}
          {outcome === 'rejected' ? 'Erneut anfragen' : 'Anfrage stellen'}
        </button>
      )}
    </>
  )

  return (
    <Modal
      open
      onClose={onClose}
      closeDisabled={savingMode || submitting}
      size="lg"
      eyebrow={canManage ? 'Zugang & Anfragen' : 'Zugriffsanfrage'}
      title={canManage ? `Zugang für „${server.name}“` : `Zugang zu „${server.name}“`}
      subtitle={
        canManage
          ? 'Lege fest, ob jeder direkt verbinden darf oder ob Spieler eine Anfrage mit Begründung stellen müssen. Du entscheidest über jede Anfrage.'
          : 'Für diesen Server ist eine Anfrage nötig. Gib optional einen Grund an – der Server-Eigentümer entscheidet und du siehst hier den Status.'
      }
      footer={footer}
    >
      <div className="access-address">
        <div className="access-address__main">
          <span>Serveradresse (IP)</span>
          <code>{address}</code>
        </div>
        <Badge tone={modeMeta.tone} dot>
          {modeMeta.label}
        </Badge>
      </div>

      {canManage ? (
        <>
          <form id="server-access-form" className="form" onSubmit={(event) => void saveAccess(event)}>
            {modeError && (
              <div className="form-error" role="alert">
                {modeError}
              </div>
            )}
            {pendingReview && (
              <div className="detail-alert detail-alert--warning">
                <strong>Prüfung ausstehend:</strong> Der Zugang kann erst festgelegt werden, wenn ein Administrator den Server freigegeben hat.
              </div>
            )}
            <div className="status-picker" role="radiogroup" aria-label="Zugriffsart wählen">
              {SERVER_ACCESS_MODES.map((id) => {
                const meta = SERVER_ACCESS_META[id]
                const active = mode === id
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={cn('status-option', active && 'is-active')}
                    onClick={() => setMode(id)}
                    disabled={savingMode || pendingReview}
                  >
                    <span className={cn('status-option__mark', `is-${meta.tone}`)} aria-hidden="true" />
                    <span className="status-option__text">
                      <span className="status-option__title">
                        <strong>{meta.label}</strong>
                        <Badge tone={meta.requiresApproval ? 'warning' : 'success'}>
                          {meta.requiresApproval ? 'Anfrage nötig' : 'Beitritt möglich'}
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
                Hinweis für Spieler{' '}
                <small className="field__count">
                  {note.length} / {SERVER_ACCESS_NOTE_MAX}
                </small>
              </span>
              <input
                className="input"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="z. B. Bitte zuerst die Regeln im Discord lesen"
                maxLength={SERVER_ACCESS_NOTE_MAX}
                disabled={savingMode || pendingReview}
              />
              <span className="field__hint">
                Optional. Der Hinweis erscheint bei eingeschränktem Zugriff auf der Serverkarte, in den Details und im Anfrage-Dialog.
              </span>
            </label>
            {mode === 'password' && (
              <div className="access-info">
                <Lock size={15} />
                <span>
                  Bei <strong>Passwortgeschützt</strong> entscheidest du über jede Anfrage. Das Passwort teilst du nach der Annahme selbst mit – zum
                  Beispiel per privater Nachricht. Gespeichert werden nur Anfragen und Status, kein Klartext-Passwort.
                </span>
              </div>
            )}
          </form>

          <div className="access-requests">
            <div className="access-requests__head">
              <h3>
                <Inbox size={17} /> Anfragen
                {pendingRequests.length > 0 && <span className="access-count">{pendingRequests.length} offen</span>}
              </h3>
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => void loadRequests()}
                disabled={requestsLoading}
              >
                {requestsLoading ? <Spinner size={14} /> : <RefreshCw size={14} />} Aktualisieren
              </button>
            </div>
            {requestsError && (
              <div className="form-error" role="alert">
                {requestsError}
              </div>
            )}
            {requestsLoading && requests.length === 0 ? (
              <p className="access-empty">
                <Spinner size={14} /> Anfragen werden geladen …
              </p>
            ) : requests.length === 0 ? (
              <p className="access-empty">
                <Inbox size={16} /> Noch keine Anfragen. Sobald ein Mitglied Zugang anfragt, erscheint die Anfrage hier.
              </p>
            ) : (
              <>
                {pendingRequests.length > 0 && (
                  <div className="access-request-group">
                    <h4>Offene Anfragen ({pendingRequests.length})</h4>
                    {pendingRequests.map((request) => (
                      <RequestCard
                        key={request.id}
                        request={request}
                        busy={actionBusy !== null}
                        onDecide={(entry, decision) => void decide(entry, decision)}
                        onRevoke={(entry) => void revoke(entry)}
                      />
                    ))}
                  </div>
                )}
                {acceptedRequests.length > 0 && (
                  <div className="access-request-group">
                    <h4>Angenommene Mitglieder ({acceptedRequests.length})</h4>
                    {acceptedRequests.map((request) => (
                      <RequestCard
                        key={request.id}
                        request={request}
                        busy={actionBusy !== null}
                        onDecide={(entry, decision) => void decide(entry, decision)}
                        onRevoke={(entry) => void revoke(entry)}
                      />
                    ))}
                  </div>
                )}
                {rejectedRequests.length > 0 && (
                  <div className="access-request-group">
                    <h4>Abgelehnte Anfragen ({rejectedRequests.length})</h4>
                    {rejectedRequests.slice(0, 20).map((request) => (
                      <RequestCard
                        key={request.id}
                        request={request}
                        busy={actionBusy !== null}
                        onDecide={(entry, decision) => void decide(entry, decision)}
                        onRevoke={(entry) => void revoke(entry)}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          {pendingReview ? (
            <div className="detail-alert detail-alert--warning">
              <strong>Prüfung ausstehend:</strong> Dieser Server wartet auf die Freigabe durch einen Administrator. Eine Anfrage ist erst danach möglich.
            </div>
          ) : (
            <>
              <div
                className={cn(
                  'access-hint',
                  outcome === 'request' && 'is-warning',
                  outcome === 'pending' && 'is-info',
                  outcome === 'rejected' && 'is-danger',
                  outcome === 'accepted' && 'is-success',
                  outcome === 'open' && 'is-success'
                )}
              >
                <Lock size={15} />
                <span>
                  {hintText ??
                    'Dieser Server ist offen – du kannst direkt über „Verbinden“ beitreten. Die Adresse lautet ' + address + '.'}
                </span>
              </div>

              {outcome === 'pending' && (
                <>
                  <div className="access-status access-status--pending">
                    <Clock size={20} />
                    <div>
                      <strong>Anfrage in Bearbeitung</strong>
                      <span>
                        Deine Anfrage wartet auf die Antwort des Server-Eigentümers
                        {server.viewerAccess?.decidedAt ? ` (zuletzt aktualisiert ${formatRelative(server.viewerAccess.decidedAt)})` : ''}. Du wirst
                        benachrichtigt, sobald entschieden wurde.
                      </span>
                    </div>
                  </div>
                  {server.viewerAccess?.reason && (
                    <div className="access-reason-view">
                      <span>Deine Begründung</span>
                      <p>„{server.viewerAccess.reason}“</p>
                    </div>
                  )}
                  {requestError && (
                    <div className="form-error" role="alert">
                      {requestError}
                    </div>
                  )}
                  <div className="access-actions-row">
                    <button type="button" className="btn btn--ghost" onClick={() => void cancelRequest()} disabled={cancelling}>
                      {cancelling ? <Spinner size={15} /> : <X size={15} />} Anfrage zurückziehen
                    </button>
                  </div>
                </>
              )}

              {outcome === 'accepted' && (
                <>
                  <div className="access-status access-status--accepted">
                    <CheckCircle2 size={20} />
                    <div>
                      <strong>Zugelassen</strong>
                      <span>
                        Deine Anfrage wurde angenommen{server.viewerAccess?.decidedByName ? ` von ${server.viewerAccess.decidedByName}` : ''}
                        {server.viewerAccess?.decidedAt ? ` (${formatRelative(server.viewerAccess.decidedAt)})` : ''}. Du kannst jetzt über
                        „Verbinden“ beitreten.
                      </span>
                    </div>
                  </div>
                  {normalizeServerAccessMode(server.accessMode) === 'password' && (
                    <div className="access-info">
                      <KeyRound size={15} />
                      <span>
                        Dieser Server ist passwortgeschützt. Das Passwort teilt dir der Eigentümer nach der Annahme separat mit (z. B. per privater
                        Nachricht).
                      </span>
                    </div>
                  )}
                  {server.viewerAccess?.reason && (
                    <div className="access-reason-view">
                      <span>Deine Begründung</span>
                      <p>„{server.viewerAccess.reason}“</p>
                    </div>
                  )}
                </>
              )}

              {outcome === 'rejected' && (
                <>
                  <div className="access-status access-status--rejected">
                    <XCircle size={20} />
                    <div>
                      <strong>Anfrage abgelehnt</strong>
                      <span>
                        {server.viewerAccess?.decidedByName ? `${server.viewerAccess.decidedByName} hat` : 'Der Server-Eigentümer hat'} deine Anfrage
                        abgelehnt{server.viewerAccess?.decidedAt ? ` (${formatRelative(server.viewerAccess.decidedAt)})` : ''}. Du kannst es mit einer
                        neuen Begründung erneut versuchen.
                      </span>
                    </div>
                  </div>
                  {server.viewerAccess?.reason && (
                    <div className="access-reason-view">
                      <span>Deine vorherige Begründung</span>
                      <p>„{server.viewerAccess.reason}“</p>
                    </div>
                  )}
                </>
              )}

              {(outcome === 'request' || outcome === 'rejected') && (
                <form id="server-access-request-form" className="form" onSubmit={(event) => void submitRequest(event)}>
                  {requestError && (
                    <div className="form-error" role="alert">
                      {requestError}
                    </div>
                  )}
                  <label className="field">
                    <span className="field__label">
                      Warum möchtest du auf den Server?{' '}
                      <small className="field__count">
                        {reason.length} / {SERVER_ACCESS_REASON_MAX}
                      </small>
                    </span>
                    <textarea
                      className="input"
                      rows={4}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="z. B. Ich spiele regelmäßig mit Freunden aus der Community und möchte auf den Server."
                      maxLength={SERVER_ACCESS_REASON_MAX}
                      disabled={submitting}
                    />
                    <span className="field__hint">
                      Optional, aber hilfreich für den Eigentümer. Der Grund wird nur dem Server-Eigentümer und Administratoren angezeigt.
                    </span>
                  </label>
                  <p className="access-privacy-note">
                    <Lock size={13} /> Deine Anfrage und der Status sind nur für dich sowie den Eigentümer und Administratoren sichtbar.
                  </p>
                </form>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  )
}
