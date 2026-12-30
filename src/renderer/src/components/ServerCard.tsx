import { useState, type CSSProperties } from 'react'
import { Activity, Check, Clock, Copy, Flag, KeyRound, Lock, Pencil, Play, Send, Star, ThumbsUp, Trash2, UserRound, Users } from 'lucide-react'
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
import { api, getErrorMessage } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import {
  cn,
  formatAddress,
  formatPing,
  formatPlayers,
  formatRelative,
  gameName,
  getStatusView,
  playerPercent
} from '@/lib/format'
import { GAME_FALLBACK_ACCENT } from '@/lib/gameVisuals'
import { Badge, GameTile } from './ui'
import { StatusPill } from './StatusPill'

interface ServerCardProps {
  server: ServerWithStatus
  game?: GameRecord
  isAdmin: boolean
  onConnect: (server: ServerWithStatus) => void
  onDetails: (server: ServerWithStatus) => void
  onToggleFavorite: (server: ServerWithStatus) => void
  onEdit?: (server: ServerWithStatus) => void
  onDelete?: (server: ServerWithStatus) => void
  onStatus?: (server: ServerWithStatus) => void
  onAccess?: (server: ServerWithStatus) => void
}

export function ServerCard({
  server,
  game,
  isAdmin,
  onConnect,
  onDetails,
  onToggleFavorite,
  onEdit,
  onDelete,
  onStatus,
  onAccess
}: ServerCardProps): React.JSX.Element {
  const { toast, maintenance, session, setRecommendation } = useApp()
  const [copied, setCopied] = useState(false)
  const isOwner = server.ownerId !== null && server.ownerId === session?.user.id
  const canManage = isAdmin || isOwner
  const gameEnabled = game?.enabled ?? true
  const pending = server.reviewStatus === 'pending'
  const conditionMeta = SERVER_CONDITION_META[server.condition]
  const hasCondition = server.condition !== 'normal'
  const conditionBlocks = hasCondition && conditionMeta.blocksConnect
  const conditionText = server.conditionNote || conditionMeta.description
  const view = getStatusView(server, gameEnabled, maintenance.active)
  const address = formatAddress(server.host, server.port)
  const accessMeta = SERVER_ACCESS_META[server.accessMode]
  const accessOutcome = getServerAccessOutcome(server, session?.user ?? null)
  const accessBlocked = serverAccessNeedsRequest(accessOutcome)
  const accessHintText = serverAccessHint(accessOutcome, server.accessMode, server.accessNote, address)
  const accessStatusMeta =
    accessOutcome === 'pending' || accessOutcome === 'rejected' ? SERVER_ACCESS_REQUEST_STATUS_META[accessOutcome] : null
  const primaryLabel = serverAccessPrimaryLabel(accessOutcome)
  const baseConnectAllowed = !pending && server.enabled && gameEnabled && !maintenance.active && !conditionBlocks
  const primaryDisabled = pending || !baseConnectAllowed || (accessBlocked && !onAccess)
  const canRecommend = !pending && server.enabled && !isOwner
  const recommendTitle = pending
    ? 'Dieser Server wird noch von einem Administrator geprüft.'
    : isOwner
      ? 'Für deinen eigenen Server kannst du nicht empfehlen.'
      : !server.enabled
        ? 'Deaktivierte Server können nicht empfohlen werden.'
        : server.hasRecommended
          ? 'Empfehlung zurücknehmen'
          : 'Server empfehlen'
  const percent = playerPercent(server)
  const online = view.key === 'online'

  const style = {
    '--game-accent': game?.accent ?? GAME_FALLBACK_ACCENT[server.gameId]
  } as CSSProperties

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

  return (
    <article className={cn('server-card', !server.enabled && 'is-disabled', online && 'is-online')} style={style}>
      <div className="server-card__top">
        <div className="server-card__identity">
          <GameTile gameId={server.gameId} accent={game?.accent} size="md" muted={!server.enabled} />
          <div className="server-card__titles">
            <div className="server-card__game">
              <span>{game?.name ?? gameName(server.gameId)}</span>
              {server.gameMode && (
                <>
                  <span className="dot-sep" />
                  <span className="server-card__mode">{server.gameMode}</span>
                </>
              )}
            </div>
            <h3 className="server-card__name">{server.name}</h3>
          </div>
        </div>
        <div className="server-card__tools">
          {canManage && onAccess && !pending && (
            <button
              type="button"
              className="icon-btn icon-btn--access"
              onClick={() => onAccess(server)}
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
          )}
          {canManage && onStatus && !pending && (
            <button type="button" className="icon-btn" onClick={() => onStatus(server)} title="Serverstatus setzen" aria-label="Serverstatus setzen">
              <Flag size={16} />
            </button>
          )}
          {canManage && onEdit && (
            <button type="button" className="icon-btn" onClick={() => onEdit(server)} title="Server bearbeiten" aria-label="Server bearbeiten">
              <Pencil size={16} />
            </button>
          )}
          {canManage && onDelete && (
            <button
              type="button"
              className="icon-btn icon-btn--danger"
              onClick={() => onDelete(server)}
              title="Server löschen"
              aria-label="Server löschen"
            >
              <Trash2 size={16} />
            </button>
          )}
          <button
            type="button"
            className={cn('star-btn', server.favorite && 'is-active')}
            onClick={() => onToggleFavorite(server)}
            disabled={!server.enabled || pending}
            aria-pressed={server.favorite}
            aria-label={server.favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}
            title={
              pending
                ? 'Dieser Server wird noch von einem Administrator geprüft.'
                : !server.enabled
                  ? 'Deaktivierte Server können nicht favorisiert werden.'
                  : server.favorite
                    ? 'Aus Favoriten entfernen'
                    : 'Zu Favoriten hinzufügen'
            }
          >
            <Star size={18} fill={server.favorite ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>

      <div className="server-card__subline">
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
            {server.accessMode !== 'open' && !canManage && accessStatusMeta && (
              <Badge tone={accessStatusMeta.tone}>{accessStatusMeta.label}</Badge>
            )}
            <StatusPill server={server} gameEnabled={gameEnabled} />
          </>
        )}
        {pending ? (
          <span className="server-card__checked">
            <Clock size={13} /> Ein Administrator prüft den Eintrag
          </span>
        ) : (
          <span className="server-card__checked" title={view.detail}>
            <Clock size={13} />
            {server.status.lastCheckedAt ? `Geprüft ${formatRelative(server.status.lastCheckedAt)}` : 'Noch nicht geprüft'}
          </span>
        )}
        {server.ownerUsername && (
          <span className="server-card__owner" title={`Von @${server.ownerUsername} eingetragen`}>
            <UserRound size={12} /> Von @{server.ownerUsername}
          </span>
        )}
      </div>

      {!pending && hasCondition && (
        <div className={cn('server-condition-note', `is-${conditionMeta.tone}`)}>
          <Flag size={13} />
          <span>
            <strong>{conditionMeta.label}:</strong> {conditionText}
          </span>
        </div>
      )}

      {!pending && accessHintText && (
        <div className={cn('server-access-hint', `is-${accessOutcome === 'request' ? accessMeta.tone : accessOutcome}`)}>
          <Lock size={13} />
          <span>{accessHintText}</span>
        </div>
      )}

      <p className="server-card__desc">{server.description || 'Keine Beschreibung hinterlegt.'}</p>

      {server.tags.length > 0 && (
        <div className="server-card__tags" aria-label="Tags">
          {server.tags.map((tag) => (
            <span key={tag} className="tag-chip">
              {serverTagLabel(tag)}
            </span>
          ))}
        </div>
      )}

      <div className="server-card__address">
        <span className="mono">{address}</span>
        <button type="button" className="copy-inline" onClick={() => void copyAddress()} title="Adresse kopieren" aria-label="Adresse kopieren">
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>

      <div className="server-card__stats">
        <div className="stat-inline">
          <span className="stat-inline__icon">
            <Users size={16} />
          </span>
          <div>
            <span className="stat-inline__label">Spieler</span>
            <strong className="stat-inline__value">{formatPlayers(server)}</strong>
          </div>
        </div>
        <div className="stat-inline">
          <span className="stat-inline__icon">
            <Activity size={16} />
          </span>
          <div>
            <span className="stat-inline__label">Ping</span>
            <strong className="stat-inline__value">{formatPing(server.status)}</strong>
          </div>
        </div>
        <div className="stat-inline">
          <span className="stat-inline__icon">
            <span className={cn('mini-dot', `is-${view.tone}`)} />
          </span>
          <div>
            <span className="stat-inline__label">Live-Status</span>
            <strong className="stat-inline__value">
              {online
                ? 'Erreichbar'
                : view.key === 'offline'
                  ? 'Nicht erreichbar'
                  : view.key === 'disabled'
                    ? 'Inaktiv'
                    : view.key === 'maintenance'
                      ? 'Wartung'
                      : 'Nicht verfügbar'}
            </strong>
          </div>
        </div>
      </div>

      <div className={cn('capacity', online && 'is-visible')} aria-hidden={!online}>
        <div className="capacity__track">
          <span className="capacity__fill" style={{ width: `${online ? percent : 0}%` }} />
        </div>
        <span className="capacity__label">{online && server.status.maxPlayers ? `${percent} % belegt` : 'Keine Live-Auslastung'}</span>
      </div>

      <div className="server-card__actions">
        <button
          type="button"
          className={cn('btn btn--primary btn--connect', accessBlocked && !pending && 'btn--request')}
          onClick={() => {
            if (accessBlocked && !pending) onAccess?.(server)
            else onConnect(server)
          }}
          disabled={primaryDisabled}
          title={
            pending
              ? 'Dieser Server wird noch von einem Administrator geprüft.'
              : !server.enabled
                ? 'Server ist deaktiviert'
                : !gameEnabled
                  ? 'Spiel ist deaktiviert'
                  : maintenance.active
                    ? 'Wegen Wartung gesperrt'
                    : conditionBlocks
                      ? (conditionMeta.blockedMessage ?? conditionMeta.description)
                      : accessBlocked
                        ? (serverAccessBlockedMessage(accessOutcome, server.accessMode) ?? accessMeta.hint)
                        : 'Server verbinden'
          }
        >
          {accessBlocked && !pending ? (
            accessOutcome === 'pending' ? (
              <Clock size={16} />
            ) : (
              <Send size={16} />
            )
          ) : (
            <Play size={16} fill="currentColor" />
          )}{' '}
          {accessBlocked && !pending ? primaryLabel : 'Verbinden'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => onDetails(server)}>
          Details
        </button>
        <button
          type="button"
          className={cn('btn btn--ghost btn--recommend', server.hasRecommended && 'is-active')}
          onClick={() => void setRecommendation(server.id, !server.hasRecommended)}
          disabled={!canRecommend}
          aria-pressed={server.hasRecommended}
          title={recommendTitle}
        >
          <ThumbsUp size={15} fill={server.hasRecommended ? 'currentColor' : 'none'} />
          {server.hasRecommended ? 'Empfohlen' : 'Empfehlen'}
          {server.recommendCount > 0 && <span className="recommend-count">{server.recommendCount}</span>}
        </button>
      </div>

      {pending ? (
        <div className="server-card__note">
          {isOwner || isAdmin
            ? 'Wartet auf die Freigabe durch einen Administrator. Erst danach erscheint der Server im Serverbrowser.'
            : 'Dieser Server wartet auf die Freigabe durch einen Administrator.'}
        </div>
      ) : maintenance.active ? (
        <div className="server-card__note">Wegen Wartungsarbeiten sind Verbindungen vorübergehend gesperrt.</div>
      ) : (
        server.enabled &&
        (!gameEnabled || !server.status.lastCheckedAt) && (
          <div className="server-card__note">{!gameEnabled ? 'Das Spiel ist deaktiviert.' : 'Live-Status wird beim nächsten Abgleich abgefragt.'}</div>
        )
      )}
    </article>
  )
}
