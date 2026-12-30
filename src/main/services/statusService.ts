import { emptyStatus, type GameId, type ServerStatus } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'
import { getGameAdapter } from '../games/registry'
import { safeProbeMessage } from '../games/types'

interface StatusServerRow {
  id: number
  game_id: GameId
  host: string
  query_port: number
  enabled: number
  review_status?: string | null
  game_enabled: number
}

const QUERY_TIMEOUT_MS = 4500
const MAX_CONCURRENCY = 4

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let index = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++]
      await worker(current)
    }
  })
  await Promise.all(runners)
}

/**
 * Queries live server status with the game-specific adapter and caches it.
 * Nothing is simulated: a failed or unsupported query becomes "offline" or "unavailable".
 */
export class StatusService {
  private readonly cache = new Map<number, ServerStatus>()
  private readonly inFlight = new Map<number, Promise<ServerStatus>>()
  private readonly versions = new Map<number, number>()
  private refreshAllPromise: Promise<ServerStatus[]> | null = null
  private timer: NodeJS.Timeout | null = null
  private onUpdate: ((status: ServerStatus) => void) | null = null

  constructor(private readonly db: AppDatabase) {}

  setListener(listener: ((status: ServerStatus) => void) | null): void {
    this.onUpdate = listener
  }

  private emit(status: ServerStatus): void {
    try {
      this.onUpdate?.(status)
    } catch {
      // A broken UI listener must never break status polling.
    }
  }

  getCached(serverId: number): ServerStatus {
    return this.cache.get(serverId) ?? emptyStatus(serverId)
  }

  /** Invalidates cached data after a server was edited or deleted. */
  invalidate(serverId: number): void {
    this.versions.set(serverId, (this.versions.get(serverId) ?? 0) + 1)
    this.cache.delete(serverId)
    this.inFlight.delete(serverId)
  }

  remove(serverId: number): void {
    this.invalidate(serverId)
  }

  private statusRow(serverId: number): StatusServerRow | undefined {
    return this.db.get<StatusServerRow>(
      `SELECT s.id, s.game_id, s.host, s.query_port, s.enabled, s.review_status, g.enabled AS game_enabled
       FROM servers s JOIN games g ON g.id = s.game_id WHERE s.id = ?`,
      [serverId]
    )
  }

  private async queryForRow(row: StatusServerRow): Promise<ServerStatus> {
    const base = emptyStatus(Number(row.id))
    if (row.review_status === 'pending') {
      return { ...base, error: 'Server wird noch von einem Administrator geprüft.' }
    }
    if (!row.enabled) {
      return { ...base, error: 'Server ist deaktiviert.' }
    }
    if (!row.game_enabled) {
      return { ...base, error: 'Das zugehörige Spiel ist deaktiviert.' }
    }
    const checkedAt = new Date().toISOString()
    try {
      const adapter = getGameAdapter(row.game_id)
      const result = await adapter.queryStatus(row.host, Number(row.query_port), {
        timeoutMs: QUERY_TIMEOUT_MS,
        includePlayers: true
      })
      return {
        serverId: Number(row.id),
        state: 'online',
        players: result.players,
        maxPlayers: result.maxPlayers,
        pingMs: result.pingMs,
        lastCheckedAt: new Date().toISOString(),
        error: null,
        playerNames: result.playerNames
      }
    } catch (error) {
      const probe = safeProbeMessage(error)
      return {
        ...base,
        state: probe.state,
        players: null,
        maxPlayers: null,
        pingMs: null,
        lastCheckedAt: checkedAt,
        error: probe.message,
        playerNames: null
      }
    }
  }

  private queryOne(serverId: number): Promise<ServerStatus> {
    const existing = this.inFlight.get(serverId)
    if (existing) return existing

    const version = this.versions.get(serverId) ?? 0
    const promise = (async (): Promise<ServerStatus> => {
      const row = this.statusRow(serverId)
      if (!row) {
        this.inFlight.delete(serverId)
        throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
      }
      const status = await this.queryForRow(row)
      // Discard results for a server that was edited/deleted while its query was running.
      if ((this.versions.get(serverId) ?? 0) !== version) {
        this.inFlight.delete(serverId)
        return this.queryOne(serverId)
      }
      this.cache.set(serverId, status)
      this.inFlight.delete(serverId)
      return status
    })().catch((error) => {
      this.inFlight.delete(serverId)
      throw error
    })
    this.inFlight.set(serverId, promise)
    return promise
  }

  async refresh(serverId: number): Promise<ServerStatus> {
    const row = this.statusRow(serverId)
    if (!row) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
    const status = await this.queryOne(serverId)
    this.emit(status)
    return status
  }

  /** Refreshes every enabled server (limited concurrency). Deduplicates concurrent runs. */
  refreshAll(): Promise<ServerStatus[]> {
    if (this.refreshAllPromise) return this.refreshAllPromise
    this.refreshAllPromise = (async () => {
      const rows = this.db.all<{ id: number }>(
        `SELECT s.id FROM servers s JOIN games g ON g.id = s.game_id WHERE s.enabled = 1 AND g.enabled = 1 AND s.review_status = 'approved' ORDER BY s.id ASC`
      )
      const results: ServerStatus[] = []
      await runPool(rows, MAX_CONCURRENCY, async (row) => {
        try {
          const status = await this.refresh(Number(row.id))
          results.push(status)
        } catch (error) {
          if (!(error instanceof AppError && error.code === 'NOT_FOUND')) throw error
        }
      })
      return results
    })().finally(() => {
      this.refreshAllPromise = null
    })
    return this.refreshAllPromise
  }

  /** Starts periodic background polling (seconds). Also triggers an immediate refresh. */
  startAutoRefresh(intervalSec: number): void {
    this.stopAutoRefresh()
    const seconds = Math.min(600, Math.max(15, Math.round(intervalSec)))
    this.timer = setInterval(() => {
      void this.refreshAll().catch(() => undefined)
    }, seconds * 1000)
    this.timer.unref?.()
    void this.refreshAll().catch(() => undefined)
  }

  stopAutoRefresh(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  dispose(): void {
    this.stopAutoRefresh()
    this.onUpdate = null
  }
}
