import type { GameId, PresenceActivity, PresenceEntry, Role, ServerRecord } from '@shared/types'
import { normalizeRole } from '@shared/types'
import type { AppDatabase } from '../db/database'

interface OnlineClient {
  userId: number
  lastSeen: number
}

interface PresenceRow {
  user_id: number
  username: string
  display_name: string
  avatar: string | null
  role: Role
  is_owner: number
  server_id: number | null
  connected_at: string | null
  looking_for_group: number
  game_id: GameId | null
  server_name: string | null
  host: string | null
  port: number | null
}

const DEFAULT_OFFLINE_MS = 90_000
const SWEEP_INTERVAL_MS = 15_000
const DEFAULT_ACTIVITY_MAX_AGE_MS = 6 * 60 * 60 * 1000

/**
 * Tracks who is online in the launcher ("presence"). Online means that a logged-in
 * launcher client sent a heartbeat within the last 90 seconds. The activity
 * ("spielt gerade") is set only after a successful connect through the launcher
 * and is cleared on logout or manually, or hidden after six hours.
 * Presence lives in memory; only the activity/LFG state is persisted so it
 * survives a restart of the community service.
 */
export class PresenceService {
  private readonly online = new Map<string, OnlineClient>()
  private timer: NodeJS.Timeout | null = null
  private listener: (() => void) | null = null
  private readonly offlineMs: number
  private readonly activityMaxAgeMs: number
  private readonly now: () => number

  constructor(
    private readonly db: AppDatabase,
    options: { offlineMs?: number; activityMaxAgeMs?: number; now?: () => number } = {}
  ) {
    this.offlineMs = options.offlineMs ?? DEFAULT_OFFLINE_MS
    this.activityMaxAgeMs = options.activityMaxAgeMs ?? DEFAULT_ACTIVITY_MAX_AGE_MS
    this.now = options.now ?? (() => Date.now())
  }

  setListener(listener: (() => void) | null): void {
    this.listener = listener
  }

