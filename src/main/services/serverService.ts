import type {
  GameId,
  RecentConnection,
  ServerAccessRequest,
  ServerCondition,
  ServerInput,
  ServerRecord,
  ServerReviewStatus
} from '@shared/types'
import { normalizeRole } from '@shared/types'
import {
  SERVER_ACCESS_REASON_MAX,
  normalizeAccessRequestStatus,
  normalizeServerAccessMode,
  type ServerAccessMode
} from '@shared/serverAccess'
import { normalizeServerTags, type ServerTagId } from '@shared/serverTags'
import { normalizeServerCondition } from '@shared/serverConditions'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'
import { normalizeHost } from '../utils/network'
import type { GameService } from './gameService'

interface ServerRow {
  id: number
  game_id: GameId
  name: string
  host: string
  port: number
  query_port: number
  description: string
  game_mode: string
  enabled: number
  review_status?: string | null
  condition?: string | null
  condition_note?: string | null
  owner_id?: number | null
  owner_name?: string | null
  owner_username?: string | null
  tags?: string | null
  created_at: string
  updated_at: string
  favorite?: number
  recommend_count?: number
  has_recommended?: number
  access_mode?: string | null
  access_note?: string | null
  viewer_access_status?: string | null
  viewer_access_reason?: string | null
  viewer_access_decided_at?: string | null
  viewer_access_decided_by?: string | null
  pending_access_count?: number | null
}

interface AccessRequestRow {
  id: number
  server_id: number
  user_id: number
  reason: string
  status: string
  created_at: string
  updated_at: string
  decided_at: string | null
  decided_by_name: string | null
  username: string
  display_name: string
  avatar: string | null
  role: string
  is_owner: number
}

interface RecentRow {
  id: number
  server_id: number | null
  server_name: string
  game_id: GameId
  host: string
  port: number
  connected_at: string
  success: number
  message: string
}

function parseTags(raw: string | null | undefined): ServerTagId[] {
  if (!raw) return []
  try {
    return normalizeServerTags(JSON.parse(raw))
  } catch {
    return []
  }
}

