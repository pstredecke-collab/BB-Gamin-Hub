/**
 * Development-only API server for the browser preview (`npm run dev:web:api`).
 * It hosts the same LauncherCore as the Electron main process and talks to the
 * central community service (`npm run community:server`, default 127.0.0.1:5190)
 * over HTTP/SSE – exactly like the installed launcher does.
 * This file is not part of the packaged Windows application.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { API_METHODS, type ApiMethod, type BridgeEnvelope } from '@shared/api'
import type { UpdateStatus } from '@shared/types'
import { initializeDatabase } from '../src/main/db/schema'
import { toAppError } from '../src/main/errors'
import { LauncherCore } from '../src/main/launcherCore'
import type { Platform } from '../src/main/platform'

const ROOT = process.cwd()
const PORT = Number(process.env.DEV_API_PORT ?? 5180)
const HOST = '127.0.0.1'
const DEV_DIR = join(ROOT, '.dev')
const DATA_DIR = join(DEV_DIR, 'dev-data')
const DB_PATH = join(DATA_DIR, 'gaming-hub.sqlite')
const EXPORT_DIR = join(DEV_DIR, 'exports')
const MAX_BODY_BYTES = 16 * 1024 * 1024
const COMMUNITY_URL = process.env.BB_COMMUNITY_URL ?? 'http://127.0.0.1:5190'
const APP_VERSION = '1.2.1'

if (process.argv.includes('--fresh')) {
  rmSync(DATA_DIR, { recursive: true, force: true })
  console.log('[dev-api] Lokale Launcher-Daten (Client-Token, Startpfade) wurden zurückgesetzt.')
}

const db = await initializeDatabase({
  filePath: DB_PATH,
  wasmPath: resolve(ROOT, 'node_modules/sql.js/dist/sql-wasm.wasm')
})

const sseClients = new Set<ServerResponse>()

function broadcast(event: string, payload: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of sseClients) {
    try {
      client.write(frame)
    } catch {
      sseClients.delete(client)
    }
  }
}

const unavailableUpdate: UpdateStatus = {
  state: 'unavailable',
  message: 'Automatische Updates sind nur in der installierten Windows-App mit konfiguriertem Update-Kanal verfügbar.'
}

/**
 * Browser-preview platform: no real game launch, no Windows integration.
 * Clipboard, URI and process calls are only logged so the UI flow can be reviewed.
 */
const platform: Platform = {
  kind: 'web',
  isPackaged: false,
  version: APP_VERSION,
  copyToClipboard(text) {
    console.log('[dev-api] Zwischenablage:', text)
  },
  async openExternal(uri) {
    console.log('[dev-api] openExternal (Vorschau, nicht ausgeführt):', uri)
  },
  async spawnDetached(executable, args) {
    console.log('[dev-api] spawnDetached (Vorschau, nicht ausgeführt):', executable, JSON.stringify(args))
  },
  fileExists() {
    return false
  },
  setAutoStart() {
    // Autostart is Windows-only.
  },
  isAutoStartSupported() {
    return false
  },
  async saveJsonFile(defaultFileName, json) {
    mkdirSync(EXPORT_DIR, { recursive: true })
    const safeName = defaultFileName.replace(/[^a-zA-Z0-9._-]/g, '_')
    const filePath = join(EXPORT_DIR, safeName)
    writeFileSync(filePath, json, 'utf8')
    return { canceled: false, filePath }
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

const core = new LauncherCore({
  db,
  platform,
  appVersion: APP_VERSION,
  emitEvent: (event, payload) => broadcast(event, payload),
  defaultCommunityUrl: COMMUNITY_URL
})

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (!header) return result
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim())
  }
  return result
}

function getClientId(req: IncomingMessage, res: ServerResponse): string {
  const cookies = parseCookies(req.headers.cookie)
  let id = cookies['bb_dev_client']
  if (!id) {
    id = randomUUID()
    res.setHeader('Set-Cookie', `bb_dev_client=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`)
  }
  return id
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

async function readBody(req: IncomingMessage): Promise<string> {
  return await new Promise<string>((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        rejectBody(new Error('Anfrage zu groß.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', (error) => rejectBody(error))
  })
}

function handleEvents(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  })
  res.write(': verbunden\n\n')
  sseClients.add(res)
  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n')
    } catch {
      // Connection is cleaned up by the close handler.
    }
  }, 20000)
  req.on('close', () => {
    clearInterval(heartbeat)
    sseClients.delete(res)
  })
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)

    if (req.method === 'GET' && url.pathname === '/__bb_dev__/health') {
      sendJson(res, 200, { ok: true, sseClients: sseClients.size, uptime: Math.round(process.uptime()) })
      return
    }

    if (req.method === 'GET' && url.pathname === '/__bb_dev__/events') {
      handleEvents(req, res)
      return
    }

    if (req.method === 'POST' && url.pathname === '/__bb_dev__/invoke') {
      let envelope: BridgeEnvelope
      try {
        const raw = await readBody(req)
        let parsed: { method?: unknown; params?: unknown }
        try {
          parsed = JSON.parse(raw) as { method?: unknown; params?: unknown }
        } catch {
          sendJson(res, 400, { ok: false, error: { code: 'VALIDATION', message: 'Ungültige Anfrage.' } } satisfies BridgeEnvelope)
          return
        }
        const method = parsed.method
        if (typeof method !== 'string' || !(API_METHODS as readonly string[]).includes(method)) {
          envelope = { ok: false, error: { code: 'VALIDATION', message: 'Unbekannte Aktion.' } }
        } else {
          const clientId = getClientId(req, res)
          const result = await core.handle(method as ApiMethod, parsed.params, { clientId })
          envelope = { ok: true, result }
        }
      } catch (error) {
        const appError = toAppError(error)
        if (appError.code === 'INTERNAL') console.error('[dev-api] Unerwarteter Fehler:', error)
        envelope = { ok: false, error: { code: appError.code, message: appError.message } }
      }
      sendJson(res, 200, envelope)
      return
    }

    sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Nicht gefunden.' } })
  })().catch((error) => {
    console.error('[dev-api] Request-Fehler:', error)
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: { code: 'INTERNAL', message: 'Interner Fehler.' } })
    else res.end()
  })
})

server.listen(PORT, HOST, () => {
  console.log(`[dev-api] Vorschau-Backend läuft auf http://${HOST}:${PORT}`)
  console.log(`[dev-api] Community-Dienst: ${COMMUNITY_URL}`)
  console.log(`[dev-api] Lokale Datenbank: ${DB_PATH}`)
})

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  for (const client of sseClients) {
    try {
      client.end()
    } catch {
      // ignore
    }
  }
  sseClients.clear()
  core.dispose()
  try {
    db.close()
  } catch {
    // ignore
  }
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 600).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
