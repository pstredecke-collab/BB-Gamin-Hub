import type {
  ChatMessage,
  ChatMessagePage,
  ChatModerationState,
  ChatSanctionState,
  Role,
  UserPublic
} from '@shared/types'
import { normalizeRole } from '@shared/types'
import { CHAT_SANCTION_REASON_MAX, formatSanctionTime, isChatModerator, roleRank } from '@shared/chatModeration'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'

interface ChatRow {
  id: number
  user_id: number | null
  author_name: string
  author_username: string
  author_role: string
  author_is_owner: number
  author_avatar: string | null
  body: string
  created_at: string
}

interface SanctionRow {
  id: number
  username: string
  display_name: string
  avatar: string | null
  role: string
  is_owner: number
  disabled: number
  chat_timeout_until: string | null
  chat_timeout_reason: string | null
  chat_timeout_by: string | null
  chat_banned: number
  chat_ban_reason: string | null
  chat_ban_by: string | null
}

const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

const MESSAGE_SELECT = `
  SELECT
    m.id AS id,
    m.user_id AS user_id,
    COALESCE(u.display_name, m.author_name) AS author_name,
    COALESCE(u.username, '') AS author_username,
    COALESCE(u.role, m.author_role) AS author_role,
    COALESCE(u.is_owner, 0) AS author_is_owner,
    u.avatar AS author_avatar,
    m.body AS body,
    m.created_at AS created_at
  FROM chat_messages m
  LEFT JOIN users u ON u.id = m.user_id
`

const SANCTION_COLUMNS = `
  id, username, display_name, avatar, role, is_owner, disabled,
  chat_timeout_until, chat_timeout_reason, chat_timeout_by,
  chat_banned, chat_ban_reason, chat_ban_by
`

function mapChatRow(row: ChatRow): ChatMessage {
  const authorRole: Role = normalizeRole(row.author_role)
  return {
    id: Number(row.id),
    userId: row.user_id === null ? null : Number(row.user_id),
    authorName: row.author_name,
    authorUsername: row.author_username,
    authorRole,
    authorIsOwner: Boolean(row.author_is_owner),
    authorAvatar: row.author_avatar,
    body: row.body,
    createdAt: row.created_at
  }
}

function mapSanction(row: SanctionRow, nowMs = Date.now()): ChatSanctionState {
  const untilMs = row.chat_timeout_until ? Date.parse(row.chat_timeout_until) : NaN
  const timeoutActive = Number.isFinite(untilMs) && untilMs > nowMs
  const banned = Boolean(row.chat_banned)
  return {
    userId: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar,
    role: normalizeRole(row.role),
    isOwner: Boolean(row.is_owner),
    timeoutUntil: timeoutActive ? row.chat_timeout_until : null,
    timeoutReason: timeoutActive ? (row.chat_timeout_reason ?? '') : '',
    timeoutByName: timeoutActive && row.chat_timeout_by ? row.chat_timeout_by : null,
    banned,
    banReason: banned ? (row.chat_ban_reason ?? '') : '',
    bannedByName: banned && row.chat_ban_by ? row.chat_ban_by : null
  }
}

/**
 * Global community chat. Every registered member can read and write, unless
 * a moderator/admin has timed them out or an admin has banned them from chat.
 * Moderators may delete any message and timeout regular members; admins may
 * additionally ban members from chat. Messages and moderation changes are
 * pushed to connected clients by the core (`chat:message`, `chat:delete`,
 * `chat:moderation`).
 */
export class ChatService {
  constructor(private readonly db: AppDatabase) {}

