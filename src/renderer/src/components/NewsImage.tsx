import { useEffect, useState } from 'react'
import { CalendarDays, Megaphone, Newspaper, Wrench } from 'lucide-react'
import type { NewsPost, PostType } from '@shared/types'
import { cn } from '@/lib/format'

const ICONS: Record<PostType, typeof Newspaper> = {
  news: Newspaper,
  announcement: Megaphone,
  maintenance: Wrench,
  event: CalendarDays
}

export function postTone(type: PostType): 'accent' | 'violet' | 'danger' | 'info' {
  switch (type) {
    case 'announcement':
      return 'violet'
    case 'maintenance':
      return 'danger'
    case 'event':
      return 'info'
    default:
      return 'accent'
  }
}

export function NewsImage({
  post,
  className,
  iconSize = 34
}: {
  post: Pick<NewsPost, 'type' | 'imageUrl' | 'title'>
  className?: string
  iconSize?: number
}): React.JSX.Element {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [post.imageUrl])

  const Icon = ICONS[post.type]

  if (!post.imageUrl || failed) {
    return (
      <div className={cn('news-visual', `news-visual--${postTone(post.type)}`, className)} aria-hidden="true">
        <div className="news-visual__grid" />
        <Icon size={iconSize} />
      </div>
    )
  }

  return (
    <div className={cn('news-visual news-visual--image', className)}>
      <img src={post.imageUrl} alt="" loading="lazy" onError={() => setFailed(true)} draggable={false} />
    </div>
  )
}
