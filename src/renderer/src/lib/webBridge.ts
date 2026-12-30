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
import type {
  BootstrapInfo,
  ConnectResult,
  DataImportResult,
  DataTransferResult,
  GameRecord,
  ServerWithStatus,
  SessionInfo,
  UpdateStatus
} from '@shared/types'
import { SERVER_CONDITION_META, normalizeServerCondition } from '@shared/serverConditions'
import { getServerAccessOutcome, serverAccessAllowedToConnect, serverAccessBlockedMessage } from '@shared/serverAccess'
import { formatAddress } from './format'

/**
 * Production bridge for the installable web app (phones and browsers).
 * It talks directly to the community service on the same origin (`/invoke`, `/events`)
 * and implements the few local methods with browser APIs. Desktop-only features
 * (game launch, updater, file dialogs, community address) are handled honestly here.
 * It is never used in Electron because the preload bridge is already installed.
 */

const TOKEN_STORAGE_KEY = 'beerenbande.web.clientToken'
const TOKEN_PATTERN = /^[a-f0-9]{64}$/i
const HEARTBEAT_INTERVAL_MS = 25_000
const DEFAULT_TIMEOUT_MS = 30_000
const REFRESH_TIMEOUT_MS = 60_000
const IMPORT_TIMEOUT_MS = 120_000
const MAX_IMPORT_BYTES = 40 * 1024 * 1024

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0'

const API_METHOD_SET = new Set<string>(API_METHODS)
const EVENT_SET = new Set<string>(APP_EVENTS)

type AnyListener = (payload: unknown) => void
type BridgeError = Error & { code: string }

const UNAVAILABLE_UPDATE: UpdateStatus = {
  state: 'unavailable',
  message: 'Updates gibt es nur für die Windows-App. Die Web-App ist immer aktuell.'
}

let tokenCache: string | null = null
let cachedBootstrap: BootstrapInfo | null = null
let eventsSource: EventSource | null = null
let heartbeatTimer: number | null = null
let loggedIn = false
let reconnectTimer: number | null = null
const listeners = new Map<string, Set<AnyListener>>()

function bridgeError(code: string, message: string): BridgeError {
  const error = new Error(message) as BridgeError
  error.code = code
  return error
}

function origin(): string {
  return window.location.origin
}

function getClientToken(): string {
  if (tokenCache) return tokenCache
  try {
    const stored = window.localStorage.getItem(TOKEN_STORAGE_KEY)
    if (stored && TOKEN_PATTERN.test(stored)) {
      tokenCache = stored
      return stored
    }
  } catch {
    // localStorage can be unavailable (private mode); fall back to memory.
  }
  const bytes = new Uint8Array(32)
  window.crypto.getRandomValues(bytes)
  const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  tokenCache = token
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    // ignore
  }
  return token
}

