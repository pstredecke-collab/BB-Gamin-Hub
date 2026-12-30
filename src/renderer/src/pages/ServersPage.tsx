import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Info,
  Plus,
  RotateCcw,
  Search,
  Server as ServerIcon,
  SlidersHorizontal,
  Star,
  X
} from 'lucide-react'
import { GAME_ORDER, GAME_META } from '@shared/games'
import { serverTagLabel } from '@shared/serverTags'
import type { GameId, ServerWithStatus } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn, formatRelative, getStatusView } from '@/lib/format'
import { EmptyState, Spinner, Toggle } from '@/components/ui'
import { ServerCard } from '@/components/ServerCard'
import { ServerDetailsModal } from '@/components/ServerDetailsModal'
import { ServerFormModal } from '@/components/ServerFormModal'
import { ServerStatusModal } from '@/components/ServerStatusModal'
import { ServerAccessModal } from '@/components/ServerAccessModal'
import { ConfirmDialog } from '@/components/ConfirmDialog'

type GameFilter = 'all' | GameId
type StatusFilter = 'all' | 'online' | 'offline' | 'unavailable'
type SortKey = 'recommended' | 'name' | 'game' | 'players' | 'ping'

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Alle' },
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
  { value: 'unavailable', label: 'Nicht verfügbar' }
]

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'recommended', label: 'Meiste Empfehlungen' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'game', label: 'Spiel' },
  { value: 'players', label: 'Meiste Spieler' },
  { value: 'ping', label: 'Bester Ping' }
]

