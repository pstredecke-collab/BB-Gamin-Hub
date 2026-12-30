import type { ApiMethod, ApiParams, ApiResult, AppEventMap, AppEventName, DesktopBridge } from '@shared/api'

export class ClientError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'ClientError'
    this.code = code
  }
}

function getBridge(): DesktopBridge {
  const bridge = window.beerenbande
  if (!bridge) {
    throw new ClientError('UNAVAILABLE', 'Der Launcher-Dienst ist nicht erreichbar. Bitte starte die Desktop-App.')
  }
  return bridge
}

export async function api<K extends ApiMethod>(method: K, params?: ApiParams<K>): Promise<ApiResult<K>> {
  try {
    return await getBridge().invoke(method, params)
  } catch (error) {
    if (error instanceof ClientError) throw error
    if (error && typeof error === 'object' && 'code' in error && typeof (error as { code: unknown }).code === 'string') {
      throw new ClientError((error as { code: string }).code, error instanceof Error ? error.message : 'Unbekannter Fehler.')
    }
    throw new ClientError('INTERNAL', getErrorMessage(error))
  }
}

export function onEvent<K extends AppEventName>(event: K, listener: (payload: AppEventMap[K]) => void): () => void {
  const bridge = window.beerenbande
  if (!bridge) return () => undefined
  try {
    return bridge.on(event, listener)
  } catch {
    return () => undefined
  }
}

export function hasDesktopBridge(): boolean {
  return Boolean(window.beerenbande?.isDesktop)
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return 'Ein unerwarteter Fehler ist aufgetreten.'
}
