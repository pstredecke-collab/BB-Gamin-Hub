import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, Newspaper, Plus } from 'lucide-react'
import type { NewsPost, PostType } from '@shared/types'
import { POST_TYPES } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn, postTypeMeta } from '@/lib/format'
import { EmptyState, SpinnerBlock, Toggle } from '@/components/ui'
import { NewsCard } from '@/components/NewsCard'
import { NewsDetailModal } from '@/components/NewsDetailModal'
import { NewsFormModal } from '@/components/NewsFormModal'
import { ConfirmDialog } from '@/components/ConfirmDialog'

type NewsFilter = 'all' | PostType

export function NewsPage(): React.JSX.Element {
  const { news, isAdmin, reloadNews, toast } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const [filter, setFilter] = useState<NewsFilter>('all')
  const [showDrafts, setShowDrafts] = useState(false)
  const [adminPosts, setAdminPosts] = useState<NewsPost[] | null>(null)
  const [loadingAdmin, setLoadingAdmin] = useState(false)
  const [detailPostId, setDetailPostId] = useState<number | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingPost, setEditingPost] = useState<NewsPost | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<NewsPost | null>(null)
  const [deleting, setDeleting] = useState(false)

  const loadAdminPosts = useCallback(async (): Promise<void> => {
    if (!isAdmin) return
    setLoadingAdmin(true)
    try {
      setAdminPosts(await api('news.list', { includeDrafts: true }))
    } catch (error) {
      toast.error('Beiträge konnten nicht geladen werden', getErrorMessage(error))
    } finally {
      setLoadingAdmin(false)
    }
  }, [isAdmin, toast])

  useEffect(() => {
    if (isAdmin && showDrafts) void loadAdminPosts()
    // Reload drafts whenever the public news list changes (e.g. after publishing).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, showDrafts, news])

  const posts = isAdmin && showDrafts ? adminPosts ?? [] : news
  const draftPoolHidden = isAdmin && showDrafts && adminPosts === null && loadingAdmin

  const postParam = searchParams.get('post')
  const queryPostId = postParam && Number.isFinite(Number(postParam)) ? Number(postParam) : null
  const activeDetailId = detailPostId ?? queryPostId
  const selectedPost = useMemo(() => {
    if (activeDetailId === null) return null
    return (
      news.find((post) => post.id === activeDetailId) ??
      adminPosts?.find((post) => post.id === activeDetailId) ??
      null
    )
  }, [activeDetailId, news, adminPosts])

  const counts = useMemo(() => {
    const result: Record<NewsFilter, number> = { all: posts.length, news: 0, announcement: 0, maintenance: 0, event: 0 }
    for (const post of posts) result[post.type] += 1
    return result
  }, [posts])

  const filtered = useMemo(() => {
    const list = posts.filter((post) => filter === 'all' || post.type === filter)
    return [...list].sort((a, b) => {
      if (filter === 'event') {
        const now = Date.now()
        const aStart = a.eventStart ? new Date(a.eventStart).getTime() : Number.MAX_SAFE_INTEGER
        const bStart = b.eventStart ? new Date(b.eventStart).getTime() : Number.MAX_SAFE_INTEGER
        const aEnd = a.eventEnd ? new Date(a.eventEnd).getTime() : aStart + 2 * 60 * 60 * 1000
        const bEnd = b.eventEnd ? new Date(b.eventEnd).getTime() : bStart + 2 * 60 * 60 * 1000
        const aUpcoming = aEnd >= now
        const bUpcoming = bEnd >= now
        if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1
        if (aUpcoming) return aStart - bStart
        return bStart - aStart
      }
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
  }, [posts, filter])

  const featured = filter === 'all' ? filtered.find((post) => post.pinned && post.published) ?? null : null
  const rest = featured ? filtered.filter((post) => post.id !== featured.id) : filtered

  const closeDetail = (): void => {
    setDetailPostId(null)
    if (searchParams.has('post')) {
      const params = new URLSearchParams(searchParams)
      params.delete('post')
      setSearchParams(params, { replace: true })
    }
  }

  const openCreate = (): void => {
    setEditingPost(null)
    setFormOpen(true)
  }

  const openEdit = (post: NewsPost): void => {
    closeDetail()
    setEditingPost(post)
    setFormOpen(true)
  }

  const requestDelete = (post: NewsPost): void => {
    setDeleteTarget(post)
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api('news.delete', { id: deleteTarget.id })
      toast.success('Beitrag gelöscht', `„${deleteTarget.title}“ wurde entfernt.`)
      if (activeDetailId === deleteTarget.id) closeDetail()
      setDeleteTarget(null)
      await reloadNews()
      if (isAdmin && showDrafts) await loadAdminPosts()
    } catch (error) {
      toast.error('Löschen fehlgeschlagen', getErrorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  const filterTabs: Array<{ value: NewsFilter; label: string }> = [
    { value: 'all', label: 'Alle' },
    ...POST_TYPES.map((type) => ({ value: type as NewsFilter, label: postTypeMeta(type).short }))
  ]

  return (
    <div className="news-page">
      <section className="news-toolbar panel">
        <div className="news-tabs" role="tablist" aria-label="Beiträge filtern">
          {filterTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={filter === tab.value}
              className={cn('news-tab', filter === tab.value && 'is-active')}
              onClick={() => setFilter(tab.value)}
            >
              {tab.label}
              <span>{tab.value === 'all' && isAdmin && showDrafts ? (adminPosts?.length ?? counts.all) : counts[tab.value]}</span>
            </button>
          ))}
        </div>
        <div className="news-toolbar__actions">
          {isAdmin && (
            <label className="fav-filter" title="Auch unveröffentlichte Entwürfe anzeigen">
              {showDrafts ? <Eye size={15} /> : <EyeOff size={15} />}
              <span>Entwürfe</span>
              <Toggle checked={showDrafts} onChange={setShowDrafts} label="Entwürfe anzeigen" />
            </label>
          )}
          {isAdmin && (
            <button type="button" className="btn btn--primary" onClick={openCreate}>
              <Plus size={17} /> Beitrag veröffentlichen
            </button>
          )}
        </div>
      </section>

      {draftPoolHidden ? (
        <div className="panel">
          <SpinnerBlock label="Beiträge werden geladen …" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="panel panel--empty">
          <EmptyState
            icon={Newspaper}
            title={showDrafts && isAdmin ? 'Keine Beiträge in dieser Kategorie' : 'Noch keine Beiträge in dieser Kategorie'}
            text={
              isAdmin
                ? 'Veröffentliche eine Neuigkeit, Ankündigung, Wartung oder ein Event für die Community.'
                : 'Sobald ein Administrator Beiträge veröffentlicht, erscheinen sie hier.'
            }
            action={
              isAdmin ? (
                <button type="button" className="btn btn--primary" onClick={openCreate}>
                  <Plus size={16} /> Beitrag veröffentlichen
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="news-grid">
          {featured && (
            <NewsCard
              post={featured}
              featured
              isAdmin={isAdmin}
              onOpen={(post) => setDetailPostId(post.id)}
              onEdit={openEdit}
              onDelete={requestDelete}
            />
          )}
          {rest.map((post) => (
            <NewsCard
              key={post.id}
              post={post}
              isAdmin={isAdmin}
              onOpen={(entry) => setDetailPostId(entry.id)}
              onEdit={openEdit}
              onDelete={requestDelete}
            />
          ))}
        </div>
      )}

      <NewsDetailModal
        post={selectedPost}
        isAdmin={isAdmin}
        onClose={closeDetail}
        onEdit={openEdit}
        onDelete={requestDelete}
      />

      <NewsFormModal
        open={formOpen}
        post={editingPost}
        initialType={filter === 'all' ? 'news' : filter}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          if (isAdmin && showDrafts) void loadAdminPosts()
        }}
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
