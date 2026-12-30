import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import initSqlJs, { type BindParams, type Database, type SqlJsStatic } from 'sql.js'
import { AppError } from '../errors'

type SqlValue = string | number | null | Uint8Array

export interface RunResult {
  changes: number
  lastInsertRowid: number
}

/**
 * Small SQLite wrapper around sql.js (SQLite compiled to WebAssembly).
 * The database is persisted atomically after every committed write transaction.
 * Using WASM SQLite keeps the Electron app free of native ABI rebuilds.
 */
export class AppDatabase {
  private readonly db: Database
  private readonly filePath: string | null

  private constructor(db: Database, filePath: string | null) {
    this.db = db
    this.filePath = filePath
  }

  static async open(options: { filePath?: string | null; wasmPath?: string } = {}): Promise<AppDatabase> {
    const wasmPath = options.wasmPath ?? resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm')
    if (!existsSync(wasmPath)) {
      throw new AppError('INTERNAL', `SQLite-WebAssembly-Datei nicht gefunden: ${wasmPath}`)
    }
    const wasmBuffer = readFileSync(wasmPath)
    const wasmBinary = wasmBuffer.buffer.slice(wasmBuffer.byteOffset, wasmBuffer.byteOffset + wasmBuffer.byteLength) as ArrayBuffer
    const SQL: SqlJsStatic = await initSqlJs({ wasmBinary })

    let db: Database
    const filePath = options.filePath ?? null
    if (filePath && existsSync(filePath)) {
      const bytes = readFileSync(filePath)
      db = bytes.length > 0 ? new SQL.Database(bytes) : new SQL.Database()
    } else {
      db = new SQL.Database()
    }
    const instance = new AppDatabase(db, filePath)
    instance.db.run('PRAGMA foreign_keys = ON;')
    return instance
  }

  exec(sql: string): void {
    this.db.exec(sql)
  }

  all<T>(sql: string, params: BindParams = []): T[] {
    const stmt = this.db.prepare(sql)
    try {
      stmt.bind(params)
      const rows: T[] = []
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as unknown as T)
      }
      return rows
    } finally {
      stmt.free()
    }
  }

  get<T>(sql: string, params: BindParams = []): T | undefined {
    return this.all<T>(sql, params)[0]
  }

  run(sql: string, params: BindParams = []): RunResult {
    const stmt = this.db.prepare(sql)
    try {
      stmt.run(params)
    } finally {
      stmt.free()
    }
    const changes = this.db.getRowsModified()
    const row = this.get<{ id: number }>('SELECT last_insert_rowid() AS id')
    return { changes, lastInsertRowid: row ? Number(row.id) : 0 }
  }

  /** Runs a write transaction and persists the database atomically afterwards. */
  write<T>(fn: () => T): T {
    this.db.run('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.run('COMMIT')
      this.persist()
      return result
    } catch (error) {
      try {
        this.db.run('ROLLBACK')
      } catch {
        // The transaction may already be closed by SQLite.
      }
      throw error
    }
  }

  persist(): void {
    if (!this.filePath) return
    mkdirSync(dirname(this.filePath), { recursive: true })
    const bytes = Buffer.from(this.db.export())
    const tmpPath = `${this.filePath}.tmp`
    writeFileSync(tmpPath, bytes)
    renameSync(tmpPath, this.filePath)
  }

  close(): void {
    try {
      this.persist()
    } finally {
      this.db.close()
    }
  }
}

export type DbParams = SqlValue[]
