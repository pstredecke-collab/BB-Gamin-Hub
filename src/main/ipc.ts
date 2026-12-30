import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  API_METHODS,
  IPC_INVOKE_CHANNEL,
  type ApiMethod,
  type ApiResult,
  type BridgeError,
  type BridgeEnvelope
} from '@shared/api'
import { toAppError } from './errors'

/** Minimal core surface needed by the IPC layer (AppCore or LauncherCore). */
export interface CoreHandle {
  handle<K extends ApiMethod>(method: K, rawParams: unknown, ctx: { clientId: string }): Promise<ApiResult<K>>
  detachClient(clientId: string): void
}

export type PushEvent = (event: string, payload: unknown) => void

function isTrustedFrame(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  if (!frame) return false
  // Only the top-level frame of our own renderer may call the API.
  if (frame !== event.sender.mainFrame) return false
  const url = frame.url
  if (app.isPackaged) {
    return url.startsWith('file://')
  }
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    try {
      return new URL(url).origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }
  return url.startsWith('file://')
}

/**
 * Registers the single IPC entry point. Every call is checked for origin, method allowlist,
 * authentication/authorization in the core and validated with zod schemas.
 * Errors are returned as a typed envelope so no stack traces or internals reach the renderer.
 */
export function registerIpc(core: CoreHandle): void {
  ipcMain.removeHandler(IPC_INVOKE_CHANNEL)
  ipcMain.handle(IPC_INVOKE_CHANNEL, async (event, method: unknown, params: unknown): Promise<BridgeEnvelope> => {
    try {
      if (!isTrustedFrame(event)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'Anfrage von einer nicht vertrauenswürdigen Quelle abgelehnt.' } }
      }
      if (typeof method !== 'string' || !(API_METHODS as readonly string[]).includes(method)) {
        return { ok: false, error: { code: 'VALIDATION', message: 'Unbekannte Aktion.' } }
      }
      const clientId = String(event.sender.id)
      const result = await core.handle(method as ApiMethod, params, { clientId })
      return { ok: true, result }
    } catch (error) {
      const appError = toAppError(error)
      if (appError.code === 'INTERNAL') {
        console.error('[ipc] Unerwarteter Fehler:', method, error)
      }
      const payload: BridgeError = { code: appError.code, message: appError.message }
      return { ok: false, error: payload }
    }
  })
}

export function attachClientCleanup(webContents: WebContents, core: Pick<CoreHandle, 'detachClient'>): void {
  webContents.once('destroyed', () => {
    core.detachClient(String(webContents.id))
  })
}
