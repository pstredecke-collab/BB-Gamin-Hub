import { GAME_META, GAME_ORDER } from '@shared/games'
import type { GameId, GameRecord, GameUpdateInput } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'

interface GameRow {
  id: GameId
  enabled: number
  description: string
  default_port: number
  default_query_port: number
  launch_path: string | null
  updated_at: string
}

function toRecord(row: GameRow): GameRecord {
  const meta = GAME_META[row.id]
  return {
    id: row.id,
    name: meta.name,
    shortName: meta.shortName,
    tagline: meta.tagline,
    description: row.description,
    defaultPort: Number(row.default_port),
    defaultQueryPort: Number(row.default_query_port),
    queryProtocol: meta.queryProtocol,
    connectMechanism: meta.connectMechanism,
    statusNote: meta.statusNote,
    connectNote: meta.connectNote,
    launchPathHint: meta.launchPathHint,
    launchPath: row.launch_path,
    enabled: Boolean(row.enabled),
    accent: meta.accent,
    updatedAt: row.updated_at
  }
}

function isAbsoluteLaunchPath(value: string): boolean {
  if (value.includes('\0')) return false
  if (value.split(/[\\/]+/).includes('..')) return false
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value) || value.startsWith('/')
}

export class GameService {
  constructor(private readonly db: AppDatabase) {}

  private row(id: GameId): GameRow | undefined {
    return this.db.get<GameRow>('SELECT * FROM games WHERE id = ?', [id])
  }

  list(): GameRecord[] {
    const rows = this.db.all<GameRow>('SELECT * FROM games')
    const byId = new Map(rows.map((row) => [row.id, row]))
    const result: GameRecord[] = []
    for (const id of GAME_ORDER) {
      const row = byId.get(id)
      if (row) result.push(toRecord(row))
    }
    return result
  }

  get(id: GameId): GameRecord {
    const row = this.row(id)
    if (!row) throw new AppError('NOT_FOUND', 'Spiel wurde nicht gefunden.')
    return toRecord(row)
  }

  /** Checks whether a game exists and is enabled for new servers. */
  assertEnabled(id: GameId): void {
    const row = this.row(id)
    if (!row) throw new AppError('NOT_FOUND', 'Spiel wurde nicht gefunden.')
    if (!row.enabled) throw new AppError('VALIDATION', `${GAME_META[id].name} ist derzeit deaktiviert.`)
  }

  isEnabled(id: GameId): boolean {
    const row = this.row(id)
    return Boolean(row && row.enabled)
  }

  update(id: GameId, input: GameUpdateInput): GameRecord {
    const current = this.row(id)
    if (!current) throw new AppError('NOT_FOUND', 'Spiel wurde nicht gefunden.')
    if (input.launchPath !== undefined && input.launchPath !== null) {
      const path = input.launchPath.trim()
      if (path && !isAbsoluteLaunchPath(path)) {
        throw new AppError('VALIDATION', 'Der Startprogramm-Pfad muss ein absoluter Pfad sein (z. B. C:\\…\\javaw.exe).')
      }
    }
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `UPDATE games SET enabled = ?, description = ?, default_port = ?, default_query_port = ?, launch_path = ?, updated_at = ? WHERE id = ?`,
        [
          input.enabled === undefined ? current.enabled : input.enabled ? 1 : 0,
          input.description === undefined ? current.description : input.description,
          input.defaultPort === undefined ? current.default_port : input.defaultPort,
          input.defaultQueryPort === undefined ? current.default_query_port : input.defaultQueryPort,
          input.launchPath === undefined ? current.launch_path : input.launchPath && input.launchPath.trim() ? input.launchPath.trim() : null,
          now,
          id
        ]
      )
    })
    return this.get(id)
  }
}