function toRecord(row: ServerRow): ServerRecord {
  return {
    id: Number(row.id),
    gameId: row.game_id,
    name: row.name,
    host: row.host,
    port: Number(row.port),
    queryPort: Number(row.query_port),
    description: row.description,
    gameMode: row.game_mode,
    enabled: Boolean(row.enabled),
    favorite: Boolean(row.favorite),
    ownerId: row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id),
    ownerName: row.owner_name ?? null,
    ownerUsername: row.owner_username ?? null,
    tags: parseTags(row.tags),
    recommendCount: Number(row.recommend_count ?? 0),
    hasRecommended: Boolean(row.has_recommended),
    reviewStatus: row.review_status === 'pending' ? 'pending' : 'approved',
    condition: normalizeServerCondition(row.condition),
    conditionNote: row.condition_note ?? '',
    accessMode: normalizeServerAccessMode(row.access_mode),
    accessNote: row.access_note ?? '',
    viewerAccess:
      row.viewer_access_status === 'pending' || row.viewer_access_status === 'accepted' || row.viewer_access_status === 'rejected'
        ? {
            status: row.viewer_access_status,
            reason: row.viewer_access_reason ?? '',
            decidedAt: row.viewer_access_decided_at ?? null,
            decidedByName: row.viewer_access_decided_by ?? null
          }
        : null,
    pendingAccessCount: Number(row.pending_access_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function toAccessRequest(row: AccessRequestRow): ServerAccessRequest {
  return {
    id: Number(row.id),
    serverId: Number(row.server_id),
    userId: Number(row.user_id),
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar ?? null,
    requesterRole: normalizeRole(row.role),
    requesterIsOwner: Boolean(row.is_owner),
    reason: row.reason,
    status: normalizeAccessRequestStatus(row.status),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    decidedAt: row.decided_at ?? null,
    decidedByName: row.decided_by_name ?? null
  }
}

function toRecent(row: RecentRow): RecentConnection {
  return {
    id: Number(row.id),
    serverId: row.server_id === null ? null : Number(row.server_id),
    serverName: row.server_name,
    gameId: row.game_id,
    host: row.host,
    port: Number(row.port),
    connectedAt: row.connected_at,
    success: Boolean(row.success),
    message: row.message
  }
}

export class ServerService {
  constructor(
    private readonly db: AppDatabase,
    private readonly games: GameService
  ) {}

  private rowById(id: number): ServerRow | undefined {
    return this.db.get<ServerRow>(
      `SELECT s.*, u.display_name AS owner_name, u.username AS owner_username,
              (SELECT COUNT(*) FROM server_recommendations r WHERE r.server_id = s.id) AS recommend_count,
              (SELECT COUNT(*) FROM server_access_requests ar WHERE ar.server_id = s.id AND ar.status = 'pending') AS pending_access_count
       FROM servers s LEFT JOIN users u ON u.id = s.owner_id
       WHERE s.id = ?`,
      [id]
    )
  }

  getRow(id: number): ServerRecord {
    const row = this.rowById(id)
    if (!row) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    return toRecord(row)
  }

  getForUser(userId: number, id: number): ServerRecord {
    const row = this.db.get<ServerRow>(
      `SELECT s.*, u.display_name AS owner_name, u.username AS owner_username,
              EXISTS(SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.server_id = s.id) AS favorite,
              (SELECT COUNT(*) FROM server_recommendations r WHERE r.server_id = s.id) AS recommend_count,
              EXISTS(SELECT 1 FROM server_recommendations r WHERE r.server_id = s.id AND r.user_id = ?) AS has_recommended,
              ar.status AS viewer_access_status, ar.reason AS viewer_access_reason,
              ar.decided_at AS viewer_access_decided_at, ar.decided_by_name AS viewer_access_decided_by,
              (SELECT COUNT(*) FROM server_access_requests par WHERE par.server_id = s.id AND par.status = 'pending') AS pending_access_count
       FROM servers s LEFT JOIN users u ON u.id = s.owner_id
       LEFT JOIN server_access_requests ar ON ar.server_id = s.id AND ar.user_id = ?
       WHERE s.id = ?`,
      [userId, userId, userId, id]
    )
    if (!row) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    return toRecord(row)
  }

  /**
   * Approved servers for everyone; pending servers only for their owner and for administrators.
   */
  listForUser(userId: number, isAdmin = false): ServerRecord[] {
    const rows = this.db.all<ServerRow>(
      `SELECT s.*, u.display_name AS owner_name, u.username AS owner_username,
              EXISTS(SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.server_id = s.id) AS favorite,
              (SELECT COUNT(*) FROM server_recommendations r WHERE r.server_id = s.id) AS recommend_count,
              EXISTS(SELECT 1 FROM server_recommendations r WHERE r.server_id = s.id AND r.user_id = ?) AS has_recommended,
              ar.status AS viewer_access_status, ar.reason AS viewer_access_reason,
              ar.decided_at AS viewer_access_decided_at, ar.decided_by_name AS viewer_access_decided_by,
              (SELECT COUNT(*) FROM server_access_requests par WHERE par.server_id = s.id AND par.status = 'pending') AS pending_access_count
       FROM servers s LEFT JOIN users u ON u.id = s.owner_id
       LEFT JOIN server_access_requests ar ON ar.server_id = s.id AND ar.user_id = ?
       WHERE s.review_status = 'approved' OR s.owner_id = ? OR ? = 1
       ORDER BY CASE WHEN s.review_status = 'pending' THEN 0 ELSE 1 END, s.enabled DESC, s.name COLLATE NOCASE ASC, s.id ASC`,
      [userId, userId, userId, userId, isAdmin ? 1 : 0]
    )
    return rows.map(toRecord)
  }

  listAllRows(): ServerRow[] {
    return this.db.all<ServerRow>('SELECT * FROM servers ORDER BY id ASC')
  }

  private assertUniqueAddress(gameId: GameId, host: string, port: number, excludeId?: number): void {
    const existing = excludeId
      ? this.db.get<{ id: number }>('SELECT id FROM servers WHERE game_id = ? AND host = ? AND port = ? AND id != ?', [
          gameId,
          host,
          port,
          excludeId
        ])
      : this.db.get<{ id: number }>('SELECT id FROM servers WHERE game_id = ? AND host = ? AND port = ?', [gameId, host, port])
    if (existing) {
      throw new AppError('CONFLICT', 'Für dieses Spiel existiert bereits ein Server mit dieser Adresse und diesem Port.')
    }
  }

  create(
    actorId: number,
    input: ServerInput,
    ownerId: number | null = null,
    reviewStatus: ServerReviewStatus = 'approved'
  ): ServerRecord {
    const host = normalizeHost(input.host)
    this.games.assertEnabled(input.gameId)
    const tags = normalizeServerTags(input.tags ?? [])
    const now = new Date().toISOString()
    let id: number
    this.db.write(() => {
      this.assertUniqueAddress(input.gameId, host, input.port)
      const result = this.db.run(
        `INSERT INTO servers (game_id, name, host, port, query_port, description, game_mode, enabled, created_by, owner_id, tags, review_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.gameId,
          input.name.trim(),
          host,
          input.port,
          input.queryPort,
          input.description.trim(),
          input.gameMode.trim(),
          input.enabled ? 1 : 0,
          actorId,
          ownerId,
          JSON.stringify(tags),
          reviewStatus,
          now,
          now
        ]
      )
      id = result.lastInsertRowid
    })
    return this.getForUser(actorId, id!)
  }

  update(actorId: number, id: number, input: ServerInput, options: { reviewStatus?: ServerReviewStatus } = {}): ServerRecord {
    const existing = this.rowById(id)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    const host = normalizeHost(input.host)
    const game = this.games.get(input.gameId)
    if (!game.enabled && input.gameId !== existing.game_id) {
      throw new AppError('VALIDATION', `${game.name} ist derzeit deaktiviert.`)
    }
    const tags = input.tags === undefined ? parseTags(existing.tags) : normalizeServerTags(input.tags)
    const reviewStatus =
      options.reviewStatus ?? (existing.review_status === 'pending' ? 'pending' : 'approved')
    const now = new Date().toISOString()
    this.db.write(() => {
      this.assertUniqueAddress(input.gameId, host, input.port, id)
      this.db.run(
        `UPDATE servers SET game_id = ?, name = ?, host = ?, port = ?, query_port = ?, description = ?, game_mode = ?, enabled = ?, tags = ?, review_status = ?, updated_at = ? WHERE id = ?`,
        [
          input.gameId,
          input.name.trim(),
          host,
          input.port,
          input.queryPort,
          input.description.trim(),
          input.gameMode.trim(),
          input.enabled ? 1 : 0,
          JSON.stringify(tags),
          reviewStatus,
          now,
          id
        ]
      )
    })
    return this.getForUser(actorId, id)
  }

  setReviewStatus(id: number, status: ServerReviewStatus): void {
    const existing = this.rowById(id)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    this.db.write(() => {
      this.db.run('UPDATE servers SET review_status = ?, updated_at = ? WHERE id = ?', [
        status,
        new Date().toISOString(),
        id
      ])
    })
  }

  /** Changes the owner/admin controlled server status; the review state stays untouched. */
  setCondition(id: number, condition: ServerCondition, note: string): void {
    const existing = this.rowById(id)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    this.db.write(() => {
      this.db.run('UPDATE servers SET condition = ?, condition_note = ?, updated_at = ? WHERE id = ?', [
        normalizeServerCondition(condition),
        note.trim(),
        new Date().toISOString(),
        id
      ])
    })
  }

  /** Changes the owner/admin controlled access mode; existing requests stay untouched. */
  setAccess(id: number, mode: ServerAccessMode, note: string): void {
    const existing = this.rowById(id)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    this.db.write(() => {
      this.db.run('UPDATE servers SET access_mode = ?, access_note = ?, updated_at = ? WHERE id = ?', [
        normalizeServerAccessMode(mode),
        note.trim(),
        new Date().toISOString(),
        id
      ])
    })
  }

  private accessRequestById(id: number): AccessRequestRow | undefined {
    return this.db.get<AccessRequestRow>(
      `SELECT ar.*, u.username, u.display_name, u.avatar, u.role, u.is_owner
       FROM server_access_requests ar JOIN users u ON u.id = ar.user_id
       WHERE ar.id = ?`,
      [id]
    )
  }

  getAccessRequestRow(id: number): { id: number; serverId: number; userId: number; status: ServerAccessRequest['status'] } {
    const row = this.db.get<{ id: number; server_id: number; user_id: number; status: string }>(
      'SELECT id, server_id, user_id, status FROM server_access_requests WHERE id = ?',
      [id]
    )
    if (!row) throw new AppError('NOT_FOUND', 'Anfrage wurde nicht gefunden.')
    return {
      id: Number(row.id),
      serverId: Number(row.server_id),
      userId: Number(row.user_id),
      status: normalizeAccessRequestStatus(row.status)
    }
  }

  listAccessRequests(serverId: number): ServerAccessRequest[] {
    const rows = this.db.all<AccessRequestRow>(
      `SELECT ar.*, u.username, u.display_name, u.avatar, u.role, u.is_owner
       FROM server_access_requests ar JOIN users u ON u.id = ar.user_id
       WHERE ar.server_id = ?
       ORDER BY CASE ar.status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END,
                ar.updated_at DESC, ar.id DESC`,
      [serverId]
    )
    return rows.map(toAccessRequest)
  }

  /** Creates a new request or renews a rejected one. Pending and accepted requests stay untouched. */
  requestAccess(userId: number, serverId: number, reason: string): ServerAccessRequest {
    const server = this.rowById(serverId)
    if (!server) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    const existing = this.db.get<{ id: number; status: string }>(
      'SELECT id, status FROM server_access_requests WHERE server_id = ? AND user_id = ?',
      [serverId, userId]
    )
    const now = new Date().toISOString()
    const trimmedReason = reason.trim().slice(0, SERVER_ACCESS_REASON_MAX)
    let id: number
    this.db.write(() => {
      if (existing) {
        const status = normalizeAccessRequestStatus(existing.status)
        if (status === 'accepted') throw new AppError('CONFLICT', 'Du hast bereits Zugriff auf diesen Server.')
        if (status === 'pending') throw new AppError('CONFLICT', 'Deine Anfrage wartet bereits auf eine Antwort.')
        this.db.run(
          `UPDATE server_access_requests
           SET reason = ?, status = 'pending', created_at = ?, updated_at = ?, decided_at = NULL, decided_by = NULL, decided_by_name = NULL
           WHERE id = ?`,
          [trimmedReason, now, now, existing.id]
        )
        id = Number(existing.id)
      } else {
        const result = this.db.run(
          `INSERT INTO server_access_requests (server_id, user_id, reason, status, created_at, updated_at)
           VALUES (?, ?, ?, 'pending', ?, ?)`,
          [serverId, userId, trimmedReason, now, now]
        )
        id = Number(result.lastInsertRowid)
      }
    })
    return toAccessRequest(this.accessRequestById(id!)!)
  }

  cancelAccessRequest(userId: number, serverId: number): void {
    const existing = this.db.get<{ id: number; status: string }>(
      'SELECT id, status FROM server_access_requests WHERE server_id = ? AND user_id = ?',
      [serverId, userId]
    )
    if (!existing) throw new AppError('NOT_FOUND', 'Es gibt keine Anfrage zum Zurückziehen.')
    if (normalizeAccessRequestStatus(existing.status) !== 'pending') {
      throw new AppError('CONFLICT', 'Nur offene Anfragen können zurückgezogen werden.')
    }
    this.db.write(() => {
      this.db.run('DELETE FROM server_access_requests WHERE id = ?', [existing.id])
    })
  }

  decideAccess(requestId: number, actor: { id: number; displayName: string }, decision: 'accepted' | 'rejected'): ServerAccessRequest {
    const existing = this.accessRequestById(requestId)
    if (!existing) throw new AppError('NOT_FOUND', 'Anfrage wurde nicht gefunden.')
    if (normalizeAccessRequestStatus(existing.status) !== 'pending') {
      throw new AppError('CONFLICT', 'Diese Anfrage wurde bereits bearbeitet.')
    }
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `UPDATE server_access_requests
         SET status = ?, updated_at = ?, decided_at = ?, decided_by = ?, decided_by_name = ?
         WHERE id = ?`,
        [decision, now, now, actor.id, actor.displayName, requestId]
      )
    })
    return toAccessRequest(this.accessRequestById(requestId)!)
  }

  /** Revokes a previously accepted access. The member sees "Abgelehnt" and may ask again. */
  revokeAccess(requestId: number, actor: { id: number; displayName: string }): ServerAccessRequest {
    const existing = this.accessRequestById(requestId)
    if (!existing) throw new AppError('NOT_FOUND', 'Anfrage wurde nicht gefunden.')
    if (normalizeAccessRequestStatus(existing.status) !== 'accepted') {
      throw new AppError('CONFLICT', 'Dieser Zugriff ist nicht aktiv.')
    }
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `UPDATE server_access_requests
         SET status = 'rejected', updated_at = ?, decided_at = ?, decided_by = ?, decided_by_name = ?
         WHERE id = ?`,
        [now, now, actor.id, actor.displayName, requestId]
      )
    })
    return toAccessRequest(this.accessRequestById(requestId)!)
  }

  delete(id: number): void {
    const existing = this.rowById(id)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    this.db.write(() => {
      this.db.run('DELETE FROM servers WHERE id = ?', [id])
    })
  }

  /**
   * One recommendation per member and server. Owners cannot recommend their own
   * server; official servers (no owner) can be recommended by everyone.
   */
  setRecommendation(userId: number, serverId: number, recommended: boolean): void {
    const existing = this.rowById(serverId)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    if (!existing.enabled) throw new AppError('VALIDATION', 'Deaktivierte Server können nicht empfohlen werden.')
    const ownerId = existing.owner_id === null || existing.owner_id === undefined ? null : Number(existing.owner_id)
    if (ownerId !== null && ownerId === userId) {
      throw new AppError('FORBIDDEN', 'Du kannst deinen eigenen Server nicht empfehlen.')
    }
    if (existing.review_status === 'pending') {
      throw new AppError('VALIDATION', 'Dieser Server wird noch von einem Administrator geprüft.')
    }
    this.db.write(() => {
      if (recommended) {
        this.db.run('INSERT OR IGNORE INTO server_recommendations (server_id, user_id, created_at) VALUES (?, ?, ?)', [
          serverId,
          userId,
          new Date().toISOString()
        ])
      } else {
        this.db.run('DELETE FROM server_recommendations WHERE server_id = ? AND user_id = ?', [serverId, userId])
      }
    })
  }

  setFavorite(userId: number, serverId: number, favorite: boolean): void {
    const existing = this.rowById(serverId)
    if (!existing) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    if (!existing.enabled) throw new AppError('VALIDATION', 'Deaktivierte Server können nicht favorisiert werden.')
    if (existing.review_status === 'pending') {
      throw new AppError('VALIDATION', 'Dieser Server wird noch von einem Administrator geprüft.')
    }
    this.db.write(() => {
      if (favorite) {
        this.db.run('INSERT OR IGNORE INTO favorites (user_id, server_id, created_at) VALUES (?, ?, ?)', [
          userId,
          serverId,
          new Date().toISOString()
        ])
      } else {
        this.db.run('DELETE FROM favorites WHERE user_id = ? AND server_id = ?', [userId, serverId])
      }
    })
  }

  logConnection(
    userId: number,
    entry: {
      serverId: number | null
      serverName: string
      gameId: GameId
      host: string
      port: number
      success: boolean
      message: string
    }
  ): void {
    const now = new Date().toISOString()
    this.db.write(() => {
      // Keep the reference only if the server still exists (deleted servers use NULL).
      let serverId = entry.serverId
      if (serverId !== null && !this.rowById(serverId)) serverId = null
      this.db.run(
        `INSERT INTO recent_connections (user_id, server_id, server_name, game_id, host, port, connected_at, success, message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, serverId, entry.serverName, entry.gameId, entry.host, entry.port, now, entry.success ? 1 : 0, entry.message.slice(0, 500)]
      )
      this.db.run(
        `DELETE FROM recent_connections WHERE user_id = ? AND id NOT IN (
           SELECT id FROM recent_connections WHERE user_id = ? ORDER BY id DESC LIMIT 100
         )`,
        [userId, userId]
      )
    })
  }

  recentConnections(userId: number, limit = 20): RecentConnection[] {
    const rows = this.db.all<RecentRow>(
      'SELECT * FROM recent_connections WHERE user_id = ? ORDER BY connected_at DESC, id DESC LIMIT ?',
      [userId, limit]
    )
    return rows.map(toRecent)
  }

  favoriteAddresses(userId: number): Array<{ gameId: GameId; host: string; port: number; name: string }> {
    return this.db.all<{ game_id: GameId; host: string; port: number; name: string }>(
      `SELECT s.game_id, s.host, s.port, s.name
       FROM favorites f JOIN servers s ON s.id = f.server_id
       WHERE f.user_id = ? ORDER BY f.created_at ASC`,
      [userId]
    ).map((row) => ({ gameId: row.game_id, host: row.host, port: Number(row.port), name: row.name }))
  }
}
