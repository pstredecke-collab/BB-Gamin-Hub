import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ApiMethod, ApiParams, ApiResult } from '@shared/api'
import type { UpdateStatus } from '@shared/types'
import { AppCore } from '../src/main/core'
import type { AppDatabase } from '../src/main/db/database'
import { initializeDatabase } from '../src/main/db/schema'
import type { Platform } from '../src/main/platform'

export const WASM_PATH = resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm')

export interface RecordedCall {
  type: 'clipboard' | 'openExternal' | 'spawn'
  value: string
  args?: string[]
}

export interface TestPlatform extends Platform {
  calls: RecordedCall[]
  clipboard: string[]
  files: Set<string>
  failOpenExternal: boolean
  savedJson: { name: string; json: string } | null
  importJson: string | null
}

export function createPlatform(): TestPlatform {
  const unavailable: UpdateStatus = { state: 'unavailable', message: 'Updates im Test nicht verfügbar.' }
  const platform: TestPlatform = {
    kind: 'test',
    isPackaged: false,
    version: '1.0.0-test',
    calls: [],
    clipboard: [],
    files: new Set<string>(),
    failOpenExternal: false,
    savedJson: null,
    importJson: null,
    copyToClipboard(text: string): void {
      platform.clipboard.push(text)
      platform.calls.push({ type: 'clipboard', value: text })
    },
    async openExternal(uri: string): Promise<void> {
      platform.calls.push({ type: 'openExternal', value: uri })
      if (platform.failOpenExternal) throw new Error('Kein Handler für Protokoll registriert.')
    },
    async spawnDetached(executable: string, args: string[]): Promise<void> {
      platform.calls.push({ type: 'spawn', value: executable, args })
    },
    fileExists(path: string): boolean {
      return platform.files.has(path)
    },
    setAutoStart(): void {},
    isAutoStartSupported(): boolean {
      return false
    },
    async saveJsonFile(defaultFileName: string, json: string): Promise<{ canceled: boolean; filePath?: string }> {
      platform.savedJson = { name: defaultFileName, json }
      return { canceled: false, filePath: join(tmpdir(), defaultFileName) }
    },
    async openJsonFile(): Promise<{ canceled: boolean; json?: string; filePath?: string }> {
      if (platform.importJson === null) return { canceled: true }
      return { canceled: false, json: platform.importJson, filePath: join(tmpdir(), 'import.json') }
    },
    getUpdateStatus(): UpdateStatus {
      return unavailable
    },
    async checkForUpdates(): Promise<UpdateStatus> {
      return unavailable
    },
    async downloadUpdate(): Promise<UpdateStatus> {
      return unavailable
    },
    async installUpdate(): Promise<{ ok: boolean }> {
      return { ok: false }
    }
  }
  return platform
}

export interface TestCore {
  core: AppCore
  db: AppDatabase
  platform: TestPlatform
  events: Array<{ event: string; payload: unknown }>
}

export async function createTestCore(platform: TestPlatform = createPlatform()): Promise<TestCore> {
  const db = await initializeDatabase({ filePath: null, wasmPath: WASM_PATH })
  const events: Array<{ event: string; payload: unknown }> = []
  const core = new AppCore({
    db,
    platform,
    appVersion: '1.0.0-test',
    emitEvent: (event, payload) => {
      events.push({ event, payload })
    }
  })
  return { core, db, platform, events }
}

export async function call<K extends ApiMethod>(core: AppCore, clientId: string, method: K, params?: ApiParams<K>): Promise<ApiResult<K>> {
  return core.handle(method, params, { clientId })
}

export const ADMIN_PASSWORD = 'Beerenbande2026'
export const MEMBER_PASSWORD = 'Mitglied2026'

export async function setupAdmin(core: AppCore, clientId = 'admin-client'): Promise<{ id: number }> {
  const session = await call(core, clientId, 'auth.setupAdmin', {
    username: 'admin',
    displayName: 'Admin Beere',
    password: ADMIN_PASSWORD
  })
  return session.user
}

export async function registerMember(core: AppCore, clientId = 'member-client', username = 'mitglied'): Promise<{ id: number }> {
  const session = await call(core, clientId, 'auth.register', {
    username,
    displayName: 'Mitglied Beere',
    password: MEMBER_PASSWORD
  })
  return session.user
}

export async function closeCore(test: TestCore): Promise<void> {
  test.core.dispose()
  test.db.close()
}
