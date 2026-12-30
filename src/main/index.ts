import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, Menu, Tray, app, dialog, nativeImage, session } from 'electron'
import { IPC_EVENT_CHANNEL, type AppEventMap, type AppEventName } from '@shared/api'
import { DEFAULT_COMMUNITY_URL } from '@shared/community'
import type { SessionInfo } from '@shared/types'
import { LauncherCore } from './launcherCore'
import { initializeDatabase } from './db/schema'
import type { AppDatabase } from './db/database'
import { attachClientCleanup, registerIpc } from './ipc'
import { createElectronPlatform } from './platformElectron'
import { UpdateService } from './services/updateService'

const APP_ID = 'de.beerenbande.gaminghub'
const APP_TITLE = 'BEERENBANDE GAMING HUB'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let trayHintShown = false
let coreRef: LauncherCore | null = null
let dbRef: AppDatabase | null = null

/** Per-webContents UI preference needed by the native close handler. */
const sessionPrefs = new Map<number, { minimizeToTray: boolean }>()

function resourcePath(name: string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : join(__dirname, '../../resources', name)
}

function emitEvent<K extends AppEventName>(event: K, payload: AppEventMap[K]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    try {
      win.webContents.send(IPC_EVENT_CHANNEL, event, payload)
    } catch {
      // Ignore windows that are currently tearing down.
    }
  }
}

function handleSessionChange(clientId: string, info: SessionInfo | null): void {
  const id = Number(clientId)
  if (!Number.isFinite(id)) return
  if (!info) {
    sessionPrefs.delete(id)
    return
  }
  sessionPrefs.set(id, { minimizeToTray: info.preferences.minimizeToTray })
}

function showTrayHint(): void {
  if (trayHintShown || !tray) return
  trayHintShown = true
  if (process.platform === 'win32') {
    try {
      tray.displayBalloon({
        title: APP_TITLE,
        content: 'Der Launcher läuft im Hintergrund weiter. Klicke auf das Symbol in der Taskleiste, um ihn zu öffnen.'
      })
    } catch {
      // Balloons are optional.
    }
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (coreRef) createWindow(false)
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): Tray | null {
  try {
    const iconFile = process.platform === 'win32' ? 'icon.ico' : 'tray.png'
    const iconPath = resourcePath(iconFile)
    if (!existsSync(iconPath)) return null
    const image = nativeImage.createFromPath(iconPath)
    if (image.isEmpty()) return null
    const instance = new Tray(process.platform === 'win32' ? image.resize({ width: 16, height: 16 }) : image)
    instance.setToolTip(APP_TITLE)
    instance.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'BEERENBANDE öffnen', click: () => showMainWindow() },
        { type: 'separator' },
        {
          label: 'Beenden',
          click: () => {
            isQuitting = true
            app.quit()
          }
        }
      ])
    )
    instance.on('click', () => showMainWindow())
    instance.on('double-click', () => showMainWindow())
    return instance
  } catch (error) {
    console.error('[tray] Konnte nicht erstellt werden:', error)
    return null
  }
}

function createWindow(startMinimized: boolean): void {
  const core = coreRef
  if (!core) return

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#09070c',
    title: APP_TITLE,
    icon: resourcePath(process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay:
      process.platform === 'win32' || process.platform === 'linux'
        ? { color: '#0b0810', symbolColor: '#e5e7eb', height: 40 }
        : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      webviewTag: false,
      devTools: !app.isPackaged
    }
  })
  mainWindow = win

  win.setMenuBarVisibility(false)
  attachClientCleanup(win.webContents, core)

  win.on('ready-to-show', () => {
    if (!startMinimized) win.show()
  })

  win.on('close', (event) => {
    if (isQuitting) return
    const prefs = sessionPrefs.get(win.webContents.id)
    if (prefs?.minimizeToTray) {
      event.preventDefault()
      win.hide()
      showTrayHint()
    }
  })

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  // Harden navigation: no popups, no in-app navigation to foreign origins, no webviews.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    let allowed = false
    if (!app.isPackaged && devUrl) {
      try {
        allowed = new URL(url).origin === new URL(devUrl).origin
      } catch {
        allowed = false
      }
    }
    if (!allowed) event.preventDefault()
  })
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID)

  app.on('second-instance', () => {
    showMainWindow()
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    showMainWindow()
  })

  app.on('before-quit', () => {
    isQuitting = true
    if (coreRef) {
      coreRef.dispose()
      coreRef = null
    }
    if (dbRef) {
      try {
        dbRef.close()
      } catch (error) {
        console.error('[db] Fehler beim Schließen:', error)
      }
      dbRef = null
    }
    if (tray) {
      tray.destroy()
      tray = null
    }
  })

  app
    .whenReady()
    .then(async () => {
      // Deny every web permission request; the launcher needs none of them.
      session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
      session.defaultSession.setPermissionCheckHandler(() => false)

      const wasmCandidates = [
        join(app.getAppPath(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
        join(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm')
      ]
      const wasmPath = wasmCandidates.find((candidate) => existsSync(candidate)) ?? wasmCandidates[0]
      const dbPath = join(app.getPath('userData'), 'beerenbande.db')
      const db = await initializeDatabase({ filePath: dbPath, wasmPath })
      dbRef = db

      const updateService = new UpdateService()
      updateService.setListener((status) => emitEvent('update:status', status))
      const platform = createElectronPlatform(updateService)

      const core = new LauncherCore({
        db,
        platform,
        appVersion: app.getVersion(),
        emitEvent,
        onSessionChange: handleSessionChange,
        defaultCommunityUrl: process.env['BB_COMMUNITY_URL']?.trim() || DEFAULT_COMMUNITY_URL
      })
      coreRef = core
      registerIpc(core)

      tray = createTray()
      const startMinimized = process.argv.includes('--minimized') && tray !== null
      createWindow(startMinimized)

      // Check for updates automatically after launch and then once per hour.
      updateService.startAutoCheck()
    })
    .catch((error) => {
      console.error('[startup]', error)
      try {
        dialog.showErrorBox(
          'BEERENBANDE GAMING HUB – Startfehler',
          `Der Launcher konnte nicht gestartet werden.\n\n${error instanceof Error ? error.message : 'Unbekannter Fehler.'}`
        )
      } catch {
        // Dialog may be unavailable during early startup failure.
      }
      app.quit()
    })
}
