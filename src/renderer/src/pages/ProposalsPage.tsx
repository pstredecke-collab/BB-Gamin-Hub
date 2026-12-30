import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUp,
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  Info,
  Lightbulb,
  Plus,
  RefreshCw,
  Server as ServerIcon,
  Trash2
} from 'lucide-react'
import type { ServerProposal } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage, onEvent } from '@/lib/api'
import { cn, formatAddress, formatDateTime, formatRelative, gameName } from '@/lib/format'
import { GAME_FALLBACK_ACCENT } from '@/lib/gameVisuals'
import { Avatar, Badge, EmptyState, GameTile, SpinnerBlock } from '@/components/ui'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ProposalFormModal } from '@/components/ProposalFormModal'

type ProposalFilter = 'all' | 'open' | 'accepted'

const FILTERS: Array<{ value: ProposalFilter; label: string }> = [
  { value: 'all', label: 'Alle' },
  { value: 'open', label: 'Offen' },
  { value: 'accepted', label: 'Aufgenommen' }
]

function sortProposals(list: ServerProposal[]): ServerProposal[] {
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'open' ? -1 : 1
    if (a.status === 'open') {
      if (a.voteCount !== b.voteCount) return b.voteCount - a.voteCount
      return a.createdAt.localeCompare(b.createdAt) || a.id - b.id
    }
    return (b.acceptedAt ?? '').localeCompare(a.acceptedAt ?? '') || b.id - a.id
  })
}

