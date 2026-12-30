import type { DirectConversation, DirectMessage, DirectMessagePage, Role, UserPublic } from '@shared/types'
import { normalizeRole } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'

interface DmRow {
  id: number
  sender_id: number
  recipient_id: number
  body: string
  created_at: string
  read_at: string | null
  author_name: string
  author_username: string
  author_role: string
  author_is_owner: number
  author_avatar: string | null
}

interface ConversationRow {
  id: number
  username: string
  display_name: string
  avatar: string | null
  role: string
  is_owner: number
  last_body: string | null
  last_at: string | null
  last_sender_id: number | null
  unread_count: number
}

const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

const DM_SELECT = `
  SELECT
    m.id AS id,
    m.sender_id AS sender_id,
    m.recipient_id AS recipient_id,
    m.body AS body,
    m.created_at AS created_at,
    m.read_at AS read_at,
    u.display_name AS author_name,
    u.username AS author_username,
    u.role AS author_role,
    u.is_owner AS author_is_owner,
    u.avatar AS author_avatar
  FROM direct_messages m
  JOIN users u ON u.id = m.sender_id
`

function mapRow(row: DmRow): DirectMessage {
  const authorRole: Role = normalizeRole(row.author_role)
  return {
    id: Number(row.id),
    senderId: Number(row.sender_id),
    recipientId: Number(row.recipient_id),
    authorName: row.author_name,
    authorUsername: row.author_username,
    authorRole,
    authorIsOwner: Boolean(row.author_is_owner),
    authorAvatar: row.author_avatar,
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at
  }
}

/**
 * Private one-to-one messages between members. Only sender and recipient can
 * read a conversation; administrators have no special access.
 */
export class DmService {
  constructor(private readonly db: AppDatabase) {}

  private assertPeer(peerId: number): { id: number; displayName: string } {
    const peer = this.db.get<{ id: number; display_name: string; disabled: number }>(
      'SELECT id, display_name, disabled FROM users WHERE id = ?',
      [peerId]
    )
    if (!peer || Number(peer.disabled) === 1) {
      throw new AppError('NOT_FOUND', 'Mitglied wurde nicht gefunden.')
    }
    return { id: Number(peer.id), displayName: peer.display_name }
  }

  conversations(userId: number): DirectConversation[] {
    const rows = this.db.all<ConversationRow>(
      `SELECT
         u.id AS id,
         u.username AS username,
         u.display_name AS display_name,
         u.avatar AS avatar,
         u.role AS role,
         u.is_owner AS is_owner,
         (SELECT m.body FROM direct_messages m
           WHERE (m.sender_id = u.id AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = u.id)
           ORDER BY m.id DESC LIMIT 1) AS last_body,
         (SELECT m.created_at FROM direct_messages m
           WHERE (m.sender_id = u.id AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = u.id)
           ORDER BY m.id DESC LIMIT 1) AS last_at,
         (SELECT m.sender_id FROM direct_messages m
           WHERE (m.sender_id = u.id AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = u.id)
           ORDER BY m.id DESC LIMIT 1) AS last_sender_id,
         (SELECT COUNT(*) FROM direct_messages m
           WHERE m.sender_id = u.id AND m.recipient_id = ? AND m.read_at IS NULL) AS unread_count
       FROM users u
       WHERE u.disabled = 0 AND u.id != ?
       ORDER BY (last_at IS NULL) ASC, last_at DESC, u.display_name COLLATE NOCASE ASC`,
      [userId, userId, userId, userId, userId, userId, userId, userId]
    )
    return rows.map((row) => ({
      userId: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      avatar: row.avatar,
      role: normalizeRole(row.role),
      isOwner: Boolean(row.is_owner),
      lastMessage: row.last_body,
      lastMessageAt: row.last_at,
      lastMessageFromMe: row.last_sender_id !== null && Number(row.last_sender_id) === userId,
      unreadCount: Number(row.unread_count ?? 0)
    }))
  }

  get(id: number): DirectMessage {
    const row = this.db.get<DmRow>(`${DM_SELECT} WHERE m.id = ?`, [id])
    if (!row) throw new AppError('NOT_FOUND', 'Nachricht wurde nicht gefunden.')
    return mapRow(row)
  }

  list(userId: number, peerId: number, options: { beforeId?: number; limit?: number } = {}): DirectMessagePage {
    this.assertPeer(peerId)
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(options.limit ?? DEFAULT_PAGE_SIZE)))
    const pair = '((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))'
    const rows =
      options.beforeId !== undefined
        ? this.db.all<DmRow>(`${DM_SELECT} WHERE ${pair} AND m.id < ? ORDER BY m.id DESC LIMIT ?`, [
            userId,
            peerId,
            peerId,
            userId,
            options.beforeId,
            limit + 1
          ])
        : this.db.all<DmRow>(`${DM_SELECT} WHERE ${pair} ORDER BY m.id DESC LIMIT ?`, [userId, peerId, peerId, userId, limit + 1])
    const hasMore = rows.length > limit
    const messages = rows
      .slice(0, limit)
      .reverse()
      .map(mapRow)
    return { messages, hasMore }
  }

  send(sender: UserPublic, recipientId: number, body: string): DirectMessage {
    if (recipientId === sender.id) {
      throw new AppError('VALIDATION', 'Du kannst dir nicht selbst schreiben.')
    }
    this.assertPeer(recipientId)
    const now = new Date().toISOString()
    let id = 0
    this.db.write(() => {
      const result = this.db.run(
        'INSERT INTO direct_messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)',
        [sender.id, recipientId, body.trim(), now]
      )
      id = result.lastInsertRowid
    })
    return this.get(id)
  }

  markRead(userId: number, peerId: number): { changed: number; readAt: string } {
    this.assertPeer(peerId)
    const now = new Date().toISOString()
    let changed = 0
    this.db.write(() => {
      const result = this.db.run(
        'UPDATE direct_messages SET read_at = ? WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL',
        [now, peerId, userId]
      )
      changed = result.changes
    })
    return { changed, readAt: now }
  }
}
