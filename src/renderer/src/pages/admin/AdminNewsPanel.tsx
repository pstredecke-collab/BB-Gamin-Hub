import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarDays, Eye, Newspaper, Pencil, Pin, Plus, Trash2 } from 'lucide-react'
import type { NewsPost, PostType } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { eventStatusLabel, formatEventRange, formatRelative, postTypeMeta } from '@/lib/format'
import { Badge, EmptyState, SpinnerBlock } from '@/components/ui'
import { NewsImage, postTone } from '@/components/NewsImage'
import { NewsFormModal } from '@/components/NewsFormModal'
import { NewsDetailModal } from '@/components/NewsDetailModal'
import { ConfirmDialog } from '@/components/ConfirmDialog'

export function AdminNewsPanel(): React.JSX.Element {
  const { news, reloadNews, toast } = useApp()
  const [posts, setPosts] = useState<NewsPost[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | PostType>('all')
  const [formOpen, setFormOpen] = useState(false)
  const [editingPost, setEditingPost] = useState<NewsPost | null>(null)
  const [detailPostId, setDetailPostId] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<NewsPost | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setPosts(await api('news.list', { includeDrafts: true }))
    } catch (error) {
      toast.error('Beiträge konnten nicht geladen werden', getErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
    // Refresh when public news changed (e.g. after publishing in another view).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [news])

  const filtered = useMemo(() => {
    const list = posts ?? []
    return filter === 'all' ? list : list.filter((post) => post.type === filter)
  }, [posts, filter])

  const detailPost = detailPostId !== null ? (posts ?? []).find((post) => post.id === detailPostId) ?? null : null
  const publishedCount = (posts ?? []).filter((post) => post.published).length
  const draftCount = (posts ?? []).filter((post) => !post.published).length
  const eventCount = (posts ?? []).filter((post) => post.type === 'event').length

  const openCreate = (): void => {
    setEditingPost(null)
    setFormOpen(true)
  }

  const openEdit = (post: NewsPost): void => {
    setDetailPostId(null)
    setEditingPost(post)
    setFormOpen(true)
  }

  const closeDetail = (): void => setDetailPostId(null)

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api('news.delete', { id: deleteTarget.id })
      toast.success('Beitrag gelöscht', `„${deleteTarget.title}“ wurde entfernt.`)
      if (detailPostId === deleteTarget.id) setDetailPostId(null)
      setDeleteTarget(null)
      await Promise.all([reloadNews(), load()])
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
            <Newspaper size={19} /> News & Events
          </h3>
          <p>
            {posts?.length ?? 0} Beiträge · {publishedCount} veröffentlicht · {draftCount} Entwürfe · {eventCount} Events. Beiträge
            erscheinen für Mitglieder nur, wenn sie veröffentlicht sind.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={openCreate}>
          <Plus size={17} /> Beitrag veröffentlichen
        </button>
      </div>

      <div className="admin-filter-row">
        {(['all', 'news', 'announcement', 'maintenance', 'event'] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={filter === value ? 'filter-chip is-active' : 'filter-chip'}
            onClick={() => setFilter(value)}
          >
            {value === 'all' ? 'Alle' : postTypeMeta(value).short}
            <span className="filter-chip__count">
              {value === 'all' ? posts?.length ?? 0 : (posts ?? []).filter((post) => post.type === value).length}
            </span>
          </button>
        ))}
      </div>

      {loading && posts === null ? (
        <SpinnerBlock label="Beiträge werden geladen …" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Newspaper}
          title="Keine Beiträge vorhanden"
          text="Veröffentliche Neuigkeiten, Ankündigungen, Wartungshinweise oder Events für die Community."
          action={
            <button type="button" className="btn btn--primary" onClick={openCreate}>
              <Plus size={16} /> Beitrag veröffentlichen
            </button>
          }
        />
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-table--news">
            <thead>
              <tr>
                <th>Beitrag</th>
                <th>Termin</th>
                <th>Status</th>
                <th>Veröffentlicht</th>
                <th className="align-right">Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((post) => {
                const meta = postTypeMeta(post.type)
                const eventStatus = post.type === 'event' ? eventStatusLabel(post) : null
                return (
                  <tr key={post.id} className={!post.published ? 'is-muted' : undefined}>
                    <td>
                      <button type="button" className="admin-news-cell" onClick={() => setDetailPostId(post.id)} title="Beitrag ansehen">
                        <NewsImage post={post} className="admin-news-cell__thumb" iconSize={17} />
                        <span>
                          <strong>{post.title}</strong>
                          <span className="admin-news-cell__badges">
                            <Badge tone={postTone(post.type)}>{meta.label}</Badge>
                            {post.pinned && (
                              <span className="news-pin">
                                <Pin size={11} /> Angepinnt
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td>
                      {post.type === 'event' && post.eventStart ? (
                        <>
                          <span className="admin-cell-main">
                            <CalendarDays size={13} /> {formatEventRange(post.eventStart, post.eventEnd)}
                          </span>
                          <small className="admin-cell-sub">{post.location || 'Kein Ort angegeben'}</small>
                        </>
                      ) : (
                        <span className="admin-cell-sub">–</span>
                      )}
                    </td>
                    <td>
                      {!post.published ? (
                        <Badge tone="warning" dot>
                          Entwurf
                        </Badge>
                      ) : eventStatus ? (
                        <Badge tone={eventStatus.tone === 'violet' ? 'violet' : 'muted'} dot>
                          {eventStatus.label}
                        </Badge>
                      ) : (
                        <Badge tone="success" dot>
                          Veröffentlicht
                        </Badge>
                      )}
                    </td>
                    <td>
                      <span className="admin-cell-main">{post.authorName}</span>
                      <small className="admin-cell-sub">{formatRelative(post.createdAt)}</small>
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <button type="button" className="icon-btn" onClick={() => setDetailPostId(post.id)} title="Vorschau" aria-label="Vorschau">
                          <Eye size={16} />
                        </button>
                        <button type="button" className="icon-btn" onClick={() => openEdit(post)} title="Bearbeiten" aria-label="Bearbeiten">
                          <Pencil size={16} />
                        </button>
                        <button type="button" className="icon-btn icon-btn--danger" onClick={() => setDeleteTarget(post)} title="Löschen" aria-label="Löschen">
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

      <NewsDetailModal post={detailPost} isAdmin onClose={closeDetail} onEdit={openEdit} onDelete={setDeleteTarget} />

      <NewsFormModal
        open={formOpen}
        post={editingPost}
        initialType={filter === 'all' ? 'news' : filter}
        onClose={() => setFormOpen(false)}
        onSaved={() => void load()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Beitrag löschen?"
        text={deleteTarget ? `„${deleteTarget.title}“ wird dauerhaft entfernt. Das kann nicht rückgängig gemacht werden.` : ''}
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
