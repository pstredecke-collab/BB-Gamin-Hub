import type { NewsInput, NewsPost, PostType } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'

interface NewsRow {
  id: number
  type: PostType
  title: string
  summary: string
  body: string
  image_url: string | null
  event_start: string | null
  event_end: string | null
  location: string | null
  pinned: number
  published: number
  author_name: string
  created_at: string
  updated_at: string
}

export function mapNewsRow(row: NewsRow): NewsPost {
  return {
    id: Number(row.id),
    type: row.type,
    title: row.title,
    summary: row.summary,
    body: row.body,
    imageUrl: row.image_url,
    eventStart: row.event_start,
    eventEnd: row.event_end,
    location: row.location,
    pinned: Boolean(row.pinned),
    published: Boolean(row.published),
    authorName: row.author_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function normalizeEventFields(input: NewsInput): NewsInput {
  if (input.type === 'event') return input
  return { ...input, eventStart: null, eventEnd: null, location: null }
}

export class NewsService {
  constructor(private readonly db: AppDatabase) {}

  list(includeDrafts: boolean): NewsPost[] {
    const rows = includeDrafts
      ? this.db.all<NewsRow>('SELECT * FROM news_posts ORDER BY pinned DESC, created_at DESC, id DESC')
      : this.db.all<NewsRow>('SELECT * FROM news_posts WHERE published = 1 ORDER BY pinned DESC, created_at DESC, id DESC')
    return rows.map(mapNewsRow)
  }

  getRow(id: number): NewsRow {
    const row = this.db.get<NewsRow>('SELECT * FROM news_posts WHERE id = ?', [id])
    if (!row) throw new AppError('NOT_FOUND', 'Beitrag wurde nicht gefunden.')
    return row
  }

  get(id: number): NewsPost {
    return mapNewsRow(this.getRow(id))
  }

  create(authorId: number, authorName: string, rawInput: NewsInput): NewsPost {
    const input = normalizeEventFields(rawInput)
    const now = new Date().toISOString()
    let id: number
    this.db.write(() => {
      const result = this.db.run(
        `INSERT INTO news_posts
          (type, title, summary, body, image_url, event_start, event_end, location, pinned, published, author_id, author_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.type,
          input.title.trim(),
          input.summary.trim(),
          input.body.trim(),
          input.imageUrl,
          input.eventStart,
          input.eventEnd,
          input.location,
          input.pinned ? 1 : 0,
          input.published ? 1 : 0,
          authorId,
          authorName,
          now,
          now
        ]
      )
      id = result.lastInsertRowid
    })
    return this.get(id!)
  }

  update(id: number, rawInput: NewsInput): NewsPost {
    this.getRow(id)
    const input = normalizeEventFields(rawInput)
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `UPDATE news_posts SET
           type = ?, title = ?, summary = ?, body = ?, image_url = ?, event_start = ?, event_end = ?, location = ?,
           pinned = ?, published = ?, updated_at = ?
         WHERE id = ?`,
        [
          input.type,
          input.title.trim(),
          input.summary.trim(),
          input.body.trim(),
          input.imageUrl,
          input.eventStart,
          input.eventEnd,
          input.location,
          input.pinned ? 1 : 0,
          input.published ? 1 : 0,
          now,
          id
        ]
      )
    })
    return this.get(id)
  }

  delete(id: number): void {
    this.getRow(id)
    this.db.write(() => {
      this.db.run('DELETE FROM news_posts WHERE id = ?', [id])
    })
  }
}
