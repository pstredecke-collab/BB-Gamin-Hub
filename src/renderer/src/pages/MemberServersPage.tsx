import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Info, Plus, RotateCcw, Search, ShieldCheck, SlidersHorizontal, Tag, Users, X } from 'lucide-react'
import { GAME_ORDER, GAME_META } from '@shared/games'
import { SERVER_TAGS, SERVER_TAG_IDS, serverTagLabel, type ServerTagId } from '@shared/serverTags'
import type { GameId, ServerWithStatus } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { EmptyState } from '@/components/ui'
import { ServerCard } from '@/components/ServerCard'
import { ServerDetailsModal } from '@/components/ServerDetailsModal'
import { ServerFormModal } from '@/components/ServerFormModal'
import { ServerStatusModal } from '@/components/ServerStatusModal'
import { ServerAccessModal } from '@/components/ServerAccessModal'
import { ConfirmDialog } from '@/components/ConfirmDialog'

type GameFilter = 'all' | GameId
type TagFilter = 'all' | ServerTagId
type SortKey = 'recommended' | 'newest' | 'players' | 'ping' | 'name'

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'recommended', label: 'Meiste Empfehlungen' },
  { value: 'newest', label: 'Neueste zuerst' },
  { value: 'players', label: 'Meiste Spieler' },
  { value: 'ping', label: 'Bester Ping' },
  { value: 'name', label: 'Name (A–Z)' }
]

