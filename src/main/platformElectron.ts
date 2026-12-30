import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, shell } from 'electron'
import type { UpdateStatus } from '@shared/types'
import { AppError } from './errors'
import type { Platform } from './platform'
import { isSafeExternalUri } from './utils/network'
import { MAX_IMPORT_BYTES } from './services/dataTransferService'
import type { UpdateService } from './services/updateService'

function activeWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((win) => !win.isDestroyed()) ?? null
}

function isAbsoluteExecutable(executable: string): boolean {
  if (!executable || executable.includes('\0') || !isAbsolute(executable)) return false
  if (executable.split(/[\\/]+/).includes('..')) return false
  return true
}

/** Electron implementation of the Platform port: clipboard, allowlisted URIs, shell-free spawn, dialogs. */
export function createElectronPlatform(updateService: UpdateService): Platform {
  return {
    kind: process.platform,
    isPackaged: app.isPackaged,
    version: app.getVersion(),

    copyToClipboard(text: string): void {
      if (typeof text !== 'string' || text.length > 2048) throw new AppError('VALIDATION', 'Ungültiger Text für die Zwischenablage.')
      clipboard.writeText(text)
    },

    async openExternal(uri: string): Promise<void> {
      if (!isSafeExternalUri(uri)) throw new AppError('VALIDATION', 'Dieser Aufruf ist nicht erlaubt.')
      try {
        await shell.openExternal(uri)
      } catch {
        throw new AppError('UNAVAILABLE', 'Der Aufruf konnte nicht an Windows übergeben werden. Ist das Spiel bzw. Steam installiert?')
      }
    },

    async spawnDetached(executable: string, args: string[]): Promise<void> {
      if (!isAbsoluteExecutable(executable)) throw new AppError('VALIDATION', 'Ungültiger Startprogramm-Pfad.')
      if (!Array.isArray(args) || args.length > 32 || args.some((arg) => typeof arg !== 'string' || arg.includes('\0') || arg.length > 1024)) {
        throw new AppError('VALIDATION', 'Ungültige Startargumente.')
      }
      if (!existsSync(executable)) {
        throw new AppError('UNAVAILABLE', `Startprogramm nicht gefunden: ${executable}`)
      }
      if (process.platform === 'win32' && !/\.exe$/i.test(executable)) {
        throw new AppError('VALIDATION', 'Als Startprogramm ist nur eine .exe-Datei erlaubt.')
      }
      try {
        if (!statSync(executable).isFile()) throw new Error('not a file')
      } catch {
        throw new AppError('UNAVAILABLE', 'Das angegebene Startprogramm ist keine gültige Datei.')
      }
      await new Promise<void>((resolve, reject) => {
        try {
          const child = spawn(executable, args, {
            shell: false,
            detached: true,
            stdio: 'ignore',
            windowsHide: false
          })
          child.once('error', () => {
            reject(new AppError('UNAVAILABLE', 'Das Startprogramm konnte nicht gestartet werden. Bitte Pfad und Rechte prüfen.'))
          })
          child.once('spawn', () => {
            child.unref()
            resolve()
          })
        } catch {
          reject(new AppError('UNAVAILABLE', 'Das Startprogramm konnte nicht gestartet werden.'))
        }
      })
    },

    fileExists(path: string): boolean {
      try {
        return isAbsoluteExecutable(path) && existsSync(path) && statSync(path).isFile()
      } catch {
        return false
      }
    },

    isAutoStartSupported(): boolean {
      return process.platform === 'win32' && app.isPackaged
    },

    setAutoStart(enabled: boolean, startMinimized: boolean): void {
      if (!this.isAutoStartSupported()) return
      try {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          path: process.execPath,
          args: startMinimized ? ['--autostart', '--minimized'] : ['--autostart']
        })
      } catch (error) {
        console.error('[autostart]', error)
      }
    },

    async saveJsonFile(defaultFileName: string, json: string): Promise<{ canceled: boolean; filePath?: string }> {
      const safeName = defaultFileName.replace(/[^a-zA-Z0-9._-]/g, '_')
      const win = activeWindow()
      const options: Electron.SaveDialogOptions = {
        title: 'BEERENBANDE-Daten exportieren',
        defaultPath: join(app.getPath('documents'), safeName),
        filters: [{ name: 'JSON-Datei', extensions: ['json'] }]
      }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return { canceled: true }
      try {
        writeFileSync(result.filePath, json, 'utf8')
      } catch {
        throw new AppError('UNAVAILABLE', 'Die Exportdatei konnte nicht geschrieben werden. Bitte Schreibrechte und Speicherort prüfen.')
      }
      return { canceled: false, filePath: result.filePath }
    },

    async openJsonFile(): Promise<{ canceled: boolean; json?: string; filePath?: string }> {
      const win = activeWindow()
      const options: Electron.OpenDialogOptions = {
        title: 'BEERENBANDE-Daten importieren',
        properties: ['openFile'],
        filters: [{ name: 'JSON-Datei', extensions: ['json'] }]
      }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      const filePath = result.filePaths[0]
      if (result.canceled || !filePath) return { canceled: true }
      try {
        const stats = statSync(filePath)
        if (!stats.isFile()) throw new Error('not a file')
        if (stats.size > MAX_IMPORT_BYTES) {
          throw new AppError('VALIDATION', 'Die Importdatei ist zu groß (maximal 40 MB).')
        }
        return { canceled: false, filePath, json: readFileSync(filePath, 'utf8') }
      } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError('UNAVAILABLE', 'Die Importdatei konnte nicht gelesen werden.')
      }
    },

    getUpdateStatus(): UpdateStatus {
      return updateService.getStatus()
    },
    checkForUpdates(): Promise<UpdateStatus> {
      return updateService.checkForUpdates()
    },
    downloadUpdate(): Promise<UpdateStatus> {
      return updateService.downloadUpdate()
    },
    installUpdate(): Promise<{ ok: boolean }> {
      return Promise.resolve(updateService.installUpdate())
    }
  }
}
