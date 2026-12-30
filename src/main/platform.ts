import type { UpdateStatus } from '@shared/types'

/**
 * Abstraction over Electron-specific side effects. This keeps the core testable
 * and lets the browser preview run the same backend code without Electron.
 */
export interface Platform {
  readonly kind: NodeJS.Platform | 'web' | 'test'
  readonly isPackaged: boolean
  readonly version: string
  copyToClipboard(text: string): void
  openExternal(uri: string): Promise<void>
  spawnDetached(executable: string, args: string[]): Promise<void>
  fileExists(path: string): boolean
  setAutoStart(enabled: boolean, startMinimized: boolean): void
  isAutoStartSupported(): boolean
  saveJsonFile(defaultFileName: string, json: string): Promise<{ canceled: boolean; filePath?: string }>
  openJsonFile(): Promise<{ canceled: boolean; json?: string; filePath?: string }>
  getUpdateStatus(): UpdateStatus
  checkForUpdates(): Promise<UpdateStatus>
  downloadUpdate(): Promise<UpdateStatus>
  installUpdate(): Promise<{ ok: boolean }>
}