export function ProposalsPage(): React.JSX.Element {
  const { session, isAdmin, gamesById, reloadServers, refreshServerStatus, toast } = useApp()
  const [proposals, setProposals] = useState<ServerProposal[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filter, setFilter] = useState<ProposalFilter>('all')
  const [formOpen, setFormOpen] = useState(false)
  const [pendingVotes, setPendingVotes] = useState<Set<number>>(new Set())
  const [acceptTarget, setAcceptTarget] = useState<ServerProposal | null>(null)
  const [accepting, setAccepting] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ServerProposal | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(
    async (initial = false): Promise<void> => {
      if (initial) setLoading(true)
      try {
        const next = await api('proposals.list')
        setProposals(next)
        setLoadError(null)
      } catch (error) {
        const message = getErrorMessage(error)
        if (initial) setLoadError(message)
        else toast.error('Vorschläge konnten nicht aktualisiert werden', message)
      } finally {
        if (initial) setLoading(false)
      }
    },
    [toast]
  )

  useEffect(() => {
    void load(true)
  }, [load])

  // Live updates: new proposals, votes, accepted or deleted proposals in other windows.
  useEffect(() => {
    const off = onEvent('proposals:changed', () => {
      void load(false)
    })
    return off
  }, [load])

  const counts = useMemo(
    () => ({
      all: proposals.length,
      open: proposals.filter((proposal) => proposal.status === 'open').length,
      accepted: proposals.filter((proposal) => proposal.status === 'accepted').length
    }),
    [proposals]
  )

  const filtered = useMemo(
    () => sortProposals(proposals.filter((proposal) => filter === 'all' || proposal.status === filter)),
    [proposals, filter]
  )

  const handleCreated = (created: ServerProposal): void => {
    setProposals((previous) =>
      previous.some((proposal) => proposal.id === created.id)
        ? previous.map((proposal) => (proposal.id === created.id ? created : proposal))
        : [created, ...previous]
    )
  }

  const toggleVote = async (proposal: ServerProposal): Promise<void> => {
    if (proposal.status !== 'open' || pendingVotes.has(proposal.id)) return
    setPendingVotes((previous) => new Set(previous).add(proposal.id))
    try {
      const updated = await api('proposals.vote', { id: proposal.id, vote: !proposal.hasVoted })
      setProposals((previous) => previous.map((item) => (item.id === updated.id ? updated : item)))
    } catch (error) {
      toast.error('Abstimmung nicht gespeichert', getErrorMessage(error))
      void load(false)
    } finally {
      setPendingVotes((previous) => {
        const next = new Set(previous)
        next.delete(proposal.id)
        return next
      })
    }
  }

  const confirmAccept = async (): Promise<void> => {
    if (!acceptTarget || accepting) return
    setAccepting(true)
    try {
      const result = await api('proposals.accept', { id: acceptTarget.id })
      setProposals((previous) => previous.map((item) => (item.id === result.proposal.id ? result.proposal : item)))
      setAcceptTarget(null)
      await reloadServers()
      void refreshServerStatus(result.server.id)
      toast.success(
        'Vorschlag aufgenommen',
        `„${result.server.name}“ ist jetzt im Serverbrowser eingetragen. Der Live-Status wird abgefragt.`
      )
    } catch (error) {
      toast.error('Vorschlag konnte nicht aufgenommen werden', getErrorMessage(error))
    } finally {
      setAccepting(false)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api('proposals.delete', { id: deleteTarget.id })
      setProposals((previous) => previous.filter((item) => item.id !== deleteTarget.id))
      toast.success(
        deleteTarget.status === 'accepted' ? 'Vorschlag entfernt' : 'Vorschlag gelöscht',
        deleteTarget.status === 'accepted'
          ? 'Der angenommene Server bleibt im Serverbrowser bestehen.'
          : `„${deleteTarget.name}“ und alle Stimmen wurden entfernt.`
      )
      setDeleteTarget(null)
    } catch (error) {
      toast.error('Vorschlag konnte nicht gelöscht werden', getErrorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  const emptyTitle =
    filter === 'accepted'
      ? 'Noch keine aufgenommenen Vorschläge'
      : filter === 'open'
        ? 'Keine offenen Vorschläge'
        : 'Noch keine Vorschläge'
  const emptyText =
    filter === 'accepted'
      ? 'Sobald ein Administrator einen Vorschlag als Server aufnimmt, erscheint er hier.'
      : filter === 'open'
        ? 'Alle eingereichten Vorschläge wurden bereits aufgenommen oder entfernt. Reiche gern einen neuen ein.'
        : 'Reiche den ersten Gameserver-Vorschlag ein. Alle Mitglieder können anschließend dafür abstimmen.'

  return (
    <div className="proposals-page">
      <section className="news-toolbar panel">
        <div className="news-tabs" role="tablist" aria-label="Vorschläge filtern">
          {FILTERS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filter === tab.value}
              className={cn('news-tab', filter === tab.value && 'is-active')}
              onClick={() => setFilter(tab.value)}
            >
              {tab.label}
              <span>{counts[tab.value]}</span>
            </button>
          ))}
        </div>
        <div className="news-toolbar__actions">
          <button type="button" className="btn btn--primary" onClick={() => setFormOpen(true)}>
            <Plus size={17} /> Vorschlag einreichen
          </button>
        </div>
      </section>

      {loading && proposals.length === 0 ? (
        <div className="panel">
          <SpinnerBlock label="Vorschläge werden geladen …" />
        </div>
      ) : loadError && proposals.length === 0 ? (
        <div className="panel panel--empty">
          <EmptyState
            icon={CircleAlert}
            title="Vorschläge konnten nicht geladen werden"
            text={loadError}
            action={
              <button type="button" className="btn btn--ghost" onClick={() => void load(true)}>
                <RefreshCw size={15} /> Erneut versuchen
              </button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="panel panel--empty">
          <EmptyState
            icon={Lightbulb}
            title={emptyTitle}
            text={emptyText}
            action={
              filter !== 'accepted' ? (
                <button type="button" className="btn btn--primary" onClick={() => setFormOpen(true)}>
                  <Plus size={16} /> Vorschlag einreichen
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="proposals-grid">
          {filtered.map((proposal) => {
            const open = proposal.status === 'open'
            const game = gamesById[proposal.gameId]
            const own = session?.user.id === proposal.authorId
            const canDelete = isAdmin || (own && open)
            const pending = pendingVotes.has(proposal.id)
            const deleteLabel = isAdmin && !own ? 'Vorschlag löschen' : open ? 'Vorschlag zurückziehen' : 'Vorschlag entfernen'
            const style = {
              '--game-accent': game?.accent ?? GAME_FALLBACK_ACCENT[proposal.gameId]
            } as CSSProperties
            return (
              <article key={proposal.id} className={cn('proposal-card', !open && 'is-accepted')} style={style}>
                <div className="proposal-card__vote-col">
                  <button
                    type="button"
                    className={cn('proposal-vote', open && proposal.hasVoted && 'is-voted', !open && 'is-closed')}
                    onClick={() => void toggleVote(proposal)}
                    disabled={!open || pending}
                    aria-pressed={open ? proposal.hasVoted : undefined}
                    aria-label={
                      open
                        ? proposal.hasVoted
                          ? `Stimme für ${proposal.name} zurücknehmen`
                          : `Für ${proposal.name} stimmen`
                        : `Abstimmung beendet: ${proposal.voteCount} Stimmen für ${proposal.name}`
                    }
                    title={
                      open
                        ? proposal.hasVoted
                          ? 'Klicken, um deine Stimme zurückzunehmen'
                          : 'Für diesen Vorschlag stimmen'
                        : 'Die Abstimmung ist abgeschlossen.'
                    }
                  >
                    <ArrowUp size={20} strokeWidth={2.4} />
                    <strong>{proposal.voteCount}</strong>
                    <span>{open ? (proposal.hasVoted ? 'Abgestimmt' : 'Stimme') : 'Ergebnis'}</span>
                  </button>
                </div>

                <div className="proposal-card__body">
                  <header className="proposal-card__head">
                    <div className="proposal-card__identity">
                      <GameTile gameId={proposal.gameId} accent={game?.accent} size="md" />
                      <div className="proposal-card__titles">
                        <div className="proposal-card__game">
                          <span>{game?.name ?? gameName(proposal.gameId)}</span>
                          {proposal.gameMode && (
                            <>
                              <span className="dot-sep" />
                              <span className="proposal-card__mode">{proposal.gameMode}</span>
                            </>
                          )}
                        </div>
                        <h3 className="proposal-card__name">{proposal.name}</h3>
                      </div>
                    </div>
                    <Badge tone={open ? 'accent' : 'success'} dot>
                      {open ? 'Offen' : 'Aufgenommen'}
                    </Badge>
                  </header>

                  <p className="proposal-card__desc">{proposal.description || 'Keine Beschreibung angegeben.'}</p>

                  <div className="proposal-card__address">
                    <code>{formatAddress(proposal.host, proposal.port)}</code>
                    <span>Query-Port {proposal.queryPort}</span>
                  </div>

                  <div className="proposal-card__meta">
                    <div className="proposal-card__author" title={proposal.authorUsername ? `@${proposal.authorUsername}` : undefined}>
                      <Avatar name={proposal.authorName} src={proposal.authorAvatar} size={26} />
                      <span>
                        Vorgeschlagen von <strong>{proposal.authorName}</strong> ·{' '}
                        <span title={formatDateTime(proposal.createdAt)}>{formatRelative(proposal.createdAt)}</span>
                      </span>
                    </div>
                    <div className="proposal-card__actions">
                      {open && isAdmin && (
                        <button type="button" className="btn btn--primary btn--small" onClick={() => setAcceptTarget(proposal)}>
                          <ServerIcon size={15} /> Als Server aufnehmen
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          className="icon-btn icon-btn--danger"
                          onClick={() => setDeleteTarget(proposal)}
                          title={deleteLabel}
                          aria-label={deleteLabel}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </div>

                  {!open && (
                    <div className="proposal-card__accepted">
                      <span className="proposal-card__accepted-text">
                        <CircleCheck size={15} />
                        {proposal.acceptedByName ? `Aufgenommen von ${proposal.acceptedByName}` : 'Als Server aufgenommen'}
                        {proposal.acceptedAt ? ` · ${formatRelative(proposal.acceptedAt)}` : ''}
                      </span>
                      {proposal.acceptedServerId !== null && (
                        <Link to={`/servers?game=${proposal.gameId}`} className="text-link text-link--inline">
                          Zum Serverbrowser <ArrowUpRight size={14} />
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <div className="proposal-note">
        <Info size={15} />
        <span>
          <strong>So funktioniert’s:</strong> Jedes Mitglied reicht einen Vorschlag mit echten Serverdaten ein und hat eine Stimme
          pro Vorschlag. Ein Administrator prüft die Vorschläge und nimmt sie als Server auf – erst danach erscheint der Server im
          Serverbrowser. Die Abstimmung ist eine Entscheidungshilfe, keine automatische Aufnahme.
        </span>
      </div>

      <ProposalFormModal open={formOpen} onClose={() => setFormOpen(false)} onCreated={handleCreated} />

      <ConfirmDialog
        open={Boolean(acceptTarget)}
        title="Als Server aufnehmen?"
        text={
          acceptTarget
            ? `„${acceptTarget.name}“ (${formatAddress(acceptTarget.host, acceptTarget.port)}, ${gameName(acceptTarget.gameId)}) wird als Server im Serverbrowser angelegt. Die vorgeschlagenen Daten werden übernommen und der Live-Status wird danach abgefragt.`
            : ''
        }
        confirmLabel="Als Server aufnehmen"
        loading={accepting}
        onCancel={() => {
          if (!accepting) setAcceptTarget(null)
        }}
        onConfirm={() => void confirmAccept()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.status === 'accepted' ? 'Vorschlag entfernen?' : 'Vorschlag löschen?'}
        text={
          deleteTarget
            ? deleteTarget.status === 'accepted'
              ? `„${deleteTarget.name}“ wird aus der Vorschlagsliste entfernt. Der bereits angelegte Server im Serverbrowser bleibt bestehen.`
              : `„${deleteTarget.name}“ und alle abgegebenen Stimmen werden dauerhaft entfernt. Das kann nicht rückgängig gemacht werden.`
            : ''
        }
        confirmLabel={deleteTarget?.status === 'accepted' ? 'Vorschlag entfernen' : 'Endgültig löschen'}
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
