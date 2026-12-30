import {
  API_METHODS,
  APP_EVENTS,
  type ApiMethod,
  type ApiParams,
  type ApiResult,
  type AppEventMap,
  type AppEventName,
  type BridgeEnvelope,
  type DesktopBridge
} from '@shared/api'

/**
 * Development-only bridge used by `npm run dev:web` (browser preview).
 * It talks to the local dev API server which runs the same AppCore as Electron.
 * This module is never installed in a packaged build (guarded by import.meta.env.DEV
 * and by the presence of the Electron preload bridge).
 */
export function installDevBridge(): void {
  if (!import.meta.env.DEV || window.beerenbande) return

  type AnyListener = (payload: unknown) => void
  const listeners = new Map<string, Set<AnyListener>>()
  let source: EventSource | null = null
  const allowedMethods = new Set<string>(API_METHODS)
  const allowedEvents = new Set<string>(APP_EVENTS)

  const ensureEvents = (): void => {
    if (source) return
    source = new EventSource('/__bb_dev__/events')
    for (const eventName of APP_EVENTS) {
      source.addEventListener(eventName, (event) => {
        let payload: unknown
        try {
          payload = JSON.parse((event as MessageEvent).data as string)
        } catch {
          return
        }
        for (const listener of [...(listeners.get(eventName) ?? [])]) {
          try {
            listener(payload)
          } catch {
            // ignore listener failures
          }
        }
      })
    }
  }

  const bridge: DesktopBridge = {
    isDesktop: true,
    async invoke<K extends ApiMethod>(method: K, params?: ApiParams<K>): Promise<ApiResult<K>> {
      if (!allowedMethods.has(method)) throw new Error('Unbekannte Aktion.')
      let response: Response
      try {
        response = await fetch('/__bb_dev__/invoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ method, params: params ?? null })
        })
      } catch {
        throw new Error('Das lokale Vorschau-Backend ist nicht erreichbar. Bitte „npm run dev:web:api“ starten.')
      }
      let envelope: BridgeEnvelope
      try {
        envelope = (await response.json()) as BridgeEnvelope
      } catch {
        throw new Error('Ungültige Antwort vom Vorschau-Backend.')
      }
      if (!envelope.ok) {
        const error = new Error(envelope.error?.message ?? 'Unbekannter Fehler.')
        ;(error as Error & { code?: string }).code = envelope.error?.code ?? 'INTERNAL'
        throw error
      }
      return envelope.result as ApiResult<K>
    },
    on<K extends AppEventName>(event: K, listener: (payload: AppEventMap[K]) => void): () => void {
      if (!allowedEvents.has(event)) throw new Error('Unbekanntes Ereignis.')
      ensureEvents()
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

  window.beerenbande = bridge
}