async function remoteCall<T = unknown>(method: string, params?: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetch(`${origin()}/invoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-bb-client': getClientToken()
      },
      body: JSON.stringify({ method, params: params ?? null }),
      signal: controller.signal,
      cache: 'no-store'
    })
  } catch {
    if (controller.signal.aborted) {
      throw bridgeError('UNAVAILABLE', 'Der Community-Dienst antwortet nicht. Bitte versuche es später erneut.')
    }
    throw bridgeError('UNAVAILABLE', 'Der Community-Dienst ist nicht erreichbar. Prüfe deine Internetverbindung.')
  } finally {
    window.clearTimeout(timer)
  }
  if (response.status === 413) throw bridgeError('VALIDATION', 'Die Anfrage ist zu groß.')
  let envelope: BridgeEnvelope
  try {
    envelope = (await response.json()) as BridgeEnvelope
  } catch {
    throw bridgeError('UNAVAILABLE', 'Der Community-Dienst hat ungültig geantwortet.')
  }
  if (!envelope || typeof envelope !== 'object' || !('ok' in envelope)) {
    throw bridgeError('UNAVAILABLE', 'Der Community-Dienst hat ungültig geantwortet.')
  }
  if (!envelope.ok) {
    throw bridgeError(
      envelope.error?.code ?? 'INTERNAL',
      envelope.error?.message?.trim() ? envelope.error.message : 'Der Community-Dienst hat einen Fehler gemeldet.'
    )
  }
  return envelope.result as T
}

function dispatchEvent(name: string, payload: unknown): void {
  for (const listener of [...(listeners.get(name) ?? [])]) {
    try {
      listener(payload)
    } catch {
      // Listener errors must never break the event stream.
    }
  }
}

function closeEventSource(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (eventsSource) {
    eventsSource.close()
    eventsSource = null
  }
}

function ensureEventSource(): void {
  if (!loggedIn || eventsSource) return
  try {
    const source = new EventSource(`${origin()}/events?client=${encodeURIComponent(getClientToken())}`)
    for (const eventName of APP_EVENTS) {
      source.addEventListener(eventName, (event) => {
        try {
          dispatchEvent(eventName, JSON.parse((event as MessageEvent).data as string))
        } catch {
          // ignore malformed frames
        }
      })
    }
    source.onerror = () => {
      // Native EventSource reconnects on its own while CONNECTING; recreate only after a hard close.
      if (eventsSource === source && source.readyState === EventSource.CLOSED) {
        closeEventSource()
        if (loggedIn && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null
            ensureEventSource()
          }, 4000)
        }
      }
    }
    eventsSource = source
  } catch {
    eventsSource = null
  }
}

function sendHeartbeat(): void {
  if (!loggedIn) return
  void remoteCall('presence.heartbeat').catch(() => undefined)
}

function openSessionStream(): void {
  loggedIn = true
  ensureEventSource()
  if (heartbeatTimer === null) {
    heartbeatTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') sendHeartbeat()
    }, HEARTBEAT_INTERVAL_MS)
    sendHeartbeat()
  }
}

function closeSessionStream(): void {
  loggedIn = false
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
  closeEventSource()
}

async function copyText(text: string): Promise<void> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(text)
  } catch {
    throw bridgeError('UNAVAILABLE', 'Kopieren wird von diesem Browser nicht unterstützt.')
  }
}

function downloadTextFile(fileName: string, content: string): void {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'beerenbande-export.json'
  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = safeName
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

function pickJsonFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.style.position = 'fixed'
    input.style.left = '-9999px'
    let settled = false
    const finish = (file: File | null): void => {
      if (settled) return
      settled = true
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    document.body.appendChild(input)
    input.click()
  })
}

async function bootstrap(): Promise<BootstrapInfo> {
  const remote = await remoteCall<Partial<BootstrapInfo>>('app.bootstrap')
  const session = remote.session ?? null
  if (session) openSessionStream()
  else closeSessionStream()
  const info: BootstrapInfo = {
    version: APP_VERSION,
    platform: 'web',
    isPackaged: false,
    isDesktop: false,
    hasUsers: Boolean(remote.hasUsers),
    session,
    discordUrl: remote.discordUrl ?? '',
    updateConfigured: false,
    autostartSupported: false,
    maintenance: remote.maintenance ?? { active: false, message: '', startedAt: null, startedBy: null },
    communityUrl: origin()
  }
  cachedBootstrap = info
  return info
}

async function connectOnMobile(params: unknown): Promise<ConnectResult> {
  const parsed = (params ?? {}) as { id?: unknown }
  const id = Number(parsed.id)
  const servers = await remoteCall<ServerWithStatus[]>('servers.list')
  const server = servers.find((entry) => entry.id === id)
  if (!server) throw bridgeError('NOT_FOUND', 'Server wurde nicht gefunden.')
  const condition = SERVER_CONDITION_META[normalizeServerCondition(server.condition)]
  if (condition.blocksConnect) throw bridgeError('CONFLICT', condition.blockedMessage ?? condition.description)
  const boot = await remoteCall<Partial<BootstrapInfo>>('app.bootstrap')
  const accessOutcome = getServerAccessOutcome(server, boot.session?.user ?? null)
  if (!serverAccessAllowedToConnect(accessOutcome)) {
    throw bridgeError(
      'CONFLICT',
      serverAccessBlockedMessage(accessOutcome, server.accessMode) ?? 'Für diesen Server ist zuerst eine Anfrage nötig.'
    )
  }
  const address = formatAddress(server.host, server.port)
  let copied = false
  try {
    await copyText(address)
    copied = true
  } catch {
    copied = false
  }
  return {
    ok: false,
    serverId: server.id,
    address,
    method: 'Mobil',
    message: copied
      ? `Spiele starten geht nur am PC mit dem Launcher. Die Adresse ${address} wurde in die Zwischenablage kopiert.`
      : `Spiele starten geht nur am PC mit dem Launcher. Die Adresse lautet ${address}.`,
    steps: [
      { key: 'validate', label: 'Serveradresse prüfen', status: 'ok', detail: `Adresse ${address} ist gültig.` },
      {
        key: 'launch',
        label: 'Spiel starten',
        status: 'error',
        detail: 'Spielstarts sind nur in der Windows-App auf dem PC möglich.'
      }
    ],
    copiedAddress: copied,
    hint: 'Öffne das Spiel auf deinem PC und verbinde dich mit dieser Adresse.'
  }
}

async function invokeMethod(method: string, params: unknown): Promise<unknown> {
  switch (method) {
    case 'app.bootstrap':
      return await bootstrap()

    case 'auth.setupAdmin':
    case 'auth.register':
    case 'auth.login': {
      const session = await remoteCall<SessionInfo>(method, params)
      openSessionStream()
      return session
    }
    case 'auth.logout': {
      try {
        await remoteCall('auth.logout')
      } catch {
        // A local logout always succeeds, even when the service is unreachable.
      }
      closeSessionStream()
      cachedBootstrap = cachedBootstrap ? { ...cachedBootstrap, session: null } : null
      return { ok: true as const }
    }
    case 'auth.me': {
      const session = await remoteCall<SessionInfo | null>('auth.me')
      if (session) openSessionStream()
      else closeSessionStream()
      return session
    }
    case 'auth.updateProfile':
    case 'auth.changePassword':
      return await remoteCall(method, params)

    case 'games.list': {
      const games = await remoteCall<GameRecord[]>('games.list')
      return games.map((game) => ({ ...game, launchPath: null }))
    }
    case 'games.update': {
      const parsed = (params ?? {}) as { id?: unknown; input?: Record<string, unknown> }
      const input: Record<string, unknown> = { ...(parsed.input ?? {}) }
      delete input['launchPath']
      const updated = await remoteCall<GameRecord>('games.update', { id: parsed.id, input })
      return { ...updated, launchPath: null }
    }

    case 'servers.copyAddress': {
      const parsed = (params ?? {}) as { id?: unknown }
      const id = Number(parsed.id)
      const servers = await remoteCall<ServerWithStatus[]>('servers.list')
      const server = servers.find((entry) => entry.id === id)
      if (!server) throw bridgeError('NOT_FOUND', 'Server wurde nicht gefunden.')
      const address = formatAddress(server.host, server.port)
      await copyText(address)
      return { address }
    }
    case 'connect.server':
      return await connectOnMobile(params)

    case 'data.export': {
      const bundle = await remoteCall<{ fileName: string; json: string; scope: 'full' | 'personal'; summary: string }>(
        'data.exportBundle'
      )
      downloadTextFile(bundle.fileName, bundle.json)
      return { canceled: false, scope: bundle.scope, summary: bundle.summary } satisfies DataTransferResult
    }
    case 'data.import': {
      const file = await pickJsonFile()
      if (!file) return { canceled: true } satisfies DataImportResult
      if (file.size > MAX_IMPORT_BYTES) {
        throw bridgeError('VALIDATION', 'Die Importdatei ist zu groß (maximal 40 MB).')
      }
      let json: string
      try {
        json = await file.text()
      } catch {
        throw bridgeError('UNAVAILABLE', 'Die Importdatei konnte nicht gelesen werden.')
      }
      return await remoteCall<DataImportResult>('data.importBundle', { json }, IMPORT_TIMEOUT_MS)
    }

    case 'system.openDiscord': {
      let url = cachedBootstrap?.discordUrl ?? ''
      if (!url) {
        const remote = await remoteCall<Partial<BootstrapInfo>>('app.bootstrap')
        url = remote.discordUrl ?? ''
      }
      if (!url) throw bridgeError('VALIDATION', 'Es ist noch keine Discord-Einladung hinterlegt.')
      if (!/^https:\/\//i.test(url)) throw bridgeError('VALIDATION', 'Die hinterlegte Discord-Adresse ist ungültig.')
      const opened = window.open(url, '_blank')
      if (opened) {
        try {
          opened.opener = null
        } catch {
          // ignore
        }
        return { ok: true }
      }
      return { ok: false, message: 'Discord konnte nicht geöffnet werden. Bitte öffne die Einladung direkt.' }
    }
    case 'system.getCommunityUrl':
      return { url: origin() }
    case 'system.setCommunityUrl': {
      const parsed = (params ?? {}) as { url?: unknown }
      const raw = typeof parsed.url === 'string' ? parsed.url.trim() : ''
      if (!raw) throw bridgeError('VALIDATION', 'Bitte gib die Adresse des Community-Dienstes an.')
      let next: URL
      try {
        next = new URL(raw)
      } catch {
        throw bridgeError('VALIDATION', 'Bitte gib eine vollständige Adresse an, z. B. https://community.beerenbande.eu.')
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        throw bridgeError('VALIDATION', 'Die Adresse muss mit http:// oder https:// beginnen.')
      }
      const normalized = `${next.protocol}//${next.host}${next.pathname.replace(/\/+$/, '')}`
      if (normalized === origin()) return { url: normalized }
      throw bridgeError('FORBIDDEN', 'Die Adresse des Community-Dienstes ist in der Web-App fest vorgegeben.')
    }

    case 'updates.check':
    case 'updates.download':
      return { ...UNAVAILABLE_UPDATE }
    case 'updates.install':
      return { ok: false }

    default: {
      const timeout = method === 'servers.refreshStatus' || method === 'servers.refreshAll' ? REFRESH_TIMEOUT_MS : DEFAULT_TIMEOUT_MS
      return await remoteCall(method, params, timeout)
    }
  }
}

export function installWebBridge(): void {
  if (window.beerenbande) return

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !loggedIn) return
    ensureEventSource()
    sendHeartbeat()
  })

  const bridge: DesktopBridge = {
    isDesktop: true,
    async invoke<K extends ApiMethod>(method: K, params?: ApiParams<K>): Promise<ApiResult<K>> {
      if (!API_METHOD_SET.has(method)) throw bridgeError('VALIDATION', 'Unbekannte Aktion.')
      return (await invokeMethod(method, params)) as ApiResult<K>
    },
    on<K extends AppEventName>(event: K, listener: (payload: AppEventMap[K]) => void): () => void {
      if (!EVENT_SET.has(event)) throw bridgeError('VALIDATION', 'Unbekanntes Ereignis.')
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