  private notify(): void {
    try {
      this.listener?.()
    } catch {
      // A broken listener must never break presence handling.
    }
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS)
    this.timer.unref?.()
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.listener = null
    this.online.clear()
  }

  private hasFreshClientForUser(userId: number, now: number, exceptClientId?: string): boolean {
    for (const [clientId, entry] of this.online) {
      if (clientId === exceptClientId) continue
      if (entry.userId === userId && now - entry.lastSeen <= this.offlineMs) return true
    }
    return false
  }

  /** Registers a logged-in launcher client as online. Called by session bind and periodically. */
  heartbeat(clientId: string, user: { id: number }): void {
    const now = this.now()
    const previous = this.online.get(clientId)
    if (previous && previous.userId === user.id) {
      const wasStale = now - previous.lastSeen > this.offlineMs
      previous.lastSeen = now
      if (wasStale) this.notify()
      return
    }
    if (previous) {
      // The same client belongs to another account now: remove the old presence.
      this.online.delete(clientId)
      if (!this.hasFreshClientForUser(previous.userId, now)) this.clearUserState(previous.userId)
    }
    this.online.set(clientId, { userId: user.id, lastSeen: now })
    this.notify()
  }

  /** Called on logout or when a launcher window closes. Clears activity when the last client is gone. */
  removeClient(clientId: string): void {
    const previous = this.online.get(clientId)
    if (!previous) return
    this.online.delete(clientId)
    const now = this.now()
    if (!this.hasFreshClientForUser(previous.userId, now)) this.clearUserState(previous.userId)
    this.notify()
  }

  /** Marks clients as offline when their heartbeat is older than the offline threshold. */
  sweep(now = this.now()): void {
    let changed = false
    for (const [clientId, entry] of [...this.online]) {
      if (now - entry.lastSeen > this.offlineMs) {
        this.online.delete(clientId)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  private clearUserState(userId: number): void {
    try {
      this.db.write(() => {
        this.db.run('DELETE FROM presence_state WHERE user_id = ?', [userId])
      })
    } catch {
      // Clearing is best effort.
    }
  }

  setActivity(userId: number, server: ServerRecord | null): void {
    const nowIso = new Date(this.now()).toISOString()
    this.db.write(() => {
      this.db.run(
        `INSERT INTO presence_state (user_id, server_id, connected_at, looking_for_group, updated_at)
         VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           server_id = excluded.server_id,
           connected_at = excluded.connected_at,
           updated_at = excluded.updated_at`,
        [userId, server ? server.id : null, server ? nowIso : null, nowIso]
      )
    })
    this.notify()
  }

  setLookingForGroup(userId: number, enabled: boolean): void {
    const nowIso = new Date(this.now()).toISOString()
    this.db.write(() => {
      this.db.run(
        `INSERT INTO presence_state (user_id, server_id, connected_at, looking_for_group, updated_at)
         VALUES (?, NULL, NULL, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           looking_for_group = excluded.looking_for_group,
           updated_at = excluded.updated_at`,
        [userId, enabled ? 1 : 0, nowIso]
      )
    })
    this.notify()
  }

  /** Online members with their current activity, sorted: playing first, then looking for group, then name. */
  list(now = this.now()): PresenceEntry[] {
    const lastSeenByUser = new Map<number, number>()
    for (const entry of this.online.values()) {
      if (now - entry.lastSeen > this.offlineMs) continue
      const current = lastSeenByUser.get(entry.userId) ?? 0
      if (entry.lastSeen > current) lastSeenByUser.set(entry.userId, entry.lastSeen)
    }
    if (lastSeenByUser.size === 0) return []
    const ids = [...lastSeenByUser.keys()]
    const placeholders = ids.map(() => '?').join(', ')
    const rows = this.db.all<PresenceRow>(
      `SELECT u.id AS user_id, u.username, u.display_name, u.avatar, u.role, u.is_owner,
              ps.server_id AS server_id, ps.connected_at AS connected_at, COALESCE(ps.looking_for_group, 0) AS looking_for_group,
              s.game_id AS game_id, s.name AS server_name, s.host AS host, s.port AS port
       FROM users u
       LEFT JOIN presence_state ps ON ps.user_id = u.id
       LEFT JOIN servers s ON s.id = ps.server_id
       WHERE u.disabled = 0 AND u.id IN (${placeholders})`,
      ids
    )
    const entries = rows.map<PresenceEntry>((row) => {
      let activity: PresenceActivity | null = null
      if (row.server_id !== null && row.connected_at && row.game_id && row.server_name && row.host && row.port !== null) {
        const connectedMs = Date.parse(row.connected_at)
        if (Number.isFinite(connectedMs) && now - connectedMs <= this.activityMaxAgeMs && now - connectedMs >= -60_000) {
          activity = {
            serverId: Number(row.server_id),
            gameId: row.game_id,
            serverName: row.server_name,
            host: row.host,
            port: Number(row.port),
            connectedAt: row.connected_at
          }
        }
      }
      return {
        userId: Number(row.user_id),
        username: row.username,
        displayName: row.display_name,
        avatar: row.avatar,
        role: normalizeRole(row.role),
        isOwner: Boolean(row.is_owner),
        activity,
        lookingForGroup: Boolean(row.looking_for_group),
        lastSeenAt: new Date(lastSeenByUser.get(Number(row.user_id)) ?? now).toISOString()
      }
    })
    return entries.sort((a, b) => {
      const playingDiff = (b.activity ? 1 : 0) - (a.activity ? 1 : 0)
      if (playingDiff !== 0) return playingDiff
      if (a.lookingForGroup !== b.lookingForGroup) return a.lookingForGroup ? -1 : 1
      return a.displayName.localeCompare(b.displayName, 'de') || a.userId - b.userId
    })
  }
}
