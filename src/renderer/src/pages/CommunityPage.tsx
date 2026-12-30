import { useMemo } from 'react'
import { Gamepad2, Play, Radio, RotateCcw, Users } from 'lucide-react'
import type { ServerWithStatus } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { Avatar, Badge, EmptyState, GameTile } from '@/components/ui'
import { cn, formatAddress, formatRelative, gameName, roleLabel } from '@/lib/format'
import { GAME_ART, GAME_FALLBACK_ACCENT } from '@/lib/gameVisuals'

export function CommunityPage(): React.JSX.Element {
  const { session, presence, servers, gamesById, maintenance, setLookingForGroup, clearOwnActivity, startConnect } = useApp()

  const ownId = session?.user.id
  const own = ownId !== undefined ? presence.find((entry) => entry.userId === ownId) ?? null : null
  const others = useMemo(() => presence.filter((entry) => entry.userId !== ownId), [presence, ownId])
  const playing = others.filter((entry) => entry.activity !== null)
  const online = others.filter((entry) => entry.activity === null)
  const playingCount = presence.filter((entry) => entry.activity !== null).length
  const lfgCount = presence.filter((entry) => entry.lookingForGroup).length

  if (!session) return <></>

  const gameEnabledFor = (server: ServerWithStatus): boolean => gamesById[server.gameId]?.enabled ?? true
  const canConnect = (server: ServerWithStatus): boolean => server.enabled && gameEnabledFor(server) && !maintenance.active
  const connectHint = (server: ServerWithStatus): string => {
    if (maintenance.active) return 'Wegen Wartung gesperrt'
    if (!server.enabled) return 'Server ist deaktiviert'
    if (!gameEnabledFor(server)) return 'Spiel ist deaktiviert'
    return 'Server verbinden'
  }

  const handleConnect = (server: ServerWithStatus): void => {
    void startConnect(server)
  }

  return (
    <div className="community-page">
      <section className="panel presence-self">
        <div className="presence-self__main">
          <span className="presence-self__avatar">
            <Avatar name={session.user.displayName} src={session.user.avatar} size={54} />
            <span className={cn('presence-self__dot', own?.activity && 'is-playing')} title="Online im Launcher" />
          </span>
          <div className="presence-self__text">
            <span className="eyebrow">Dein Status</span>
            <h2>
              {session.user.displayName} <small>@{session.user.username} · {roleLabel(session.user.role, session.user.isOwner)}</small>
            </h2>
            {own?.activity ? (
              <p className="presence-self__activity">
                <strong>Spielt gerade {gameName(own.activity.gameId)}</strong> auf {own.activity.serverName}
                <span>
                  seit {formatRelative(own.activity.connectedAt)} · <code>{formatAddress(own.activity.host, own.activity.port)}</code>
                </span>
              </p>
            ) : (
              <p className="presence-self__idle">
                {own?.lookingForGroup
                  ? 'Du suchst gerade eine Gruppe. Andere Mitglieder sehen das in der Liste unten.'
                  : 'Gerade mit keinem Server verbunden. Sobald du dich über den Launcher verbindest, sehen andere, was du spielst.'}
              </p>
            )}
          </div>
        </div>
        <div className="presence-self__actions">
          <button
            type="button"
            className={cn('btn presence-lfg-btn', own?.lookingForGroup ? 'is-active' : 'btn--ghost')}
            aria-pressed={Boolean(own?.lookingForGroup)}
            onClick={() => void setLookingForGroup(!own?.lookingForGroup)}
            title="Andere Mitglieder sehen, dass du eine Gruppe suchst"
          >
            <Users size={16} /> {own?.lookingForGroup ? 'Suche Gruppe aktiv' : 'Suche Gruppe'}
          </button>
          {own?.activity && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void clearOwnActivity()}
              title="Spielstatus ausblenden, ohne dich abzumelden"
            >
              <RotateCcw size={15} /> Status zurücksetzen
            </button>
          )}
        </div>
      </section>

      <div className="presence-summary" role="status">
        <span className="presence-summary__item is-online">
          <span className="presence-dot is-online" /> <strong>{presence.length}</strong> online
        </span>
        <span className="presence-summary__item is-playing">
          <span className="presence-dot is-playing" /> <strong>{playingCount}</strong> spielen gerade
        </span>
        <span className="presence-summary__item is-lfg">
          <span className="presence-dot is-lfg" /> <strong>{lfgCount}</strong> suchen eine Gruppe
        </span>
        <span className="presence-summary__live">
          <Radio size={14} /> Live aktualisiert
        </span>
      </div>

      <section className="section-block">
        <div className="section-head">
          <div>
            <span className="eyebrow">Live</span>
            <h2>Spielt gerade</h2>
          </div>
          <span className="section-head__note">
            <Gamepad2 size={14} /> Über den Launcher verbunden
          </span>
        </div>

        {playing.length === 0 ? (
          <div className="panel panel--empty">
            <EmptyState
              icon={Gamepad2}
              title="Gerade spielt niemand"
              text="Sobald ein anderes Mitglied über den Launcher auf einem Server ist, erscheint hier, wer was spielt – inklusive Server und Adresse."
              compact
            />
          </div>
        ) : (
          <div className="presence-grid">
            {playing.map((entry) => {
              const activity = entry.activity
              if (!activity) return null
              const game = gamesById[activity.gameId]
              const server = servers.find((item) => item.id === activity.serverId)
              return (
                <article
                  key={entry.userId}
                  className="presence-card"
                  style={{
                    ['--game-accent' as string]: game?.accent ?? GAME_FALLBACK_ACCENT[activity.gameId],
                    backgroundImage: `linear-gradient(180deg, rgba(10, 8, 18, 0.25), rgba(10, 8, 18, 0.92) 62%), url(${GAME_ART[activity.gameId]})`
                  }}
                >
                  <div className="presence-card__head">
                    <Avatar name={entry.displayName} src={entry.avatar} size={44} />
                    <div className="presence-card__who">
                      <strong>{entry.displayName}</strong>
                      <span>
                        @{entry.username} · {roleLabel(entry.role, entry.isOwner)}
                      </span>
                    </div>
                    {entry.lookingForGroup && (
                      <Badge tone="violet" dot>
                        Gruppe gesucht
                      </Badge>
                    )}
                  </div>

                  <div className="presence-card__game">
                    <GameTile gameId={activity.gameId} accent={game?.accent} size="md" />
                    <div className="presence-card__game-text">
                      <span className="presence-card__game-name">
                        <span className="presence-dot is-playing" /> Spielt {game?.name ?? gameName(activity.gameId)}
                      </span>
                      <strong>{activity.serverName}</strong>
                      <code>{formatAddress(activity.host, activity.port)}</code>
                    </div>
                  </div>

                  <div className="presence-card__foot">
                    <span className="presence-card__since">seit {formatRelative(activity.connectedAt)}</span>
                    {server ? (
                      <button
                        type="button"
                        className="btn btn--primary btn--small"
                        onClick={() => handleConnect(server)}
                        disabled={!canConnect(server)}
                        title={connectHint(server)}
                      >
                        <Play size={14} fill="currentColor" /> Verbinden
                      </button>
                    ) : (
                      <Badge tone="muted">Server nicht mehr verfügbar</Badge>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {online.length > 0 && (
        <section className="section-block">
          <div className="section-head">
            <div>
              <span className="eyebrow">Im Launcher</span>
              <h2>Online</h2>
            </div>
            <span className="section-head__note">
              <Users size={14} /> {online.length} {online.length === 1 ? 'Mitglied' : 'Mitglieder'} ohne laufendes Spiel
            </span>
          </div>
          <div className="panel presence-online-panel">
            <ul className="presence-online-list">
              {online.map((entry) => (
                <li key={entry.userId} className="presence-online">
                  <span className="presence-self__avatar presence-self__avatar--small">
                    <Avatar name={entry.displayName} src={entry.avatar} size={38} />
                    <span className="presence-self__dot is-online" />
                  </span>
                  <div className="presence-online__who">
                    <strong>{entry.displayName}</strong>
                    <span>
                      @{entry.username} · {roleLabel(entry.role, entry.isOwner)}
                    </span>
                  </div>
                  {entry.lookingForGroup ? (
                    <Badge tone="violet" dot>
                      Sucht Gruppe
                    </Badge>
                  ) : (
                    <Badge tone="success" dot>
                      Online
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {others.length === 0 && (
        <div className="panel panel--empty">
          <EmptyState
            icon={Users}
            title="Außer dir ist gerade niemand online"
            text="Öffnet ein anderes Mitglied den Launcher, erscheint es hier automatisch – ohne Neuladen."
            compact
          />
        </div>
      )}

      <div className="browser-footnote">
        <Radio size={14} />
        <span>
          <strong>So funktioniert die Anzeige:</strong> Als „spielt gerade“ zählt nur eine erfolgreiche Verbindung über den Launcher.
          Der Status endet beim Abmelden, beim Zurücksetzen oder spätestens nach sechs Stunden. Online ist, wer den Launcher geöffnet
          hat und innerhalb der letzten 90 Sekunden ein Lebenszeichen gesendet hat. Die Liste aktualisiert sich live für alle PCs.
        </span>
      </div>
    </div>
  )
}
