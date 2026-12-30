import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock,
  Gamepad2,
  History,
  Lock,
  MapPin,
  Newspaper,
  Play,
  Send,
  Plus,
  Radio,
  Server,
  Star,
  Users,
  Zap
} from 'lucide-react'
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
import { useApp } from '@/context/AppContext'
import { Avatar, Badge, EmptyState, GameTile } from '@/components/ui'
import { StatusPill } from '@/components/StatusPill'
import { ServerDetailsModal } from '@/components/ServerDetailsModal'
import { ServerAccessModal } from '@/components/ServerAccessModal'
import { NewsImage, postTone } from '@/components/NewsImage'
import { GAME_ART, GAME_FALLBACK_ACCENT } from '@/lib/gameVisuals'
import {
  cn,
  formatAddress,
  formatDateShort,
  formatEventRange,
  formatNumber,
  formatRelative,
  gameName,
  getStatusView,
  isEventUpcoming,
  postTypeMeta
} from '@/lib/format'
import type { GameId, ServerWithStatus } from '@shared/types'

interface GameStats {
  total: number
  online: number
  players: number | null
}

export function DashboardPage(): React.JSX.Element {
  const { session, servers, games, gamesById, news, recent, presence, isAdmin, startConnect, setFavorite, maintenance } = useApp()
  const [detailServerId, setDetailServerId] = useState<number | null>(null)
  const [accessServerId, setAccessServerId] = useState<number | null>(null)
  const accessServer = accessServerId !== null ? servers.find((entry) => entry.id === accessServerId) ?? null : null
  const openAccess = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    setAccessServerId(server.id)
  }

  const approvedServers = useMemo(() => servers.filter((server) => server.reviewStatus === 'approved'), [servers])
  const activeServers = useMemo(
    () => approvedServers.filter((server) => server.enabled && (gamesById[server.gameId]?.enabled ?? true)),
    [approvedServers, gamesById]
  )
  const onlineServers = activeServers.filter((server) => server.status.state === 'online')
  const reportingServers = onlineServers.filter((server) => server.status.players !== null)
  const playersOnline = reportingServers.length > 0 ? reportingServers.reduce((sum, s) => sum + (s.status.players ?? 0), 0) : null
  const favorites = approvedServers.filter((server) => server.favorite && server.enabled)
  const enabledFavorites = favorites.filter((server) => gamesById[server.gameId]?.enabled ?? true)

  const gameStats = useMemo(() => {
    const map: Record<GameId, GameStats> = {
      minecraft: { total: 0, online: 0, players: null },
      dayz: { total: 0, online: 0, players: null },
      rust: { total: 0, online: 0, players: null },
      ark: { total: 0, online: 0, players: null },
      fivem: { total: 0, online: 0, players: null }
    }
    const knownSums: Partial<Record<GameId, number>> = {}
    for (const server of approvedServers) {
      if (!server.enabled) continue
      const entry = map[server.gameId]
      if (!entry) continue
      entry.total += 1
      if (server.status.state === 'online') {
        entry.online += 1
        if (server.status.players !== null) {
          knownSums[server.gameId] = (knownSums[server.gameId] ?? 0) + server.status.players
        }
      }
    }
    for (const game of games) {
      const entry = map[game.id]
      if (entry && knownSums[game.id] !== undefined) entry.players = knownSums[game.id] ?? null
    }
    return map
  }, [servers, games])

  const upcomingEvents = useMemo(
    () =>
      news
        .filter((post) => post.published && isEventUpcoming(post))
        .sort((a, b) => new Date(a.eventStart ?? 0).getTime() - new Date(b.eventStart ?? 0).getTime())
        .slice(0, 3),
    [news]
  )
  const latestNews = useMemo(() => news.filter((post) => post.type !== 'event').slice(0, 3), [news])

  const recentVisits = useMemo(() => {
    const seen = new Set<string>()
    const result: typeof recent = []
    for (const entry of recent) {
      if (!entry.success) continue
      const key = entry.serverId !== null ? `id:${entry.serverId}` : `${entry.gameId}:${entry.host}:${entry.port}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(entry)
      if (result.length >= 5) break
    }
    return result
  }, [recent])

  const detailServer = detailServerId !== null ? servers.find((server) => server.id === detailServerId) ?? null : null
  const firstName = session?.user.displayName.split(/\s+/)[0] ?? 'Beere'
  const playingCount = presence.filter((entry) => entry.activity !== null).length
  const lfgCount = presence.filter((entry) => entry.lookingForGroup).length

  const handleConnect = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    void startConnect(server)
  }

  return (
    <div className="dashboard">
      <section className="dash-hero">
        <div className="dash-hero__art" style={{ backgroundImage: `url(${GAME_ART.fivem})` }} aria-hidden="true" />
        <div className="dash-hero__shade" aria-hidden="true" />
        <div className="dash-hero__content">
          <div className="eyebrow">
            <span className="eyebrow__dot" /> BEERENBANDE GAMING HUB
          </div>
          <h2>
            Willkommen zurück, <span>{session?.user.displayName ?? firstName}</span>.
          </h2>
          <p>
            {activeServers.length > 0
              ? `${onlineServers.length} von ${activeServers.length} aktiven Servern sind gerade erreichbar. Zeit, wieder vorbeizuschauen.`
              : 'Dein Hub für Minecraft, DayZ, Rust, ARK und FiveM. Sobald Server eingetragen sind, siehst du hier ihren echten Live-Status.'}
          </p>
          <div className="dash-hero__actions">
            <Link to="/servers" className="btn btn--primary btn--large">
              <Server size={18} /> Server entdecken
            </Link>
            <Link to="/news" className="btn btn--glass btn--large">
              <Newspaper size={18} /> News & Events
            </Link>
          </div>
          <div className="dash-hero__meta">
            <span>
              <Radio size={14} /> Echte Live-Abfragen
            </span>
            <span>
              <Zap size={14} /> One-Click-Connect
            </span>
            <span>
              <Users size={14} /> Für die ganze Community
            </span>
          </div>
        </div>
        <div className="dash-hero__badge">
          <span className="dash-hero__badge-label">Live-System</span>
          <strong>
            {activeServers.length > 0 ? `${onlineServers.length} / ${activeServers.length}` : 'Bereit'}
          </strong>
          <small>{activeServers.length > 0 ? 'Server online' : 'Server werden ergänzt'}</small>
        </div>
      </section>

      {isAdmin && approvedServers.length === 0 && (
        <div className="dash-onboarding">
          <div className="dash-onboarding__icon">
            <Plus size={20} />
          </div>
          <div>
            <strong>Noch keine Server eingetragen</strong>
            <span>Lege im Admin-Center die ersten Gameserver der Community an. Der Live-Status wird danach automatisch abgefragt.</span>
          </div>
          <Link to="/admin?tab=servers" className="btn btn--primary">
            Server hinzufügen <ArrowRight size={16} />
          </Link>
        </div>
      )}

      <section className="stats-grid" aria-label="Community-Übersicht">
        <div className="stat-card">
          <span className="stat-card__icon stat-card__icon--violet">
            <Server size={20} />
          </span>
          <div className="stat-card__body">
            <span className="stat-card__label">Gespeicherte Server</span>
            <strong className="stat-card__value">{formatNumber(approvedServers.length)}</strong>
            <span className="stat-card__sub">{activeServers.length} aktiv & abfragbar</span>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-card__icon stat-card__icon--green">
            <Radio size={20} />
          </span>
          <div className="stat-card__body">
            <span className="stat-card__label">Erreichbare Server</span>
            <strong className="stat-card__value">
              {onlineServers.length}
              <small> / {activeServers.length}</small>
            </strong>
            <span className="stat-card__sub">
              {activeServers.length === 0
                ? 'Noch keine aktiven Server'
                : onlineServers.length === activeServers.length
                  ? 'Alle aktiven Server antworten'
                  : `${activeServers.length - onlineServers.length} derzeit nicht erreichbar`}
            </span>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-card__icon stat-card__icon--accent">
            <Users size={20} />
          </span>
          <div className="stat-card__body">
            <span className="stat-card__label">Spieler online</span>
            <strong className="stat-card__value">{playersOnline !== null ? formatNumber(playersOnline) : '–'}</strong>
            <span className="stat-card__sub">
              {playersOnline !== null
                ? reportingServers.length < onlineServers.length
                  ? `live aus ${reportingServers.length} von ${onlineServers.length} Online-Servern`
                  : 'live von den Servern gemeldet'
                : activeServers.length === 0
                  ? 'Sobald Server online sind, erscheint hier die Zahl'
                  : 'Keine Live-Spielerzahlen verfügbar'}
            </span>
          </div>
        </div>
        <div className="stat-card">
          <span className="stat-card__icon stat-card__icon--amber">
            <Star size={20} />
          </span>
          <div className="stat-card__body">
            <span className="stat-card__label">Deine Favoriten</span>
            <strong className="stat-card__value">{formatNumber(favorites.length)}</strong>
            <span className="stat-card__sub">
              {favorites.length > 0 ? 'Für die Schnellverbindung bereit' : 'Mit ★ im Serverbrowser markieren'}
            </span>
          </div>
        </div>
      </section>

      <section className="section-block">
        <div className="section-head">
          <div>
            <span className="eyebrow">Spiele</span>
            <h2>Fünf Welten. Ein Hub.</h2>
          </div>
          <Link to="/servers" className="text-link text-link--arrow">
            Alle Server ansehen <ChevronRight size={15} />
          </Link>
        </div>
        <div className="games-grid">
          {games.map((game) => {
            const stats = gameStats[game.id]
            const disabled = !game.enabled
            return (
              <Link
                key={game.id}
                to={`/servers?game=${game.id}`}
                className={cn('game-card', disabled && 'is-disabled')}
                style={{ ['--game-accent' as string]: game.accent || GAME_FALLBACK_ACCENT[game.id] }}
              >
                <img className="game-card__art" src={GAME_ART[game.id]} alt="" draggable={false} />
                <div className="game-card__shade" aria-hidden="true" />
                <div className="game-card__top">
                  <span className="game-card__short">{game.shortName}</span>
                  {disabled ? (
                    <Badge tone="muted">Deaktiviert</Badge>
                  ) : stats.online > 0 ? (
                    <Badge tone="success" dot pulse>
                      {stats.online} online
                    </Badge>
                  ) : stats.total > 0 ? (
                    <Badge tone="warning">Status nicht verfügbar</Badge>
                  ) : (
                    <Badge tone="muted">Kein Server</Badge>
                  )}
                </div>
                <div className="game-card__bottom">
                  <h3>{game.name}</h3>
                  <p>{game.tagline}</p>
                  <div className="game-card__stats">
                    <span>
                      <Server size={13} /> {stats.total} {stats.total === 1 ? 'Server' : 'Server'}
                    </span>
                    <span>
                      <Users size={13} /> {stats.players !== null ? `${formatNumber(stats.players)} Spieler` : 'Spieler –'}
                    </span>
                  </div>
                </div>
                <span className="game-card__arrow">
                  <ArrowRight size={17} />
                </span>
              </Link>
            )
          })}
        </div>
      </section>

      <div className="dash-columns">
        <div className="dash-main-col">
          <section className="section-block">
            <div className="section-head">
              <div>
                <span className="eyebrow">Schnellzugriff</span>
                <h2>Favorisierte Server</h2>
              </div>
              <Link to="/favorites" className="text-link text-link--arrow">
                Alle Favoriten <ChevronRight size={15} />
              </Link>
            </div>

            {enabledFavorites.length === 0 ? (
              <div className="panel panel--empty">
                <EmptyState
                  icon={Star}
                  title="Noch keine Favoriten"
                  text={
                    approvedServers.length === 0
                      ? isAdmin
                        ? 'Sobald Server eingetragen sind, kannst du deine Lieblingsserver mit einem Stern markieren.'
                        : 'Sobald ein Admin Server einträgt, kannst du deine Lieblingsserver mit einem Stern markieren.'
                      : 'Markiere Server im Serverbrowser mit dem Stern, um sie hier für die Schnellverbindung zu sammeln.'
                  }
                  action={
                    <Link to="/servers" className="btn btn--ghost">
                      Zum Serverbrowser <ArrowRight size={15} />
                    </Link>
                  }
                  compact
                />
              </div>
            ) : (
              <div className="quick-grid">
                {enabledFavorites.slice(0, 4).map((server) => {
                  const game = gamesById[server.gameId]
                  const gameEnabled = game?.enabled ?? true
                  const view = getStatusView(server, gameEnabled, maintenance.active)
                  const conditionMeta = SERVER_CONDITION_META[server.condition]
                  const hasCondition = server.condition !== 'normal'
                  const conditionBlocks = hasCondition && conditionMeta.blocksConnect
                  const conditionText = server.conditionNote || conditionMeta.description
                  const canConnect = server.enabled && gameEnabled && !maintenance.active && !conditionBlocks
                  const address = formatAddress(server.host, server.port)
                  const accessMeta = SERVER_ACCESS_META[server.accessMode]
                  const accessOutcome = getServerAccessOutcome(server, session?.user ?? null)
                  const accessBlocked = serverAccessNeedsRequest(accessOutcome)
                  const accessHintText = serverAccessHint(accessOutcome, server.accessMode, server.accessNote, address)
                  const accessStatusMeta =
                    accessOutcome === 'pending' || accessOutcome === 'rejected'
                      ? SERVER_ACCESS_REQUEST_STATUS_META[accessOutcome]
                      : null
                  const accessTone =
                    accessOutcome === 'accepted'
                      ? 'success'
                      : accessOutcome === 'rejected'
                        ? 'danger'
                        : accessOutcome === 'pending'
                          ? 'info'
                          : accessOutcome === 'bypass'
                            ? 'muted'
                            : accessMeta.tone
                  const primaryLabel = serverAccessPrimaryLabel(accessOutcome)
                  return (
                    <article key={server.id} className="quick-card" style={{ ['--game-accent' as string]: game?.accent ?? GAME_FALLBACK_ACCENT[server.gameId] }}>
                      <div className="quick-card__head">
                        <GameTile gameId={server.gameId} accent={game?.accent} size="md" />
                        <div className="quick-card__titles">
                          <span className="quick-card__game">
                            {game?.name ?? gameName(server.gameId)}
                            {server.gameMode ? ` · ${server.gameMode}` : ''}
                          </span>
                          <h3>{server.name}</h3>
                        </div>
                        <button
                          type="button"
                          className="star-btn is-active"
                          onClick={() => void setFavorite(server.id, false)}
                          title="Aus Favoriten entfernen"
                          aria-label="Aus Favoriten entfernen"
                        >
                          <Star size={16} fill="currentColor" />
                        </button>
                      </div>
                      <div className="quick-card__meta">
                        <span className="quick-card__badges">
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
                          {server.accessMode !== 'open' && accessStatusMeta && (
                            <Badge tone={accessStatusMeta.tone}>{accessStatusMeta.label}</Badge>
                          )}
                          <StatusPill server={server} gameEnabled={gameEnabled} />
                        </span>
                        <code>{address}</code>
                      </div>
                      {hasCondition && (
                        <p className={cn('quick-card__condition', `is-${conditionMeta.tone}`)}>
                          <strong>{conditionMeta.label}:</strong> {conditionText}
                        </p>
                      )}
                      {accessHintText && (
                        <p className={cn('quick-card__condition', `is-${accessTone}`)}>
                          <Lock size={12} /> {accessHintText}
                        </p>
                      )}
                      <div className="quick-card__foot">
                        <span className="quick-card__players">
                          <Users size={14} />
                          {server.status.state === 'online' && server.status.players !== null && server.status.maxPlayers !== null
                            ? `${server.status.players} / ${server.status.maxPlayers} Spieler`
                            : view.key === 'offline'
                              ? 'Server nicht erreichbar'
                              : 'Keine Live-Spielerzahl'}
                        </span>
                        <div className="quick-card__actions">
                          <button type="button" className="btn btn--ghost btn--small" onClick={() => setDetailServerId(server.id)}>
                            Details
                          </button>
                          <button
                            type="button"
                            className={cn('btn btn--primary btn--small', accessBlocked && 'btn--request')}
                            onClick={() => {
                              if (accessBlocked) openAccess(server)
                              else handleConnect(server)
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
                            {accessBlocked ? accessOutcome === 'pending' ? <Clock size={14} /> : <Send size={14} /> : <Play size={14} fill="currentColor" />}{' '}
                            {accessBlocked ? primaryLabel : 'Verbinden'}
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          <section className="section-block">
            <div className="section-head">
              <div>
                <span className="eyebrow">Verlauf</span>
                <h2>Zuletzt besuchte Server</h2>
              </div>
              <span className="section-head__note">
                <History size={14} /> Nur erfolgreiche Verbindungen
              </span>
            </div>
            <div className="panel">
              {recentVisits.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="Noch keine besuchten Server"
                  text="Sobald du dich mit einem Server verbindest, erscheint er hier für den schnellen Wiedereinstieg."
                  compact
                />
              ) : (
                <ul className="recent-list">
                  {recentVisits.map((entry) => {
                    const liveServer = entry.serverId !== null ? servers.find((server) => server.id === entry.serverId) : undefined
                    const game = gamesById[entry.gameId]
                    const canConnect = Boolean(liveServer && liveServer.enabled && (game?.enabled ?? true) && !maintenance.active)
                    return (
                      <li key={entry.id} className="recent-row">
                        <GameTile gameId={entry.gameId} accent={game?.accent} size="sm" />
                        <div className="recent-row__info">
                          <strong>{liveServer?.name ?? entry.serverName}</strong>
                          <span>
                            {game?.name ?? gameName(entry.gameId)} · <code>{formatAddress(entry.host, entry.port)}</code>
                          </span>
                        </div>
                        <span className="recent-row__time">
                          <Clock size={13} /> {formatRelative(entry.connectedAt)}
                        </span>
                        {liveServer ? (
                          canConnect ? (
                            <button type="button" className="btn btn--ghost btn--small" onClick={() => handleConnect(liveServer)}>
                              <Play size={13} fill="currentColor" /> Erneut verbinden
                            </button>
                          ) : (
                            <Badge tone={maintenance.active ? 'danger' : 'muted'}>{maintenance.active ? 'Wartung' : 'Deaktiviert'}</Badge>
                          )
                        ) : (
                          <Badge tone="muted">Server entfernt</Badge>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>

        <aside className="dash-side-col">
          <section className="panel side-panel">
            <div className="side-panel__head">
              <div>
                <span className="eyebrow">Kalender</span>
                <h3>Kommende Events</h3>
              </div>
              <CalendarDays size={19} />
            </div>
            {upcomingEvents.length === 0 ? (
              <EmptyState
                icon={CalendarDays}
                title="Keine anstehenden Events"
                text="Sobald die Community ein Event plant, erscheint der Termin hier."
                compact
              />
            ) : (
              <ul className="event-mini-list">
                {upcomingEvents.map((event) => (
                  <li key={event.id}>
                    <Link to={`/news?post=${event.id}`} className="event-mini">
                      <span className="event-mini__date">
                        <strong>{formatDateShort(event.eventStart).split(' ')[0]}</strong>
                        <small>{formatDateShort(event.eventStart).split(' ').slice(1).join(' ').replace('.', '')}</small>
                      </span>
                      <span className="event-mini__info">
                        <strong>{event.title}</strong>
                        <small>
                          <Clock size={12} /> {formatEventRange(event.eventStart, event.eventEnd)}
                        </small>
                        {event.location && (
                          <small>
                            <MapPin size={12} /> {event.location}
                          </small>
                        )}
                      </span>
                      <ChevronRight size={16} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link to="/news" className="side-panel__link">
              Alle Termine ansehen <ArrowRight size={14} />
            </Link>
          </section>

          <section className="panel side-panel">
            <div className="side-panel__head">
              <div>
                <span className="eyebrow">Live</span>
                <h3>Community live</h3>
              </div>
              <Radio size={19} />
            </div>
            {presence.length === 0 ? (
              <EmptyState
                icon={Users}
                title="Niemand online"
                text="Sobald Mitglieder den Launcher öffnen, erscheinen sie hier."
                compact
              />
            ) : (
              <ul className="presence-mini-list">
                {presence.slice(0, 4).map((entry) => (
                  <li key={entry.userId}>
                    <Link to="/community" className="presence-mini">
                      <Avatar name={entry.displayName} src={entry.avatar} size={32} />
                      <span className="presence-mini__body">
                        <strong>{entry.displayName}</strong>
                        <small>
                          {entry.activity
                            ? `Spielt ${gameName(entry.activity.gameId)} · ${entry.activity.serverName}`
                            : entry.lookingForGroup
                              ? 'Sucht eine Gruppe'
                              : 'Online im Launcher'}
                        </small>
                      </span>
                      {entry.activity ? (
                        <Badge tone="success" dot>
                          Spielt
                        </Badge>
                      ) : entry.lookingForGroup ? (
                        <Badge tone="violet">Suche Gruppe</Badge>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="side-panel__note">
              {playingCount} {playingCount === 1 ? 'spielt' : 'spielen'} gerade · {lfgCount} {lfgCount === 1 ? 'sucht' : 'suchen'} eine Gruppe
            </div>
            <Link to="/community" className="side-panel__link">
              Community live öffnen <ArrowRight size={14} />
            </Link>
          </section>

          <section className="panel side-panel">
            <div className="side-panel__head">
              <div>
                <span className="eyebrow">Aus der Community</span>
                <h3>Community-News</h3>
              </div>
              <Newspaper size={19} />
            </div>
            {latestNews.length === 0 ? (
              <EmptyState
                icon={Newspaper}
                title="Noch keine News"
                text="Ankündigungen und Neuigkeiten aus der Community erscheinen hier."
                compact
              />
            ) : (
              <ul className="news-mini-list">
                {latestNews.map((post) => (
                  <li key={post.id}>
                    <Link to={`/news?post=${post.id}`} className="news-mini">
                      <NewsImage post={post} className="news-mini__image" iconSize={20} />
                      <span className="news-mini__body">
                        <Badge tone={postTone(post.type)}>{postTypeMeta(post.type).short}</Badge>
                        <strong>{post.title}</strong>
                        <small>
                          {post.authorName} · {formatRelative(post.createdAt)}
                        </small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Link to="/news" className="side-panel__link">
              Alle News lesen <ArrowRight size={14} />
            </Link>
          </section>

          <section className="panel tip-panel">
            <div className="tip-panel__icon">
              <Gamepad2 size={20} />
            </div>
            <div>
              <strong>Status nicht verfügbar?</strong>
              <p>
                Nicht jeder Server erlaubt Statusabfragen oder antwortet rechtzeitig. Der Launcher zeigt dann ehrlich
                „Status nicht verfügbar“ statt erfundener Zahlen. Verbinden kannst du dich trotzdem.
              </p>
            </div>
          </section>
        </aside>
      </div>

      <ServerDetailsModal
        server={detailServer}
        game={detailServer ? gamesById[detailServer.gameId] : undefined}
        onClose={() => setDetailServerId(null)}
        onConnect={handleConnect}
        onAccess={openAccess}
      />

      <ServerAccessModal server={accessServer} onClose={() => setAccessServerId(null)} />
    </div>
  )
}