export function MemberServersPage(): React.JSX.Element {
  const { session, isAdmin, servers, games, gamesById, setFavorite, startConnect, reloadServers, toast } = useApp()
  const [search, setSearch] = useState('')
  const [gameFilter, setGameFilter] = useState<GameFilter>('all')
  const [tagFilter, setTagFilter] = useState<TagFilter>('all')
  const [sortBy, setSortBy] = useState<SortKey>('recommended')
  const [formOpen, setFormOpen] = useState(false)
  const [editingServer, setEditingServer] = useState<ServerWithStatus | null>(null)
  const [statusServerId, setStatusServerId] = useState<number | null>(null)
  const [accessServerId, setAccessServerId] = useState<number | null>(null)
  const [detailServerId, setDetailServerId] = useState<number | null>(null)
  const [pendingDelete, setPendingDelete] = useState<ServerWithStatus | null>(null)
  const [deleting, setDeleting] = useState(false)

  const memberServers = useMemo(
    () => servers.filter((server) => server.ownerId !== null && server.reviewStatus === 'approved'),
    [servers]
  )
  const pendingServers = useMemo(
    () => servers.filter((server) => server.reviewStatus === 'pending' && (server.ownerId === session?.user.id || isAdmin)),
    [servers, session?.user.id, isAdmin]
  )

  const gameCounts = useMemo(() => {
    const counts: Record<GameFilter, number> = { all: 0, minecraft: 0, dayz: 0, rust: 0, ark: 0, fivem: 0 }
    for (const server of memberServers) {
      counts.all += 1
      counts[server.gameId] += 1
    }
    return counts
  }, [memberServers])

  const tagCounts = useMemo(() => {
    const counts = Object.fromEntries(SERVER_TAG_IDS.map((id) => [id, 0])) as Record<ServerTagId, number>
    for (const server of memberServers) {
      for (const tag of server.tags) counts[tag] += 1
    }
    return counts
  }, [memberServers])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return memberServers
      .filter((server) => {
        if (gameFilter !== 'all' && server.gameId !== gameFilter) return false
        if (tagFilter !== 'all' && !server.tags.includes(tagFilter)) return false
        if (!query) return true
        const haystack = [
          server.name,
          server.host,
          server.description,
          server.gameMode,
          server.gameId,
          gamesById[server.gameId]?.name ?? GAME_META[server.gameId]?.name ?? '',
          `${server.host}:${server.port}`,
          server.ownerName ?? '',
          server.ownerUsername ?? '',
          server.tags.join(' '),
          server.tags.map(serverTagLabel).join(' ')
        ]
          .join(' ')
          .toLowerCase()
        return haystack.includes(query)
      })
      .sort((a, b) => {
        if (sortBy === 'recommended') {
          if (b.recommendCount !== a.recommendCount) return b.recommendCount - a.recommendCount
          return b.createdAt.localeCompare(a.createdAt) || b.id - a.id
        }
        if (sortBy === 'newest') return b.createdAt.localeCompare(a.createdAt) || b.id - a.id
        if (sortBy === 'players') {
          const pa = a.status.state === 'online' && a.status.players !== null ? a.status.players : -1
          const pb = b.status.state === 'online' && b.status.players !== null ? b.status.players : -1
          return pb !== pa ? pb - pa : b.createdAt.localeCompare(a.createdAt)
        }
        if (sortBy === 'ping') {
          const pa = a.status.state === 'online' && a.status.pingMs !== null ? a.status.pingMs : Number.POSITIVE_INFINITY
          const pb = b.status.state === 'online' && b.status.pingMs !== null ? b.status.pingMs : Number.POSITIVE_INFINITY
          return pa !== pb ? pa - pb : b.createdAt.localeCompare(a.createdAt)
        }
        return a.name.localeCompare(b.name, 'de') || b.id - a.id
      })
  }, [memberServers, gameFilter, tagFilter, search, gamesById, sortBy])

  const detailServer = detailServerId !== null ? servers.find((server) => server.id === detailServerId) ?? null : null
  const statusServer = statusServerId !== null ? servers.find((server) => server.id === statusServerId) ?? null : null
  const accessServer = accessServerId !== null ? servers.find((server) => server.id === accessServerId) ?? null : null
  const filtersActive = search.trim() !== '' || gameFilter !== 'all' || tagFilter !== 'all'
  const ownCount = session ? memberServers.filter((server) => server.ownerId === session.user.id).length : 0

  const resetFilters = (): void => {
    setSearch('')
    setGameFilter('all')
    setTagFilter('all')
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
    <div className="servers-page member-servers-page">
      <div className="page-banner page-banner--member">
        <div className="page-banner__icon">
          <Users size={20} />
        </div>
        <div>
          <strong>Server von Mitgliedern</strong>
          <span>
            Jedes angemeldete Mitglied kann hier eigene Gameserver eintragen, mit bis zu vier Tags versehen und Server anderer Mitglieder
            empfehlen. Neue und geänderte Einträge prüft zuerst ein Administrator – erst danach erscheinen sie im Serverbrowser. Sortiere
            nach Empfehlungen, Spielern oder Ping. Bearbeiten oder löschen kannst du nur deine eigenen Einträge – Administratoren dürfen alle
            Server verwalten.
          </span>
        </div>
      </div>

      {pendingServers.length > 0 && (
        <section className="member-pending panel" aria-label="Server in Prüfung">
          <div className="member-pending__head">
            <span className="member-pending__icon">
              <ShieldCheck size={18} />
            </span>
            <div>
              <strong>
                {pendingServers.length === 1 ? '1 Server wartet auf Prüfung' : `${pendingServers.length} Server warten auf Prüfung`}
              </strong>
              <span>Ein Administrator prüft den Eintrag. Erst danach erscheint er im Serverbrowser und wird live abgefragt.</span>
            </div>
            {isAdmin && (
              <Link to="/admin?tab=servers" className="btn btn--primary btn--small">
                Im Admin-Center prüfen
              </Link>
            )}
          </div>
          <div className="servers-grid">
            {pendingServers.map((server) => (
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
        </section>
      )}

      <section className="browser-toolbar panel">
        <div className="browser-toolbar__row">
          <label className="search-field">
            <Search size={17} />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Server, Adresse, Spielmodus oder Mitglied suchen …"
              aria-label="Server von Mitgliedern suchen"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="Suche löschen">
                <X size={15} />
              </button>
            )}
          </label>

          <label className="select-inline" title="Sortierung">
            <SlidersHorizontal size={15} />
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value as SortKey)} aria-label="Server sortieren">
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <button type="button" className="btn btn--primary browser-toolbar__add" onClick={openCreate}>
            <Plus size={17} /> Eigenen Server eintragen
          </button>
        </div>

        <div className="browser-toolbar__chips" role="group" aria-label="Nach Spiel filtern">
          <button
            type="button"
            className={cn('filter-chip', gameFilter === 'all' && 'is-active')}
            onClick={() => setGameFilter('all')}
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
                onClick={() => setGameFilter(gameId)}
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

        <div className="browser-toolbar__chips browser-toolbar__chips--tags" role="group" aria-label="Nach Tags filtern">
          <span className="tag-filter-label">
            <Tag size={13} /> Tags
          </span>
          <button
            type="button"
            className={cn('tag-filter', tagFilter === 'all' && 'is-active')}
            onClick={() => setTagFilter('all')}
            aria-pressed={tagFilter === 'all'}
          >
            Alle
          </button>
          {SERVER_TAGS.map((tag) => {
            const count = tagCounts[tag.id]
            return (
              <button
                key={tag.id}
                type="button"
                className={cn('tag-filter', tagFilter === tag.id && 'is-active')}
                onClick={() => setTagFilter(tag.id)}
                aria-pressed={tagFilter === tag.id}
                title={tag.hint}
                disabled={count === 0 && tagFilter !== tag.id}
              >
                {tag.label}
                {count > 0 && <span className="tag-filter__count">{count}</span>}
              </button>
            )
          })}
        </div>
      </section>

      <div className="browser-resultbar">
        <div className="browser-resultbar__left">
          <strong>{filtered.length} Server</strong>
          <span className="dot-sep" />
          <span>{ownCount > 0 ? `${ownCount} von dir eingetragen` : 'Von Mitgliedern der Community eingetragen'}</span>
        </div>
        <div className="browser-resultbar__right">
          {filtersActive && (
            <button type="button" className="text-link text-link--inline" onClick={resetFilters}>
              <RotateCcw size={13} /> Filter zurücksetzen
            </button>
          )}
          <span
            className="browser-resultbar__hint"
            title="Timeouts oder blockierte Abfragen werden nie als erfundene Spielerzahlen dargestellt."
          >
            <Info size={14} /> Nur echte Serverdaten
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="panel panel--empty server-empty">
          {memberServers.length === 0 ? (
            <EmptyState
              icon={Users}
              title="Noch keine Server von Mitgliedern"
              text="Trage den ersten eigenen Gameserver ein. Ein Administrator prüft den Eintrag; danach erscheint er hier und im Serverbrowser – mit echtem Live-Status, Tags und Empfehlungen."
              action={
                <button type="button" className="btn btn--primary" onClick={openCreate}>
                  <Plus size={16} /> Eigenen Server eintragen
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={Search}
              title="Keine Server für diese Filter"
              text="Passe Suche, Spiel oder Tag an, um wieder Server von Mitgliedern zu sehen."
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
          <strong>Von Mitgliedern eingetragen:</strong> Neue und geänderte Einträge prüft ein Administrator, bevor sie live abgefragt werden
          und im Serverbrowser erscheinen. Jedes Konto kann pro Server einmal „Empfohlen“ vergeben – nicht beim eigenen Server. Sortiere nach
          Empfehlungen, Spielern oder Ping und filtere nach Tags. Bearbeiten und löschen kannst du nur deine eigenen Einträge; Administratoren
          dürfen alle Server verwalten.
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
        initialGameId={gameFilter === 'all' ? null : gameFilter}
        memberMode
        onClose={() => setFormOpen(false)}
        onSaved={(_saved, mode) => {
          if (mode === 'create') resetFilters()
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Server löschen?"
        text={
          pendingDelete
            ? `„${pendingDelete.name}“${
                pendingDelete.ownerId !== session?.user.id && pendingDelete.ownerUsername
                  ? ` von @${pendingDelete.ownerUsername}`
                  : ''
              } wird dauerhaft aus „Server von Mitgliedern“ und dem Serverbrowser entfernt. Favoriten zu diesem Server werden entfernt, der Verbindungsverlauf bleibt erhalten. Das kann nicht rückgängig gemacht werden.`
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