  list(options: { beforeId?: number; limit?: number } = {}): ChatMessagePage {
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(options.limit ?? DEFAULT_PAGE_SIZE)))
    const rows =
      options.beforeId !== undefined
        ? this.db.all<ChatRow>(`${MESSAGE_SELECT} WHERE m.id < ? ORDER BY m.id DESC LIMIT ?`, [options.beforeId, limit + 1])
        : this.db.all<ChatRow>(`${MESSAGE_SELECT} ORDER BY m.id DESC LIMIT ?`, [limit + 1])
    const hasMore = rows.length > limit
    const messages = rows
      .slice(0, limit)
      .reverse()
      .map(mapChatRow)
    return { messages, hasMore }
  }

  get(id: number): ChatMessage {
    const row = this.db.get<ChatRow>(`${MESSAGE_SELECT} WHERE m.id = ?`, [id])
    if (!row) throw new AppError('NOT_FOUND', 'Nachricht wurde nicht gefunden.')
    return mapChatRow(row)
  }

  private actorRow(actorId: number): SanctionRow {
    const row = this.db.get<SanctionRow>(`SELECT ${SANCTION_COLUMNS} FROM users WHERE id = ?`, [actorId])
    if (!row) throw new AppError('UNAUTHENTICATED', 'Dein Konto wurde nicht gefunden.')
    return row
  }

  private targetRow(userId: number): SanctionRow {
    const row = this.db.get<SanctionRow>(`SELECT ${SANCTION_COLUMNS} FROM users WHERE id = ?`, [userId])
    if (!row || Number(row.disabled) === 1) throw new AppError('NOT_FOUND', 'Mitglied wurde nicht gefunden.')
    return row
  }

  private stateOf(userId: number, nowMs = Date.now()): ChatSanctionState {
    return mapSanction(this.targetRow(userId), nowMs)
  }

  /** Checks the moderation hierarchy: owner > admin > moderator > member. */
  private assertOutranks(actorRow: SanctionRow, targetRow: SanctionRow): void {
    if (Number(targetRow.id) === Number(actorRow.id)) {
      throw new AppError('VALIDATION', 'Du kannst dich nicht selbst moderieren.')
    }
    const actorRole = normalizeRole(actorRow.role)
    const targetRole = normalizeRole(targetRow.role)
    if (Boolean(targetRow.is_owner)) {
      throw new AppError('FORBIDDEN', 'Der Inhaber-Account kann nicht moderiert werden.')
    }
    if (actorRole !== 'admin' && targetRole !== 'member') {
      throw new AppError('FORBIDDEN', 'Moderatoren können nur Mitglieder moderieren.')
    }
    if (roleRank(actorRole, Boolean(actorRow.is_owner)) <= roleRank(targetRole, Boolean(targetRow.is_owner))) {
      throw new AppError('FORBIDDEN', 'Administratoren können nur Mitglieder und Moderatoren moderieren.')
    }
  }

  private normalizeReason(reason: string): string {
    const trimmed = reason.trim()
    if (trimmed.length > CHAT_SANCTION_REASON_MAX) {
      throw new AppError('VALIDATION', `Grund darf höchstens ${CHAT_SANCTION_REASON_MAX} Zeichen lang sein.`)
    }
    return trimmed
  }

  moderationState(actor: UserPublic): ChatModerationState {
    const actorRow = this.actorRow(actor.id)
    const nowMs = Date.now()
    const me = mapSanction(actorRow, nowMs)
    let members: ChatSanctionState[] = []
    if (isChatModerator(normalizeRole(actorRow.role))) {
      const rows = this.db.all<SanctionRow>(
        `SELECT ${SANCTION_COLUMNS} FROM users WHERE disabled = 0 ORDER BY display_name COLLATE NOCASE ASC, id ASC`
      )
      members = rows.map((row) => mapSanction(row, nowMs))
    }
    return { me, members }
  }

  send(author: UserPublic, body: string): ChatMessage {
    const sanction = this.db.get<Pick<SanctionRow, 'chat_timeout_until' | 'chat_timeout_reason' | 'chat_banned' | 'chat_ban_reason'>>(
      'SELECT chat_timeout_until, chat_timeout_reason, chat_banned, chat_ban_reason FROM users WHERE id = ?',
      [author.id]
    )
    if (sanction) {
      if (Number(sanction.chat_banned) === 1) {
        const reason = (sanction.chat_ban_reason ?? '').trim()
        throw new AppError(
          'FORBIDDEN',
          `Du bist aus dem Chat gebannt.${reason ? ` Grund: ${reason}` : ''} Wende dich an einen Administrator, wenn du wieder schreiben möchtest.`
        )
      }
      const until = sanction.chat_timeout_until
      if (until && Date.parse(until) > Date.now()) {
        const reason = (sanction.chat_timeout_reason ?? '').trim()
        throw new AppError(
          'FORBIDDEN',
          `Du bist im Chat bis ${formatSanctionTime(until)} stummgeschaltet.${reason ? ` Grund: ${reason}` : ''}`
        )
      }
    }
    const now = new Date().toISOString()
    let id = 0
    this.db.write(() => {
      const result = this.db.run(
        'INSERT INTO chat_messages (user_id, author_name, author_role, body, created_at) VALUES (?, ?, ?, ?, ?)',
        [author.id, author.displayName, normalizeRole(author.role), body.trim(), now]
      )
      id = result.lastInsertRowid
    })
    return this.get(id)
  }

  delete(id: number, actor: UserPublic): void {
    const row = this.db.get<{ id: number; user_id: number | null }>('SELECT id, user_id FROM chat_messages WHERE id = ?', [id])
    if (!row) throw new AppError('NOT_FOUND', 'Nachricht wurde nicht gefunden.')
    const ownerId = row.user_id === null ? null : Number(row.user_id)
    if (ownerId !== actor.id && !isChatModerator(normalizeRole(actor.role))) {
      throw new AppError('FORBIDDEN', 'Du kannst nur eigene Nachrichten löschen.')
    }
    this.db.write(() => {
      this.db.run('DELETE FROM chat_messages WHERE id = ?', [id])
    })
  }

  setTimeout(actor: UserPublic, targetId: number, durationMinutes: number, reason: string): ChatSanctionState {
    const actorRow = this.actorRow(actor.id)
    if (!isChatModerator(normalizeRole(actorRow.role))) {
      throw new AppError('FORBIDDEN', 'Nur Moderatoren und Administratoren dürfen Timeouts verhängen.')
    }
    const targetRow = this.targetRow(targetId)
    this.assertOutranks(actorRow, targetRow)
    if (Number(targetRow.chat_banned) === 1) {
      throw new AppError('CONFLICT', 'Dieses Mitglied ist bereits aus dem Chat gebannt. Hebe zuerst den Bann auf.')
    }
    const cleanReason = this.normalizeReason(reason)
    const until = new Date(Date.now() + durationMinutes * 60_000).toISOString()
    this.db.write(() => {
      this.db.run('UPDATE users SET chat_timeout_until = ?, chat_timeout_reason = ?, chat_timeout_by = ? WHERE id = ?', [
        until,
        cleanReason,
        actorRow.display_name,
        targetRow.id
      ])
    })
    return this.stateOf(Number(targetRow.id))
  }

  clearTimeout(actor: UserPublic, targetId: number): ChatSanctionState {
    const actorRow = this.actorRow(actor.id)
    if (!isChatModerator(normalizeRole(actorRow.role))) {
      throw new AppError('FORBIDDEN', 'Nur Moderatoren und Administratoren dürfen Timeouts aufheben.')
    }
    const targetRow = this.targetRow(targetId)
    this.assertOutranks(actorRow, targetRow)
    this.db.write(() => {
      this.db.run("UPDATE users SET chat_timeout_until = NULL, chat_timeout_reason = '', chat_timeout_by = '' WHERE id = ?", [
        targetRow.id
      ])
    })
    return this.stateOf(Number(targetRow.id))
  }

  ban(actor: UserPublic, targetId: number, reason: string): ChatSanctionState {
    const actorRow = this.actorRow(actor.id)
    if (normalizeRole(actorRow.role) !== 'admin') {
      throw new AppError('FORBIDDEN', 'Nur Administratoren dürfen Chat-Banns verhängen.')
    }
    const targetRow = this.targetRow(targetId)
    this.assertOutranks(actorRow, targetRow)
    const cleanReason = this.normalizeReason(reason)
    this.db.write(() => {
      this.db.run(
        "UPDATE users SET chat_banned = 1, chat_ban_reason = ?, chat_ban_by = ?, chat_timeout_until = NULL, chat_timeout_reason = '', chat_timeout_by = '' WHERE id = ?",
        [cleanReason, actorRow.display_name, targetRow.id]
      )
    })
    return this.stateOf(Number(targetRow.id))
  }

  unban(actor: UserPublic, targetId: number): ChatSanctionState {
    const actorRow = this.actorRow(actor.id)
    if (normalizeRole(actorRow.role) !== 'admin') {
      throw new AppError('FORBIDDEN', 'Nur Administratoren dürfen Chat-Banns aufheben.')
    }
    const targetRow = this.targetRow(targetId)
    this.assertOutranks(actorRow, targetRow)
    if (Number(targetRow.chat_banned) === 1) {
      this.db.write(() => {
        this.db.run("UPDATE users SET chat_banned = 0, chat_ban_reason = '', chat_ban_by = '' WHERE id = ?", [targetRow.id])
      })
    }
    return this.stateOf(Number(targetRow.id))
  }
}
