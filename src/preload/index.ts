import { contextBridge, ipcRenderer } from 'electron'
import {
  API_METHODS,
  APP_EVENTS,
  IPC_EVENT_CHANNEL,
  IPC_INVOKE_CHANNEL,
  type ApiMethod,
  type ApiParams,
  type ApiResult,
  type AppEventMap,
  type AppEventName,
  type BridgeEnvelope,
  type DesktopBridge
} from '@shared/api'

class BridgeCallError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'BridgeCallError'
    this.code = code
  }
}

const allowedMethods = new Set<string>(API_METHODS)
const allowedEvents = new Set<string>(APP_EVENTS)
type AnyListener = (payload: unknown) => void
const listeners = new Map<string, Set<AnyListener>>()
let ipcListenerAttached = false

function ensureIpcListener(): void {
  if (ipcListenerAttached) return
  ipcListenerAttached = true
  ipcRenderer.on(IPC_EVENT_CHANNEL, (_event, eventName: unknown, payload: unknown) => {
    if (typeof eventName !== 'string' || !allowedEvents.has(eventName)) return
    const set = listeners.get(eventName)
    if (!set) return
    for (const listener of [...set]) {
      try {
        listener(payload)
      } catch {
        // Isolate listener errors from the IPC event loop.
      }
    }
  })
}

const bridge: DesktopBridge = {
  isDesktop: true,
  async invoke<K extends ApiMethod>(method: K, params?: ApiParams<K>): Promise<ApiResult<K>> {
    if (typeof method !== 'string' || !allowedMethods.has(method)) {
      throw new BridgeCallError('VALIDATION', 'Unbekannte Aktion.')
    }
    let envelope: BridgeEnvelope
    try {
      envelope = (await ipcRenderer.invoke(IPC_INVOKE_CHANNEL, method, params)) as BridgeEnvelope
    } catch {
      throw new BridgeCallError('INTERNAL', 'Der Launcher-Dienst ist nicht erreichbar.')
    }
    if (!envelope || typeof envelope !== 'object') {
      throw new BridgeCallError('INTERNAL', 'Ungültige Antwort vom Launcher-Dienst.')
    }
    if (!envelope.ok) {
      throw new BridgeCallError(envelope.error?.code ?? 'INTERNAL', envelope.error?.message ?? 'Unbekannter Fehler.')
    }
    return envelope.result as ApiResult<K>
  },
  on<K extends AppEventName>(event: K, listener: (payload: AppEventMap[K]) => void): () => void {
    if (typeof event !== 'string' || !allowedEvents.has(event)) {
      throw new BridgeCallError('VALIDATION', 'Unbekanntes Ereignis.')
    }
    ensureIpcListener()
    let set = listeners.get(event)
    if (!set) {
      set = new Set<AnyListener>()
      listeners.set(event, set)
    }
    const wrapped: AnyListener = (payload) => listener(payload as AppEventMap[K])
    set.add(wrapped)
    return () => {
      set?.delete(wrapped)
    }
  }
}

// Only this frozen, minimal API is exposed to the renderer. No Node, no ipcRenderer, no arbitrary channels.
contextBridge.exposeInMainWorld('beerenbande', Object.freeze(bridge))
