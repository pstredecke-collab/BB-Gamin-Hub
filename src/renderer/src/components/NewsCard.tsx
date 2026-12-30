import { ArrowRight, CalendarDays, MapPin, Pencil, Pin, Trash2 } from 'lucide-react'
import type { NewsPost } from '@shared/types'
import { Badge } from './ui'
import { NewsImage, postTone } from './NewsImage'
import {
  cn,
  eventStatusLabel,
  formatDateShort,
  formatEventRange,
  formatRelative,
  isEventUpcoming,
  postTypeMeta
} from '@/lib/format'

export function NewsCard({
  post,
  featured = false,
  isAdmin = false,
  onOpen,
  onEdit,
  onDelete
}: {
  post: NewsPost
  featured?: boolean
  isAdmin?: boolean
  onOpen: (post: NewsPost) => void
  onEdit?: (post: NewsPost) => void
  onDelete?: (post: NewsPost) => void
}): React.JSX.Element {
  const meta = postTypeMeta(post.type)
  const eventStatus = post.type === 'event' ? eventStatusLabel(post) : null
  const excerpt = post.summary || post.body.replace(/\s+/g, ' ').slice(0, 180)

  return (
    <article
      className={cn('news-card', featured && 'news-card--featured', !post.published && 'is-draft')}
      onClick={() => onOpen(post)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(post)
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`${meta.label}: ${post.title}`}
    >
      <NewsImage post={post} className="news-card__image" iconSize={featured ? 46 : 32} />

      <div className="news-card__body">
        <div className="news-card__meta">
          <Badge tone={postTone(post.type)}>{meta.label}</Badge>
          {post.pinned && (
            <span className="news-pin">
              <Pin size={12} /> Angepinnt
            </span>
          )}
          {!post.published && <Badge tone="warning">Entwurf</Badge>}
          {eventStatus && <Badge tone={eventStatus.tone === 'violet' ? 'violet' : 'muted'}>{eventStatus.label}</Badge>}
        </div>

        <h3 className="news-card__title">{post.title}</h3>
        {excerpt && <p className="news-card__excerpt">{excerpt}</p>}

        {post.type === 'event' && post.eventStart && (
          <div className="news-card__event">
            <span className="event-date">
              <strong>{formatDateShort(post.eventStart).split(' ')[0]}</strong>
              <span>{formatDateShort(post.eventStart).split(' ').slice(1).join(' ').replace('.', '')}</span>
            </span>
            <div className="news-card__event-info">
              <span>
                <CalendarDays size={13} /> {formatEventRange(post.eventStart, post.eventEnd)}
              </span>
              {post.location && (
                <span>
                  <MapPin size={13} /> {post.location}
                </span>
              )}
            </div>
          </div>
        )}

        <div className="news-card__footer">
          <span className="news-card__author">
            {post.authorName} · {formatRelative(post.createdAt)}
          </span>
          <span className="news-card__more">
            Weiterlesen <ArrowRight size={14} />
          </span>
        </div>
      </div>

      {isAdmin && (onEdit || onDelete) && (
        <div className="news-card__tools">
          {onEdit && (
            <button
              type="button"
              className="icon-btn"
              onClick={(event) => {
                event.stopPropagation()
                onEdit(post)
              }}
              title="Beitrag bearbeiten"
              aria-label="Beitrag bearbeiten"
            >
              <Pencil size={15} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="icon-btn icon-btn--danger"
              onClick={(event) => {
                event.stopPropagation()
                onDelete(post)
              }}
              title="Beitrag löschen"
              aria-label="Beitrag löschen"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      )}

      {post.type === 'event' && isEventUpcoming(post) && <span className="news-card__stripe" aria-hidden="true" />}
    </article>
  )
}
