import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { BridgeEnvelope } from '@shared/api'
import { AppError, type AppErrorCode } from '../errors'

export interface CommunityClientOptions {
  baseUrl: string
  onEvent: (event: string, payload: unknown) => void
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

const APP_ERROR_CODES: readonly AppErrorCode[] = [
  'VALIDATION',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'UNAVAILABLE',
  'INTERNAL'
]

function mapErrorCode(code: unknown): AppErrorCode {
  return typeof code === 'string' && (APP_ERROR_CODES as readonly string[]).includes(code) ? (code as AppErrorCode) : 'INTERNAL'
}

/**
 * HTTP + SSE client for the central community service. Sends invocations with the
 * launcher client token and forwards server events (chat, server changes, presence...).
 * The event stream reconnects automatically and never throws into the UI.
 */
export class CommunityClient {
  private baseUrl: string
  private readonly onEvent: (event: string, payload: unknown) => void
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private eventsToken: string | null = null
  private eventsRequest: ClientRequest | null = null
  private eventsResponse: IncomingMessage | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private disposed = false

  constructor(options: CommunityClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.onEvent = options.onEvent
    this.fetchImpl = options.fetchImpl ?? fetch
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  setBaseUrl(baseUrl: string): void {
    const next = baseUrl.replace(/\/+$/, '')
    if (next === this.baseUrl) return
    this.baseUrl = next
    this.teardownEvents()
    if (this.eventsToken && this.baseUrl) this.openEvents()
  }

  private teardownEvents(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    try {
      this.eventsRequest?.destroy()
    } catch {
      // ignore
    }
    try {
      this.eventsResponse?.destroy()
    } catch {
      // ignore
    }
    this.eventsRequest = null
    this.eventsResponse = null
  }

  /** Opens (or keeps) the event stream authenticated as the given remote client token. */
  startEvents(token: string): void {
    if (this.disposed) return
    if (this.eventsToken === token && (this.eventsRequest || this.eventsResponse || this.reconnectTimer)) return
    this.eventsToken = token
    this.teardownEvents()
    if (this.baseUrl) this.openEvents()
  }

  stopEvents(): void {
    this.eventsToken = null
    this.teardownEvents()
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.eventsToken || !this.baseUrl) return
    if (this.reconnectTimer) return
    this.eventsRequest = null
    this.eventsResponse = null
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.openEvents()
    }, 2000)
    this.reconnectTimer.unref?.()
  }

  private handleFrame(frame: string): void {
    let eventName = ''
    const dataLines: string[] = []
    for (const line of frame.split('\n')) {
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    if (!eventName || dataLines.length === 0) return
    let payload: unknown
    try {
      payload = JSON.parse(dataLines.join('\n'))
    } catch {
      return
    }
    try {
      this.onEvent(eventName, payload)
    } catch {
      // Event listeners must never break the stream.
    }
  }

  private openEvents(): void {
    if (this.disposed || !this.eventsToken || !this.baseUrl) return
    let target: URL
    try {
      target = new URL(`${this.baseUrl}/events?client=${encodeURIComponent(this.eventsToken)}`)
    } catch {
      return
    }
    const requestFn = target.protocol === 'https:' ? httpsRequest : httpRequest
    let req: ClientRequest
    try {
      req = requestFn(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || undefined,
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          headers: { Accept: 'text/event-stream', 'Cache-Control': 'no-cache' }
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume()
            this.scheduleReconnect()
            return
          }
          this.eventsResponse = res
          res.setEncoding('utf8')
          let buffer = ''
          res.on('data', (chunk: string) => {
            buffer += chunk.replace(/\r\n/g, '\n')
            let index = buffer.indexOf('\n\n')
            while (index >= 0) {
              const frame = buffer.slice(0, index)
              buffer = buffer.slice(index + 2)
              this.handleFrame(frame)
              index = buffer.indexOf('\n\n')
            }
          })
          res.on('end', () => this.scheduleReconnect())
          res.on('error', () => this.scheduleReconnect())
        }
      )
    } catch {
      this.scheduleReconnect()
      return
    }
    req.on('error', () => this.scheduleReconnect())
    req.end()
    this.eventsRequest = req
  }

  async call(method: string, params: unknown, clientId: string, options: { timeoutMs?: number } = {}): Promise<unknown> {
    if (!this.baseUrl) {
      throw new AppError('UNAVAILABLE', 'Es ist noch kein Community-Dienst eingerichtet.')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs)
    timer.unref?.()
    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/invoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-bb-client': clientId
        },
        body: JSON.stringify({ method, params }),
        signal: controller.signal
      })
    } catch {
      if (controller.signal.aborted) {
        throw new AppError('UNAVAILABLE', 'Der Community-Dienst antwortet nicht. Bitte versuche es später erneut.')
      }
      throw new AppError('UNAVAILABLE', 'Der Community-Dienst ist nicht erreichbar. Prüfe die Adresse und deine Internetverbindung.')
    } finally {
      clearTimeout(timer)
    }
    if (response.status === 413) {
      throw new AppError('VALIDATION', 'Die Anfrage ist zu groß.')
    }
    let envelope: BridgeEnvelope
    try {
      envelope = (await response.json()) as BridgeEnvelope
    } catch {
      throw new AppError('UNAVAILABLE', 'Der Community-Dienst ist nicht erreichbar oder hat ungültig geantwortet.')
    }
    if (!envelope || typeof envelope !== 'object' || !('ok' in envelope)) {
      throw new AppError('UNAVAILABLE', 'Der Community-Dienst hat ungültig geantwortet.')
    }
    if (!envelope.ok) {
      const message =
        envelope.error && typeof envelope.error.message === 'string' && envelope.error.message.trim()
          ? envelope.error.message
          : 'Der Community-Dienst hat einen Fehler gemeldet.'
      throw new AppError(mapErrorCode(envelope.error?.code), message)
    }
    return envelope.result
  }

  dispose(): void {
    this.disposed = true
    this.eventsToken = null
    this.teardownEvents()
  }
}
