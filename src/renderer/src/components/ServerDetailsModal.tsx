import { useEffect, useState } from 'react'
import { Check, Clock, Copy, Flag, KeyRound, Lock, Pencil, Play, RefreshCw, Send, ThumbsUp, UserRound, Users } from 'lucide-react'
import type { GameRecord, ServerWithStatus } from '@shared/types'
import { serverTagLabel } from '@shared/serverTags'
import { SERVER_CONDITION_META } from '@shared/serverConditions'
import {
  SERVER_ACCESS_META,
  SERVER_ACCESS_REQUEST_STATUS_META,
  getServerAccessOutcome,
  serverAccessBlockedMessage,
  serverAccessHint,
  serverAccessNeedsRequest,
  serverAccessPrimaryLabel
} from '@shared/serverAccess'
import { Modal } from './Modal'
import { Badge, GameTile, Spinner } from './ui'
import { StatusPill } from './StatusPill'
import { api, getErrorMessage } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import { cn, formatAddress, formatDateTime, formatPing, formatPlayers, formatRelative, gameName, getStatusView } from '@/lib/format'

export function ServerDetailsModal({
  server,
  game,
  onClose,
  onConnect,
  onEdit,
  onStatus,
  onAccess
}: {
  server: ServerWithStatus | null
  game?: GameRecord
  onClose: () => void
  onConnect: (server: ServerWithStatus) => void
  onEdit?: (server: ServerWithStatus) => void
  onStatus?: (server: ServerWithStatus) => void
  onAccess?: (server: ServerWithStatus) => void
}): React.JSX.Element | null {
  const { preferences, session, isAdmin, refreshServerStatus, setRecommendation, toast, maintenance } = useApp()
  const [copied, setCopied] = useState(false)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    setCopied(false)
    setChecking(false)
  }, [server?.id])

  if (!server) return null

  const gameEnabled = game?.enabled ?? true
  const pending = server.reviewStatus === 'pending'
  const conditionMeta = SERVER_CONDITION_META[server.condition]
  const hasCondition = server.condition !== 'normal'
  const conditionBlocks = hasCondition && conditionMeta.blocksConnect
  const view = getStatusView(server, gameEnabled, maintenance.active)
  const address = formatAddress(server.host, server.port)
  const status = server.status
  const accessMeta = SERVER_ACCESS_META[server.accessMode]
  const accessOutcome = getServerAccessOutcome(server, session?.user ?? null)
  const accessBlocked = serverAccessNeedsRequest(accessOutcome)
  const accessHintText = serverAccessHint(accessOutcome, server.accessMode, server.accessNote, address)
  const accessStatusMeta =
    accessOutcome === 'pending' || accessOutcome === 'rejected' ? SERVER_ACCESS_REQUEST_STATUS_META[accessOutcome] : null
  const primaryLabel = serverAccessPrimaryLabel(accessOutcome)
  const baseCanConnect = !pending && server.enabled && gameEnabled && !maintenance.active && !conditionBlocks
  const canConnect = baseCanConnect && (!accessBlocked || Boolean(onAccess))
  const canEdit = isAdmin || (server.ownerId !== null && server.ownerId === session?.user.id)
  const isOwner = server.ownerId !== null && server.ownerId === session?.user.id
  const canRecommend = !pending && server.enabled && !isOwner
  const online = status.state === 'online'

  const copyAddress = async (): Promise<void> => {
    try {
      const result = await api('servers.copyAddress', { id: server.id })
      setCopied(true)
      toast.success('Adresse kopiert', result.address)
      window.setTimeout(() => setCopied(false), 2200)
    } catch (error) {
      toast.error('Kopieren fehlgeschlagen', getErrorMessage(error))
    }
  }

  const refresh = async (): Promise<void> => {
    setChecking(true)
    await refreshServerStatus(server.id)
    setChecking(false)
  }

  const names = status.playerNames
  const playerListNote =
    pending
      ? 'Der Server wartet auf die Freigabe durch einen Administrator. Live-Daten werden erst danach abgefragt.'
      : !server.enabled
      ? 'Der Server ist deaktiviert.'
      : !gameEnabled
        ? 'Das Spiel ist deaktiviert.'
        : !online
          ? 'Es liegen keine Live-Spielerdaten vor, solange der Server nicht online ist.'
          : names === null
            ? 'Der Server gibt seine Spielerliste nicht frei. Die Spielerzahl wird live angezeigt, sofern verfügbar.'
            : names.length === 0
              ? 'Aktuell sind keine Spieler online.'
              : null

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      eyebrow={`${game?.name ?? gameName(server.gameId)}${server.gameMode ? ` · ${server.gameMode}` : ''}`}
      title={server.name}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Schließen
          </button>
          {onAccess && !pending && (
            <button type="button" className="btn btn--ghost" onClick={() => onAccess(server)}>
              {canEdit ? <KeyRound size={15} /> : accessBlocked ? <Send size={15} /> : <Lock size={15} />}{' '}
              {canEdit
                ? server.pendingAccessCount > 0
                  ? `Zugang (${server.pendingAccessCount})`
                  : 'Zugang'
                : accessOutcome === 'pending'
                  ? 'Anfrage-Status'
                  : accessBlocked
                    ? 'Anfrage'
                    : 'Zugang'}
            </button>
          )}
          {canEdit && !pending && onStatus && (
            <button type="button" className="btn btn--ghost" onClick={() => onStatus(server)}>
              <Flag size={15} /> Status
            </button>
          )}
          {canEdit && onEdit && (
            <button type="button" className="btn btn--ghost" onClick={() => onEdit(server)}>
              <Pencil size={15} /> Bearbeiten
            </button>
          )}
          <button
            type="button"
            className={cn('btn btn--ghost btn--recommend', server.hasRecommended && 'is-active')}
            onClick={() => void setRecommendation(server.id, !server.hasRecommended)}
            disabled={!canRecommend}
            aria-pressed={server.hasRecommended}
            title={
              pending
                ? 'Dieser Server wird noch von einem Administrator geprüft.'
                : isOwner
                  ? 'Für deinen eigenen Server kannst du nicht empfehlen.'
                  : !server.enabled
                    ? 'Deaktivierte Server können nicht empfohlen werden.'
                    : server.hasRecommended
                      ? 'Empfehlung zurücknehmen'
                      : 'Server empfehlen'
            }
          >
            <ThumbsUp size={15} fill={server.hasRecommended ? 'currentColor' : 'none'} />
            {server.hasRecommended ? 'Empfohlen' : 'Empfehlen'}
            {server.recommendCount > 0 ? ` (${server.recommendCount})` : ''}
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => void copyAddress()}>
            {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Kopiert' : 'Adresse kopieren'}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              if (accessBlocked && onAccess) onAccess(server)
              else onConnect(server)
            }}
            disabled={!canConnect}
            title={
              maintenance.active
                ? 'Wegen Wartung gesperrt'
                : conditionBlocks
                  ? (conditionMeta.blockedMessage ?? conditionMeta.description)
                  : accessBlocked
                    ? (serverAccessBlockedMessage(accessOutcome, server.accessMode) ?? accessMeta.hint)
                    : undefined
            }
          >
            {accessBlocked ? accessOutcome === 'pending' ? <Clock size={15} /> : <Send size={15} /> : <Play size={15} fill="currentColor" />}{' '}
            {accessBlocked ? primaryLabel : 'Verbinden'}
          </button>
        </>
      }
    >
      <div className="detail-top">
        <GameTile gameId={server.gameId} accent={game?.accent} size="xl" muted={!server.enabled} />
        <div className="detail-top__main">
          <div className="detail-top__badges">
            {pending ? (
              <Badge tone="warning" dot>
                Wartet auf Prüfung
              </Badge>
            ) : (
              <>
                {hasCondition && (
                  <Badge tone={conditionMeta.tone} dot>
                    {conditionMeta.label}
                  </Badge>
                )}
                {server.accessMode !== 'open' && (
                  <Badge tone={accessMeta.tone} dot>
                    {accessMeta.label}
                  </Badge>
                )}
                {server.accessMode !== 'open' && !canEdit && accessStatusMeta && (
                  <Badge tone={accessStatusMeta.tone}>{accessStatusMeta.label}</Badge>
                )}
                <StatusPill server={server} gameEnabled={gameEnabled} />
              </>
            )}
            {server.favorite && <span className="detail-favorite">★ Favorit</span>}
            {server.recommendCount > 0 && (
              <span className="detail-recommends" title="Empfehlungen anderer Mitglieder">
                <ThumbsUp size={12} /> {server.recommendCount} {server.recommendCount === 1 ? 'Empfehlung' : 'Empfehlungen'}
              </span>
            )}
            {server.ownerUsername && (
              <span className="detail-owner" title={`Eingetragen von @${server.ownerUsername}`}>
                <UserRound size={12} /> Von @{server.ownerUsername}
              </span>
            )}
          </div>
          <p className="detail-top__desc">{server.description || 'Keine Beschreibung hinterlegt.'}</p>
          {server.tags.length > 0 && (
            <div className="detail-top__tags" aria-label="Tags">
              {server.tags.map((tag) => (
                <span key={tag} className="tag-chip">
                  {serverTagLabel(tag)}
                </span>
              ))}
            </div>
          )}
          <div className="detail-top__address">
            <code>{address}</code>
            <span className="detail-top__port">Game-Port {server.port}</span>
            <span className="detail-top__port">Query-Port {server.queryPort}</span>
          </div>
        </div>
      </div>

      {pending && (
        <div className="detail-alert detail-alert--warning">
          <strong>Prüfung ausstehend:</strong> Dieser Server wurde von einem Mitglied eingetragen und wird von einem Administrator geprüft. Danach erscheint er im Serverbrowser.
        </div>
      )}

      {!pending && accessHintText && (
        <div
          className={cn(
            'access-hint',
            accessOutcome === 'rejected' && 'is-danger',
            accessOutcome === 'pending' && 'is-info',
            accessOutcome === 'accepted' && 'is-success',
            accessOutcome === 'request' && `is-${accessMeta.tone}`,
            accessOutcome === 'bypass' && 'is-muted'
          )}
        >
          <Lock size={15} />
          <span>{accessHintText}</span>
        </div>
      )}

      {!pending && hasCondition && (
        <div
          className={`detail-alert${
            conditionMeta.tone === 'warning'
              ? ' detail-alert--warning'
              : conditionMeta.tone === 'danger'
                ? ' detail-alert--danger'
                : conditionMeta.tone === 'muted'
                  ? ' detail-alert--muted'
                  : ''
          }`}
        >
          <strong>{conditionMeta.label}:</strong> {conditionMeta.description}
          {server.conditionNote ? ` Hinweis: ${server.conditionNote}` : ''}
        </div>
      )}

      {!pending && !maintenance.active && status.error && (
        <div className={`detail-alert detail-alert--${view.tone}`}>
          <strong>{view.label}:</strong> {status.error}
        </div>
      )}

      {maintenance.active && (
        <div className="detail-alert detail-alert--danger">
          <strong>Wartung:</strong> {view.detail}
        </div>
      )}

      <div className="detail-grid">
        <div className="detail-cell">
          <span>Spieler</span>
          <strong>{formatPlayers(server)}</strong>
        </div>
        <div className="detail-cell">
          <span>Ping</span>
          <strong>{formatPing(status)}</strong>
        </div>
        <div className="detail-cell">
          <span>Letzte Statusabfrage</span>
          <strong>
            {status.lastCheckedAt ? (
              <span title={formatDateTime(status.lastCheckedAt)}>
                {formatRelative(status.lastCheckedAt)} <small>({formatDateTime(status.lastCheckedAt)})</small>
              </span>
            ) : (
              'Noch nicht geprüft'
            )}
          </strong>
        </div>
        <div className="detail-cell">
          <span>Status</span>
          <strong>{view.detail}</strong>
        </div>
        <div className="detail-cell">
          <span>Query-Protokoll</span>
          <strong>{game?.queryProtocol ?? '–'}</strong>
        </div>
        <div className="detail-cell">
          <span>Verbindungsweg</span>
          <strong>{game?.connectMechanism ?? '–'}</strong>
        </div>
      </div>

      <div className="detail-section">
        <div className="detail-section__head">
          <h3>
            <Users size={17} /> Spieler auf dem Server
          </h3>
          <button type="button" className="btn btn--small btn--ghost" onClick={() => void refresh()} disabled={checking || !server.enabled || pending}>
            {checking ? <Spinner size={14} /> : <RefreshCw size={14} />} Status aktualisieren
          </button>
        </div>
        {playerListNote ? (
          <p className="detail-muted">{playerListNote}</p>
        ) : (
          <>
            <div className="player-chips">
              {names!.map((name, index) => (
                <span key={`${name}-${index}`} className="player-chip">
                  {name}
                </span>
              ))}
            </div>
            {status.players !== null && names!.length < status.players && (
              <p className="detail-muted detail-muted--small">
                Der Server teilt nur einen Teil der Spielerliste mit ({names!.length} von {status.players} Spielern).
              </p>
            )}
          </>
        )}
      </div>

      <div className="detail-section detail-section--split">
        <div>
          <h3>
            <Clock size={17} /> Hinweise zur Statusabfrage
          </h3>
          <p className="detail-muted">{game?.statusNote ?? 'Für dieses Spiel ist keine Statusabfrage hinterlegt.'}</p>
        </div>
        <div>
          <h3>
            <Play size={17} /> Hinweise zur Verbindung
          </h3>
          <p className="detail-muted">{game?.connectNote ?? 'Für dieses Spiel ist kein Verbindungsweg hinterlegt.'}</p>
        </div>
      </div>

      <p className="detail-footnote">
        Zeiten in deiner lokalen Zeitzone. Automatische Aktualisierung alle {Math.round(preferences.refreshIntervalSec / 60) === 1 ? '60 Sekunden' : `${preferences.refreshIntervalSec} Sekunden`}.
      </p>
    </Modal>
  )
}