export function ServersPage({ favoritesMode = false }: { favoritesMode?: boolean }): React.JSX.Element {
  const { servers, gamesById, games, isAdmin, setFavorite, startConnect, reloadServers, refreshServerStatus, toast, maintenance } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()

  const initialGame = (): GameFilter => {
    if (favoritesMode) return 'all'
    const param = searchParams.get('game')
    return param && (GAME_ORDER as readonly string[]).includes(param) ? (param as GameId) : 'all'
  }

  const [search, setSearch] = useState('')
  const [gameFilter, setGameFilter] = useState<GameFilter>(initialGame)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [favoritesOnly, setFavoritesOnly] = useState(favoritesMode || searchParams.get('fav') === '1')
  const [sortBy, setSortBy] = useState<SortKey>('name')

  const [detailServerId, setDetailServerId] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingServer, setEditingServer] = useState<ServerWithStatus | null>(null)
  const [statusServerId, setStatusServerId] = useState<number | null>(null)
  const [accessServerId, setAccessServerId] = useState<number | null>(null)
  const [initialFormGame, setInitialFormGame] = useState<GameId | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ServerWithStatus | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Keep the game filter in sync with dashboard deep links (?game=rust).
  useEffect(() => {
    if (favoritesMode) return
    const param = searchParams.get('game')
    if (param && (GAME_ORDER as readonly string[]).includes(param)) {
      setGameFilter(param as GameId)
    } else if (!param) {
      setGameFilter('all')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, favoritesMode])

  const selectGame = (next: GameFilter): void => {
    setGameFilter(next)
    if (favoritesMode) return
    const params = new URLSearchParams(searchParams)
    if (next === 'all') params.delete('game')
    else params.set('game', next)
    if (favoritesOnly) params.set('fav', '1')
    setSearchParams(params, { replace: true })
  }

  const onlyFav = favoritesMode || favoritesOnly
  const approvedServers = useMemo(() => servers.filter((server) => server.reviewStatus === 'approved'), [servers])

  const gameCounts = useMemo(() => {
    const counts: Record<GameFilter, number> = { all: 0, minecraft: 0, dayz: 0, rust: 0, ark: 0, fivem: 0 }
    for (const server of approvedServers) {
      if (onlyFav && !server.favorite) continue
      counts.all += 1
      counts[server.gameId] += 1
    }
    return counts
  }, [approvedServers, onlyFav])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const list = approvedServers.filter((server) => {
      if (onlyFav && !server.favorite) return false
      if (gameFilter !== 'all' && server.gameId !== gameFilter) return false
      const view = getStatusView(server, gamesById[server.gameId]?.enabled ?? true, maintenance.active)
      if (statusFilter === 'online' && view.key !== 'online') return false
      if (statusFilter === 'offline' && view.key !== 'offline') return false
      if (statusFilter === 'unavailable' && view.key !== 'unavailable' && view.key !== 'disabled') return false
      if (query) {
        const haystack = [
          server.name,
          server.host,
          server.description,
          server.gameMode,
          server.gameId,
          gamesById[server.gameId]?.name ?? GAME_META[server.gameId]?.name ?? '',
          `${server.host}:${server.port}`,
          server.tags.join(' '),
          server.tags.map(serverTagLabel).join(' ')
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })

    const gameIndex = (gameId: GameId): number => (GAME_ORDER as readonly string[]).indexOf(gameId)
    return list.sort((a, b) => {
      if (sortBy === 'recommended') {
        if (b.recommendCount !== a.recommendCount) return b.recommendCount - a.recommendCount
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1
        return a.name.localeCompare(b.name, 'de')
      }
      if (sortBy === 'game') {
        const diff = gameIndex(a.gameId) - gameIndex(b.gameId)
        return diff !== 0 ? diff : a.name.localeCompare(b.name, 'de')
      }
      if (sortBy === 'players') {
        const pa = a.status.state === 'online' && a.status.players !== null ? a.status.players : -1
        const pb = b.status.state === 'online' && b.status.players !== null ? b.status.players : -1
        return pb !== pa ? pb - pa : a.name.localeCompare(b.name, 'de')
      }
      if (sortBy === 'ping') {
        const pa = a.status.state === 'online' && a.status.pingMs !== null ? a.status.pingMs : Number.POSITIVE_INFINITY
        const pb = b.status.state === 'online' && b.status.pingMs !== null ? b.status.pingMs : Number.POSITIVE_INFINITY
        return pa !== pb ? pa - pb : a.name.localeCompare(b.name, 'de')
      }
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1
      return a.name.localeCompare(b.name, 'de')
    })
  }, [approvedServers, onlyFav, gameFilter, gamesById, statusFilter, search, sortBy, maintenance.active])

  const latestCheck = useMemo(() => {
    let latest: string | null = null
    for (const server of filtered) {
      const checked = server.status.lastCheckedAt
      if (checked && (!latest || new Date(checked).getTime() > new Date(latest).getTime())) latest = checked
    }
    return latest
  }, [filtered])

  const detailServer = detailServerId !== null ? servers.find((server) => server.id === detailServerId) ?? null : null
  const statusServer = statusServerId !== null ? servers.find((server) => server.id === statusServerId) ?? null : null
  const accessServer = accessServerId !== null ? servers.find((server) => server.id === accessServerId) ?? null : null
  const filtersActive = search.trim() !== '' || gameFilter !== 'all' || statusFilter !== 'all' || (!favoritesMode && favoritesOnly)

  const resetFilters = (): void => {
    setSearch('')
    setStatusFilter('all')
    if (!favoritesMode) setFavoritesOnly(false)
    selectGame('all')
  }

  const openCreate = (): void => {
    setEditingServer(null)
    setInitialFormGame(gameFilter === 'all' ? null : gameFilter)
    setFormOpen(true)
  }

  const openEdit = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    setEditingServer(server)
    setInitialFormGame(null)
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

  const handleToggleFavorite = (server: ServerWithStatus): void => {
    void setFavorite(server.id, !server.favorite)
  }

  const handleConnect = (server: ServerWithStatus): void => {
    setDetailServerId(null)
    void startConnect(server)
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
    <div className="servers-page">
      {favoritesMode && (
        <div className="page-banner page-banner--favorites">
          <div className="page-banner__icon">
            <Star size={20} fill="currentColor" />
          </div>
          <div>
            <strong>Deine Favoriten</strong>
            <span>Mit ★ markierte Server stehen hier für die Schnellverbindung bereit – immer mit aktuellem Live-Status.</span>
          </div>
        </div>
      )}

      <section className="browser-toolbar panel">
        <div className="browser-toolbar__row">
          <label className="search-field">
            <Search size={17} />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Server, Adresse oder Spielmodus suchen …"
              aria-label="Server suchen"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="Suche löschen">
                <X size={15} />
              </button>
            )}
          </label>

          <div className="segmented" role="group" aria-label="Nach Online-Status filtern">
            {STATUS_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={cn('segmented__item', statusFilter === option.value && 'is-active')}
                onClick={() => setStatusFilter(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          <label className="select-inline" title="Sortierung">
            <SlidersHorizontal size={15} />
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as SortKey)}
              aria-label="Server sortieren"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          {!favoritesMode && (
            <label className="fav-filter">
              <Star size={15} />
              <span>Nur Favoriten</span>
              <Toggle checked={favoritesOnly} onChange={setFavoritesOnly} label="Nur Favoriten anzeigen" />
            </label>
          )}

          {isAdmin && (
            <button type="button" className="btn btn--primary browser-toolbar__add" onClick={openCreate}>
              <Plus size={17} /> Server hinzufügen
            </button>
          )}
        </div>

        <div className="browser-toolbar__chips" role="group" aria-label="Nach Spiel filtern">
          <button
            type="button"
            className={cn('filter-chip', gameFilter === 'all' && 'is-active')}
            onClick={() => selectGame('all')}
          >
            <span className="filter-chip__all">Alle</span>
            <span className="filter-chip__count">{gameCounts.all}</span>
          </button>
          {GAME_ORDER.map((gameId) => {
            const meta = GAME_META[gameId]
            const game = gamesById[gameId]
            return (
              <button
                key={gameId}
                type="button"
                className={cn('filter-chip', gameFilter === gameId && 'is-active', game?.enabled === false && 'is-disabled')}
                onClick={() => selectGame(gameId)}
                style={{ ['--chip-accent' as string]: game?.accent ?? meta.accent }}
              >
                <span className="filter-chip__dot" />
                {meta.name}
                {game?.enabled === false && <small>deaktiviert</small>}
                <span className="filter-chip__count">{gameCounts[gameId]}</span>
              </button>
            )
          })}
        </div>
      </section>

      <div className="browser-resultbar">
        <div className="browser-resultbar__left">
          <strong>
            {filtered.length} {filtered.length === 1 ? 'Server' : 'Server'}
          </strong>
          <span className="dot-sep" />
          <span>
            {latestCheck ? `Letzte Statusabfrage ${formatRelative(latestCheck)}` : 'Noch keine Statusabfrage durchgeführt'}
          </span>
        </div>
        <div className="browser-resultbar__right">
          {filtersActive && (
            <button type="button" className="text-link text-link--inline" onClick={resetFilters}>
              <RotateCcw size={13} /> Filter zurücksetzen
            </button>
          )}
          <span className="browser-resultbar__hint" title="Timeouts oder blockierte Abfragen werden nie als erfundene Spielerzahlen dargestellt.">
            <Info size={14} /> Nur echte Serverdaten
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="panel panel--empty server-empty">
          {favoritesMode && approvedServers.filter((server) => server.favorite).length === 0 ? (
            <EmptyState
              icon={Star}
              title="Noch keine Favoriten"
              text="Markiere Server im Serverbrowser mit dem Stern. Sie erscheinen dann hier für den schnellen Beitritt."
              action={
                <a href="#/servers" className="btn btn--primary">
                  <ServerIcon size={16} /> Serverbrowser öffnen
                </a>
              }
            />
          ) : approvedServers.length === 0 ? (
            <EmptyState
              icon={ServerIcon}
              title="Noch keine Server eingetragen"
              text={
                isAdmin
                  ? 'Lege den ersten Gameserver der Community an. Der Live-Status wird direkt danach über das passende Protokoll abgefragt.'
                  : 'Ein Administrator kann Server im Admin-Center anlegen. Oder trage deinen eigenen Gameserver unter „Server von Mitgliedern“ ein.'
              }
              action={
                isAdmin ? (
                  <button type="button" className="btn btn--primary" onClick={openCreate}>
                    <Plus size={16} /> Ersten Server hinzufügen
                  </button>
                ) : (
                  <Link to="/member-servers" className="btn btn--primary">
                    <Plus size={16} /> Eigenen Server eintragen
                  </Link>
                )
              }
            />
          ) : (
            <EmptyState
              icon={Search}
              title="Keine Server für diese Filter"
              text="Passe Suche, Spiel, Status oder Favoritenfilter an, um wieder Server zu sehen."
              action={
                <button type="button" className="btn btn--ghost" onClick={resetFilters}>
                  <RotateCcw size={15} /> Filter zurücksetzen
                </button>
              }
            />
          )}
        </div>
      ) : (
        <div className="servers-grid">
          {filtered.map((server) => (
            <ServerCard
              key={server.id}
              server={server}
              game={gamesById[server.gameId]}
              isAdmin={isAdmin}
              onConnect={handleConnect}
              onDetails={(entry) => setDetailServerId(entry.id)}
              onToggleFavorite={handleToggleFavorite}
              onEdit={openEdit}
              onDelete={(entry) => setPendingDelete(entry)}
              onStatus={openStatus}
              onAccess={openAccess}
            />
          ))}
        </div>
      )}

      <div className="browser-footnote">
        <Info size={14} />
        <span>
          <strong>Online</strong> = Server hat auf die Statusabfrage geantwortet. <strong>Offline</strong> = Verbindung wurde
          abgelehnt oder Host nicht auflösbar. <strong>Status nicht verfügbar</strong> = Abfrage nicht möglich, z. B. wegen
          Timeout oder nicht unterstützter Abfrage. Es werden niemals Werte geschätzt. Mit <strong>Empfehlen</strong> markieren Mitglieder
          Server, die sie weiterempfehlen – eine Empfehlung pro Konto und Server, nicht beim eigenen Server.
        </span>
      </div>

      <ServerDetailsModal
        server={detailServer}
        game={detailServer ? gamesById[detailServer.gameId] : undefined}
        onClose={() => setDetailServerId(null)}
        onConnect={handleConnect}
        onEdit={openEdit}
        onStatus={openStatus}
        onAccess={openAccess}
      />

      <ServerStatusModal server={statusServer} onClose={() => setStatusServerId(null)} />

      <ServerAccessModal server={accessServer} onClose={() => setAccessServerId(null)} />

      <ServerFormModal
        open={formOpen}
        server={editingServer}
        games={games}
        initialGameId={initialFormGame}
        onClose={() => setFormOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Server löschen?"
        text={
          pendingDelete
            ? `„${pendingDelete.name}“ wird dauerhaft entfernt. Favoriten und Verlaufseinträge zu diesem Server werden bereinigt. Das kann nicht rückgängig gemacht werden.`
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
