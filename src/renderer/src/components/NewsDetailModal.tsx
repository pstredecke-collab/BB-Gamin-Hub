import { CalendarDays, Clock, MapPin, Pencil, Pin, Trash2 } from 'lucide-react'
import type { NewsPost } from '@shared/types'
import { Modal } from './Modal'
import { Badge } from './ui'
import { NewsImage, postTone } from './NewsImage'
import { eventStatusLabel, formatDateTime, formatEventRange, formatRelative, postTypeMeta } from '@/lib/format'

export function NewsDetailModal({
  post,
  isAdmin,
  onClose,
  onEdit,
  onDelete
}: {
  post: NewsPost | null
  isAdmin: boolean
  onClose: () => void
  onEdit: (post: NewsPost) => void
  onDelete: (post: NewsPost) => void
}): React.JSX.Element | null {
  if (!post) return null
  const meta = postTypeMeta(post.type)
  const eventStatus = post.type === 'event' ? eventStatusLabel(post) : null
  const paragraphs = post.body.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean)

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      className="news-detail-modal"
      title={post.title}
      eyebrow={`${meta.label} · ${formatDateTime(post.createdAt)}`}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Schließen
          </button>
          {isAdmin && (
            <>
              <button type="button" className="btn btn--ghost btn--danger-text" onClick={() => onDelete(post)}>
                <Trash2 size={15} /> Löschen
              </button>
              <button type="button" className="btn btn--primary" onClick={() => onEdit(post)}>
                <Pencil size={15} /> Bearbeiten
              </button>
            </>
          )}
        </>
      }
    >
      <NewsImage post={post} className="news-detail__image" iconSize={48} />

      <div className="news-detail__meta">
        <Badge tone={postTone(post.type)}>{meta.label}</Badge>
        {post.pinned && (
          <span className="news-pin">
            <Pin size={12} /> Angepinnt
          </span>
        )}
        {!post.published && <Badge tone="warning">Entwurf – nur für Admins sichtbar</Badge>}
        {eventStatus && <Badge tone={eventStatus.tone === 'violet' ? 'violet' : 'muted'}>{eventStatus.label}</Badge>}
      </div>

      {post.type === 'event' && post.eventStart && (
        <div className="news-detail__event">
          <div>
            <CalendarDays size={18} />
            <div>
              <span>Termin</span>
              <strong>{formatEventRange(post.eventStart, post.eventEnd)}</strong>
            </div>
          </div>
          {post.location && (
            <div>
              <MapPin size={18} />
              <div>
                <span>Ort</span>
                <strong>{post.location}</strong>
              </div>
            </div>
          )}
        </div>
      )}

      {post.summary && <p className="news-detail__lead">{post.summary}</p>}

      <div className="news-detail__body">
        {paragraphs.map((block, index) => (
          <p key={index}>
            {block.split('\n').map((line, lineIndex) => (
              <span key={lineIndex}>
                {line}
                {lineIndex < block.split('\n').length - 1 && <br />}
              </span>
            ))}
          </p>
        ))}
      </div>

      <div className="news-detail__footer">
        <span>{post.authorName}</span>
        <span>
          <Clock size={13} /> {formatRelative(post.createdAt)} · {formatDateTime(post.createdAt)}
        </span>
      </div>
    </Modal>
  )
}
