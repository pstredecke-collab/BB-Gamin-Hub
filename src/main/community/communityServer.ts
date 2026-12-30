import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { COMMUNITY_SERVER_METHODS, type ApiMethod, type BridgeEnvelope } from '@shared/api'
import type { DirectMessage, DmReadEvent, UpdateStatus, VoiceSignal } from '@shared/types'
import { AppCore } from '../core'
import type { AppDatabase } from '../db/database'
import { toAppError } from '../errors'
import type { Platform } from '../platform'
import { PushService } from '../services/pushService'

export interface CommunityServerOptions {
  db: AppDatabase
  appVersion: string
  host?: string
  port?: number
  maxBodyBytes?: number
}

export interface RunningCommunityServer {
  core: AppCore
  server: Server
  host: string
  port: number
  url: string
  close: () => Promise<void>
}

const DEFAULT_MAX_BODY_BYTES = 64 * 1024 * 1024
const CLIENT_TOKEN_PATTERN = /^[a-f0-9]{16,128}$/i

class PayloadTooLargeError extends Error {}

function createServicePlatform(appVersion: string): Platform {
  const unavailableUpdate: UpdateStatus = {
    state: 'unavailable',
    message: 'Updates sind nur in der Desktop-App verfügbar.'
  }
  return {
    kind: 'web',
    isPackaged: false,
    version: appVersion,
    copyToClipboard() {},
    async openExternal() {
      throw new Error('Nicht verfügbar.')
    },
    async spawnDetached() {
      throw new Error('Nicht verfügbar.')
    },
    fileExists() {
      return false
    },
    setAutoStart() {},
    isAutoStartSupported() {
      return false
    },
    async saveJsonFile() {
      return { canceled: true }
    },
    async openJsonFile() {
      return { canceled: true }
    },
    getUpdateStatus() {
      return unavailableUpdate
    },
    async checkForUpdates() {
      return unavailableUpdate
    },
    async downloadUpdate() {
      return unavailableUpdate
    },
    async installUpdate() {
      return { ok: false }
    }
  }
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise<string>((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        rejectBody(new PayloadTooLargeError('Anfrage zu groß.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (error) => rejectBody(error))
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(payload)
}

/**
 * Central community service: hosts the same AppCore as the launcher on a shared
 * SQLite database and exposes it to launchers over HTTP + Server-Sent Events.
 * The client token (`x-bb-client`) identifies the launcher installation; AppCore
 * binds authenticated sessions to it. Every request is validated by AppCore/Zod.
 */
export async function startCommunityServer(options: CommunityServerOptions): Promise<RunningCommunityServer> {
  const host = options.host ?? '127.0.0.1'
  const port = options.port ?? 0
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES

  interface SseClient {
    clientId: string
    heartbeat: NodeJS.Timeout
  }
  const sseClients = new Map<ServerResponse, SseClient>()

  const removeSseClient = (res: ServerResponse): void => {
    const entry = sseClients.get(res)
    if (!entry) return
    clearInterval(entry.heartbeat)
    sseClients.delete(res)
  }

  const pushService = new PushService(options.db)
  const core = new AppCore({
    db: options.db,
    platform: createServicePlatform(options.appVersion),
    appVersion: options.appVersion,
    push: pushService,
    emitEvent: (event, payload) => {
      const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
      // Private messages and read receipts must only reach sender and recipient.
      let audience: Set<number> | null = null
      if (event === 'dm:message') {
        const message = payload as DirectMessage
        audience = new Set([message.senderId, message.recipientId])
      } else if (event === 'dm:read') {
        const read = payload as DmReadEvent
        audience = new Set([read.readerId, read.peerId])
      } else if (event === 'voice:signal') {
        const signal = payload as VoiceSignal
        audience = new Set([signal.toUserId])
      }
      for (const [res, info] of sseClients) {
        // Only authenticated launchers receive community events.
        const session = core.getSessionForClient(info.clientId)
        if (!session) continue
        if (audience && !audience.has(session.user.id)) continue
        try {
          res.write(frame)
        } catch {
          removeSseClient(res)
        }
      }
    }
  })

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', `http://${host}:${port}`)

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'beerenbande-community',
          version: options.appVersion,
          hasUsers: core.auth.hasUsers(),
          sseClients: sseClients.size,
          uptime: Math.round(process.uptime()),
          time: new Date().toISOString()
        })
        return
      }

      if (req.method === 'GET' && url.pathname === '/events') {
        const clientId = url.searchParams.get('client') ?? ''
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        })
        res.write(': verbunden\n\n')
        const heartbeat = setInterval(() => {
          try {
            res.write(': ping\n\n')
          } catch {
            // Cleanup happens in the close handler.
          }
        }, 20000)
        heartbeat.unref?.()
        sseClients.set(res, { clientId, heartbeat })
        req.on('close', () => removeSseClient(res))
        return
      }

      if (req.method === 'POST' && url.pathname === '/invoke') {
        let envelope: BridgeEnvelope
        try {
          const raw = await readBody(req, maxBodyBytes)
          let parsed: { method?: unknown; params?: unknown }
          try {
            parsed = JSON.parse(raw) as { method?: unknown; params?: unknown }
          } catch {
            sendJson(res, 400, { ok: false, error: { code: 'VALIDATION', message: 'Ungültige Anfrage.' } } satisfies BridgeEnvelope)
            return
          }
          const method = parsed?.method
          const clientId = String(req.headers['x-bb-client'] ?? '')
          if (typeof method !== 'string' || !COMMUNITY_SERVER_METHODS.includes(method)) {
            envelope = { ok: false, error: { code: 'VALIDATION', message: 'Unbekannte Aktion.' } }
          } else if (!CLIENT_TOKEN_PATTERN.test(clientId)) {
            envelope = { ok: false, error: { code: 'UNAUTHENTICATED', message: 'Ungültiger Launcher-Client.' } }
          } else {
            const result = await core.handle(method as ApiMethod, parsed?.params, { clientId })
            envelope = { ok: true, result }
          }
        } catch (error) {
          if (error instanceof PayloadTooLargeError) {
            sendJson(res, 413, { ok: false, error: { code: 'VALIDATION', message: 'Die Anfrage ist zu groß.' } } satisfies BridgeEnvelope)
            return
          }
          const appError = toAppError(error)
          if (appError.code === 'INTERNAL') console.error('[community] Unerwarteter Fehler:', error)
          envelope = { ok: false, error: { code: appError.code, message: appError.message } }
        }
        sendJson(res, 200, envelope)
        return
      }

      sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Nicht gefunden.' } })
    })().catch((error) => {
      console.error('[community] Request-Fehler:', error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: { code: 'INTERNAL', message: 'Interner Fehler.' } })
      else res.end()
    })
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, host, () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })
  const address = server.address()
  const actualPort = address && typeof address === 'object' ? address.port : port

  let closed = false
  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    for (const [res, info] of sseClients) {
      clearInterval(info.heartbeat)
      try {
        res.end()
      } catch {
        // ignore
      }
    }
    sseClients.clear()
    core.dispose()
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose())
      server.closeAllConnections?.()
    })
  }

  return {
    core,
    server,
    host,
    port: actualPort,
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actualPort}`,
    close
  }
}
