import { createHash, randomBytes } from 'node:crypto'
import { API_METHODS, APP_EVENTS, type ApiMethod, type ApiResult, type AppEventMap, type AppEventName } from '@shared/api'
import type {
  BootstrapInfo,
  GameId,
  GameRecord,
  GameUpdateInput,
  SessionInfo
} from '@shared/types'
import { SERVER_CONDITION_META, normalizeServerCondition } from '@shared/serverConditions'
import { getServerAccessOutcome, serverAccessAllowedToConnect, serverAccessBlockedMessage } from '@shared/serverAccess'
import { getSetting, setSetting } from './db/schema'
import type { AppDatabase } from './db/database'
import { AppError } from './errors'
import type { Platform } from './platform'
import { CommunityClient } from './community/communityClient'
import { ConnectService } from './services/connectService'
import { communityUrlSchema, idSchema, parseInput } from './validation'
import { isSafeHttpsUrl } from './utils/network'

export interface LauncherCoreOptions {
  db: AppDatabase
  platform: Platform
  appVersion: string
  emitEvent?: <K extends AppEventName>(event: K, payload: AppEventMap[K]) => void
  onSessionChange?: (clientId: string, session: SessionInfo | null) => void
  /** Used when no address was saved locally (env/dev default). */
  defaultCommunityUrl?: string
  fetchImpl?: typeof fetch
}

const SECRET_PATTERN = /^[a-f0-9]{64}$/i
const HEARTBEAT_INTERVAL_MS = 25_000
const REFRESH_TIMEOUT_MS = 60_000
const REFRESH_ALL_TIMEOUT_MS = 120_000

/** Validates and normalises a community service address (http/https, optional base path). */
export function normalizeCommunityUrl(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) throw new AppError('VALIDATION', 'Bitte gib die Adresse des Community-Dienstes an.')
  if (trimmed.length > 300) throw new AppError('VALIDATION', 'Die Adresse ist zu lang.')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new AppError('VALIDATION', 'Bitte gib eine vollständige Adresse an, z. B. https://community.beerenbande.eu.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('VALIDATION', 'Die Adresse muss mit http:// oder https:// beginnen.')
  }
  if (url.username || url.password) {
    throw new AppError('VALIDATION', 'Die Adresse darf keine Zugangsdaten enthalten.')
  }
  if (url.search || url.hash) {
    throw new AppError('VALIDATION', 'Die Adresse darf keine Parameter enthalten.')
  }
  const path = url.pathname.replace(/\/+$/, '')
  return `${url.protocol}//${url.host}${path}`
}

function isAbsoluteLaunchPath(value: string): boolean {
  if (value.includes('\0')) return false
  if (value.split(/[\\/]+/).includes('..')) return false
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value) || value.startsWith('/')
}

/**
 * Launcher backend: combines the local machine duties (one-click connect, game
 * start paths, updater, file dialogs) with the central community service, which
 * holds accounts, servers, chat, proposals, news, maintenance and presence.
 * All community calls go through HTTP/SSE using a per-client derived token.
 */
export class LauncherCore {
  private readonly db: AppDatabase
  private readonly platform: Platform
  private readonly appVersion: string
  private readonly emit: (event: string, payload: unknown) => void
  private readonly onSessionChange: LauncherCoreOptions['onSessionChange']
  private readonly client: CommunityClient
  private readonly connectService: ConnectService
  private readonly sessions = new Map<string, SessionInfo>()
  private readonly heartbeatTimer: NodeJS.Timeout
  private readonly defaultCommunityUrl: string
  private clientSecret: string

  constructor(options: LauncherCoreOptions) {
    this.db = options.db
    this.platform = options.platform
    this.appVersion = options.appVersion
    this.emit = (event, payload) => {
      try {
        ;(options.emitEvent as ((event: string, payload: unknown) => void) | undefined)?.(event, payload)
      } catch {
        // Event delivery must never break backend operations.
      }
    }
    this.onSessionChange = options.onSessionChange

    this.defaultCommunityUrl = ''
    if (options.defaultCommunityUrl) {
      try {
        this.defaultCommunityUrl = normalizeCommunityUrl(options.defaultCommunityUrl)
      } catch {
        this.defaultCommunityUrl = ''
      }
    }

    const storedSecret = getSetting(options.db, 'communityClientSecret') ?? ''
    if (SECRET_PATTERN.test(storedSecret)) {
      this.clientSecret = storedSecret
    } else {
      this.clientSecret = randomBytes(32).toString('hex')
      options.db.write(() => setSetting(options.db, 'communityClientSecret', this.clientSecret))
    }

    this.client = new CommunityClient({
      baseUrl: this.communityUrl(),
      onEvent: (event, payload) => this.handleRemoteEvent(event, payload),
      fetchImpl: options.fetchImpl
    })
    this.connectService = new ConnectService(options.platform)
    this.heartbeatTimer = setInterval(() => {
      void this.heartbeatAll()
    }, HEARTBEAT_INTERVAL_MS)
    this.heartbeatTimer.unref?.()
  }

  // ---------------------------------------------------------------------------
  // Local configuration helpers
  // ---------------------------------------------------------------------------

  private resolveUrl(stored: string | null | undefined): string {
    if (stored && stored.trim()) {
      try {
        return normalizeCommunityUrl(stored)
      } catch {
        return ''
      }
    }
    return this.defaultCommunityUrl
  }

  private communityUrl(): string {
    return this.resolveUrl(getSetting(this.db, 'communityUrl'))
  }

  private remoteToken(localClientId: string): string {
    return createHash('sha256').update(`${this.clientSecret}:${localClientId}`).digest('hex')
  }

  private getLocalLaunchPath(gameId: GameId): string | null {
    const stored = getSetting(this.db, `gameLaunchPath:${gameId}`)
    return stored && stored.trim() ? stored : null
  }

  private setLocalLaunchPath(gameId: GameId, value: string | null): void {
    this.db.write(() => setSetting(this.db, `gameLaunchPath:${gameId}`, value ?? ''))
  }

  // ---------------------------------------------------------------------------
  // Community transport + session/heartbeat/event handling
  // ---------------------------------------------------------------------------

  private async raw(method: string, params: unknown, localClientId: string, timeoutMs?: number): Promise<unknown> {
    const url = this.communityUrl()
    if (!url) {
      throw new AppError('UNAVAILABLE', 'Es ist noch kein Community-Dienst eingerichtet. Trage die Adresse des Dienstes ein.')
    }
    this.client.setBaseUrl(url)
    return await this.client.call(method, params, this.remoteToken(localClientId), { timeoutMs })
  }

  private async call(method: string, params: unknown, localClientId: string, timeoutMs?: number): Promise<unknown> {
    try {
      return await this.raw(method, params, localClientId, timeoutMs)
    } catch (error) {
      if (error instanceof AppError && error.code === 'UNAUTHENTICATED' && this.sessions.has(localClientId)) {
        this.clearSession(localClientId)
      }
      throw error
    }
  }

  private handleRemoteEvent(event: string, payload: unknown): void {
    if (!(APP_EVENTS as readonly string[]).includes(event)) return
    this.emit(event, payload)
  }

  private noteSession(localClientId: string, info: SessionInfo): void {
    this.sessions.set(localClientId, info)
    if (this.platform.isAutoStartSupported()) {
      this.platform.setAutoStart(info.preferences.autostart, info.preferences.startMinimized)
    }
    try {
      this.onSessionChange?.(localClientId, info)
    } catch {
      // Ignore listener failures.
    }
    this.ensureEvents()
    void this.heartbeatOne(localClientId)
  }

  private clearSession(localClientId: string): void {
    if (!this.sessions.delete(localClientId)) return
    try {
      this.onSessionChange?.(localClientId, null)
    } catch {
      // Ignore listener failures.
    }
    this.ensureEvents()
  }

  private ensureEvents(): void {
    const first = this.sessions.keys().next()
    const url = this.communityUrl()
    if (first.done || !url) {
      this.client.stopEvents()
      return
    }
    this.client.setBaseUrl(url)
    this.client.startEvents(this.remoteToken(first.value))
  }

  private async heartbeatOne(localClientId: string): Promise<void> {
    if (!this.sessions.has(localClientId)) return
    try {
      await this.raw('presence.heartbeat', undefined, localClientId)
    } catch (error) {
      if (error instanceof AppError && error.code === 'UNAUTHENTICATED') this.clearSession(localClientId)
    }
  }

  private async heartbeatAll(): Promise<void> {
    for (const localClientId of [...this.sessions.keys()]) {
      await this.heartbeatOne(localClientId)
    }
  }

  private async requireSession(localClientId: string, options: { admin?: boolean } = {}): Promise<SessionInfo> {
    let session = this.sessions.get(localClientId) ?? null
    if (!session) {
      const info = (await this.call('auth.me', undefined, localClientId)) as SessionInfo | null
      if (!info) throw new AppError('UNAUTHENTICATED', 'Bitte melde dich an, um fortzufahren.')
      this.noteSession(localClientId, info)
      session = info
    }
    if (options.admin && session.user.role !== 'admin') {
      throw new AppError('FORBIDDEN', 'Nur Administratoren dürfen diese Aktion ausführen.')
    }
    return session
  }

  // ---------------------------------------------------------------------------
  // Public API dispatch (same contract as the renderer bridge)
  // ---------------------------------------------------------------------------

  async handle<K extends ApiMethod>(method: K, rawParams: unknown, ctx: { clientId: string }): Promise<ApiResult<K>> {
    if (!(API_METHODS as readonly string[]).includes(method)) {
      throw new AppError('VALIDATION', 'Unbekannte Aktion.')
    }
    return (await this.dispatch(method, rawParams, ctx.clientId)) as ApiResult<K>
  }

  private async dispatch(method: string, params: unknown, clientId: string): Promise<unknown> {
    switch (method) {
      // ----- App / auth -------------------------------------------------------
      case 'app.bootstrap': {
        const url = this.communityUrl()
        if (!url) {
          throw new AppError(
            'UNAVAILABLE',
            'Es ist noch kein Community-Dienst eingerichtet. Trage die Adresse des Dienstes ein, um fortzufahren.'
          )
        }
        const remote = (await this.call('app.bootstrap', undefined, clientId)) as BootstrapInfo
        if (remote.session) this.noteSession(clientId, remote.session)
        else this.clearSession(clientId)
        const updateStatus = this.platform.getUpdateStatus()
        return {
          version: this.appVersion,
          platform: this.platform.kind,
          isPackaged: this.platform.isPackaged,
          isDesktop: this.platform.kind !== 'web',
          hasUsers: remote.hasUsers,
          session: remote.session,
          discordUrl: remote.discordUrl,
          updateConfigured: updateStatus.state !== 'unavailable',
          autostartSupported: this.platform.isAutoStartSupported(),
          maintenance: remote.maintenance,
          communityUrl: url
        } satisfies BootstrapInfo
      }
      case 'auth.setupAdmin':
      case 'auth.register':
      case 'auth.login': {
        const info = (await this.call(method, params, clientId)) as SessionInfo
        this.noteSession(clientId, info)
        return info
      }
      case 'auth.logout': {
        try {
          await this.raw('auth.logout', undefined, clientId)
        } catch {
          // A local logout always succeeds, even when the service is unreachable.
        }
        this.clearSession(clientId)
        return { ok: true as const }
      }
      case 'auth.me': {
        const info = (await this.call('auth.me', undefined, clientId)) as SessionInfo | null
        if (info) this.noteSession(clientId, info)
        else this.clearSession(clientId)
        return info
      }
      case 'auth.updateProfile': {
        const info = (await this.call('auth.updateProfile', params, clientId)) as SessionInfo
        this.noteSession(clientId, info)
        return info
      }
      case 'auth.changePassword':
        return await this.call('auth.changePassword', params, clientId)

      // ----- Games (shared config remotely, launch path stays on this PC) ------
      case 'games.list': {
        const games = (await this.call('games.list', undefined, clientId)) as GameRecord[]
        return games.map((game) => ({ ...game, launchPath: this.getLocalLaunchPath(game.id) }))
      }
      case 'games.update': {
        const parsed = (params ?? {}) as { id?: GameId; input?: GameUpdateInput }
        const input: GameUpdateInput = parsed.input ?? {}
        const { launchPath, ...rest } = input
        if (launchPath !== undefined && launchPath !== null) {
          const path = launchPath.trim()
          if (path && !isAbsoluteLaunchPath(path)) {
            throw new AppError('VALIDATION', 'Der Startprogramm-Pfad muss ein absoluter Pfad sein (z. B. C:\\…\\javaw.exe).')
          }
        }
        const updated = (await this.call('games.update', { id: parsed.id, input: rest }, clientId)) as GameRecord
        if (parsed.id && launchPath !== undefined) {
          this.setLocalLaunchPath(parsed.id, launchPath && launchPath.trim() ? launchPath.trim() : null)
        }
        return { ...updated, launchPath: parsed.id ? this.getLocalLaunchPath(parsed.id) : updated.launchPath }
      }

      // ----- Servers ----------------------------------------------------------
      case 'servers.copyAddress': {
        const input = parseInput(idSchema, params)
        const servers = (await this.call('servers.list', undefined, clientId)) as Array<{ id: number } & Record<string, unknown>>
        const server = servers.find((entry) => entry.id === input.id)
        if (!server) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
        return { address: this.connectService.copyAddress(server as never) }
      }
      case 'servers.refreshStatus':
        return await this.call('servers.refreshStatus', params, clientId, REFRESH_TIMEOUT_MS)
      case 'servers.refreshAll':
        return await this.call('servers.refreshAll', params, clientId, REFRESH_ALL_TIMEOUT_MS)

      // ----- One-click connect (stays on this PC) ------------------------------
      case 'connect.server': {
        const input = parseInput(idSchema, params)
        const session = await this.requireSession(clientId)
        const boot = (await this.call('app.bootstrap', undefined, clientId)) as BootstrapInfo
        if (boot.maintenance.active) {
          throw new AppError(
            'CONFLICT',
            'Wegen Wartungsarbeiten sind Verbindungen vorübergehend gesperrt. Bitte versuche es später noch einmal.'
          )
        }
        const servers = (await this.call('servers.list', undefined, clientId, REFRESH_TIMEOUT_MS)) as Array<
          import('@shared/types').ServerWithStatus
        >
        const server = servers.find((entry) => entry.id === input.id)
        if (!server) throw new AppError('NOT_FOUND', 'Server wurde nicht gefunden.')
        if (server.reviewStatus === 'pending') {
          throw new AppError('CONFLICT', 'Dieser Server wird noch von einem Administrator geprüft.')
        }
        const condition = SERVER_CONDITION_META[normalizeServerCondition(server.condition)]
        if (condition.blocksConnect) {
          throw new AppError('CONFLICT', condition.blockedMessage ?? condition.description)
        }
        const accessOutcome = getServerAccessOutcome(server, session.user)
        if (!serverAccessAllowedToConnect(accessOutcome)) {
          throw new AppError(
            'CONFLICT',
            serverAccessBlockedMessage(accessOutcome, server.accessMode) ?? 'Für diesen Server ist zuerst eine Anfrage nötig.'
          )
        }
        const games = (await this.call('games.list', undefined, clientId)) as GameRecord[]
        const remoteGame = games.find((entry) => entry.id === server.gameId)
        if (!remoteGame) throw new AppError('NOT_FOUND', 'Spiel wurde nicht gefunden.')
        const game: GameRecord = { ...remoteGame, launchPath: this.getLocalLaunchPath(remoteGame.id) }
        const result = await this.connectService.connect(server, game)
        try {
          await this.call('connections.log', { serverId: server.id, success: result.ok, message: result.message }, clientId)
        } catch {
          // History logging must never break the connect result.
        }
        if (result.ok) {
          try {
            await this.call('presence.setActivity', { serverId: server.id }, clientId)
          } catch {
            // Presence is best effort.
          }
          void this.call('servers.refreshStatus', { id: server.id }, clientId, REFRESH_TIMEOUT_MS).catch(() => undefined)
        }
        return result
      }

      // ----- Data export / import (file dialogs locally, bundle from the service)
      case 'data.export': {
        const bundle = (await this.call('data.exportBundle', undefined, clientId)) as {
          fileName: string
          json: string
          scope: 'full' | 'personal'
          summary: string
        }
        const saved = await this.platform.saveJsonFile(bundle.fileName, bundle.json)
        if (saved.canceled) return { canceled: true }
        return { canceled: false, filePath: saved.filePath, scope: bundle.scope, summary: bundle.summary }
      }
      case 'data.import': {
        await this.requireSession(clientId, { admin: true })
        const opened = await this.platform.openJsonFile()
        if (opened.canceled || !opened.json) return { canceled: true }
        return await this.call('data.importBundle', { json: opened.json }, clientId, REFRESH_ALL_TIMEOUT_MS)
      }

      // ----- System -----------------------------------------------------------
      case 'system.openDiscord': {
        await this.requireSession(clientId)
        const boot = (await this.call('app.bootstrap', undefined, clientId)) as BootstrapInfo
        const { discordUrl } = boot
        if (!discordUrl) throw new AppError('VALIDATION', 'Es ist noch keine Discord-Einladung hinterlegt.')
        if (!isSafeHttpsUrl(discordUrl)) throw new AppError('VALIDATION', 'Die hinterlegte Discord-Adresse ist ungültig.')
        try {
          await this.platform.openExternal(discordUrl)
          return { ok: true }
        } catch {
          return { ok: false, message: 'Discord konnte nicht geöffnet werden. Ist Discord bzw. der Browser verfügbar?' }
        }
      }
      case 'system.getCommunityUrl':
        return { url: this.communityUrl() }
      case 'system.setCommunityUrl': {
        const input = parseInput(communityUrlSchema, params)
        let session: SessionInfo | null = this.sessions.get(clientId) ?? null
        if (!session) {
          try {
            session = (await this.call('auth.me', undefined, clientId)) as SessionInfo | null
          } catch {
            session = null
          }
        }
        if (session && session.user.role !== 'admin') {
          throw new AppError('FORBIDDEN', 'Nur Administratoren dürfen den Community-Dienst ändern.')
        }
        const url = normalizeCommunityUrl(input.url)
        if (url === this.communityUrl()) return { url }
        this.db.write(() => {
          setSetting(this.db, 'communityUrl', url)
          this.clientSecret = randomBytes(32).toString('hex')
          setSetting(this.db, 'communityClientSecret', this.clientSecret)
        })
        for (const localId of [...this.sessions.keys()]) this.clearSession(localId)
        this.client.stopEvents()
        this.client.setBaseUrl(url)
        return { url }
      }

      // ----- Updates (local desktop app) ---------------------------------------
      case 'updates.check': {
        await this.requireSession(clientId)
        return await this.platform.checkForUpdates()
      }
      case 'updates.download': {
        await this.requireSession(clientId)
        return await this.platform.downloadUpdate()
      }
      case 'updates.install': {
        await this.requireSession(clientId)
        return await this.platform.installUpdate()
      }

      // ----- Shared community data (forwarded to the central service) ----------
      case 'users.list':
      case 'users.create':
      case 'users.update':
      case 'users.resetPassword':
      case 'servers.list':
      case 'servers.create':
      case 'servers.createOwn':
      case 'servers.update':
      case 'servers.setStatus':
      case 'servers.setAccess':
      case 'servers.accessRequests':
      case 'servers.requestAccess':
      case 'servers.cancelAccessRequest':
      case 'servers.decideAccess':
      case 'servers.revokeAccess':
      case 'servers.delete':
      case 'servers.setFavorite':
      case 'servers.setRecommendation':
      case 'servers.approve':
      case 'servers.reject':
      case 'proposals.list':
      case 'proposals.create':
      case 'proposals.vote':
      case 'proposals.accept':
      case 'proposals.delete':
      case 'connections.recent':
      case 'presence.list':
      case 'presence.heartbeat':
      case 'presence.setActivity':
      case 'presence.setLookingForGroup':
      case 'voice.list':
      case 'voice.create':
      case 'voice.update':
      case 'voice.delete':
      case 'voice.join':
      case 'voice.leave':
      case 'voice.setMuted':
      case 'voice.signal':
      case 'chat.list':
      case 'chat.send':
      case 'chat.delete':
      case 'chat.moderation':
      case 'chat.timeout':
      case 'chat.clearTimeout':
      case 'chat.ban':
      case 'chat.unban':
      case 'dm.conversations':
      case 'dm.list':
      case 'dm.send':
      case 'dm.markRead':
      case 'push.getKey':
      case 'push.subscribe':
      case 'push.unsubscribe':
      case 'news.list':
      case 'news.create':
      case 'news.update':
      case 'news.delete':
      case 'announcements.list':
      case 'announcements.create':
      case 'announcements.update':
      case 'announcements.delete':
      case 'settings.get':
      case 'settings.updateGlobal':
      case 'maintenance.set':
        return await this.call(method, params, clientId)

      default:
        throw new AppError('VALIDATION', 'Unbekannte Aktion.')
    }
  }

  /** Called by the IPC layer when a renderer window is destroyed. */
  detachClient(clientId: string): void {
    if (!this.sessions.has(clientId)) return
    void this.raw('auth.logout', undefined, clientId).catch(() => undefined)
    this.clearSession(clientId)
  }

  dispose(): void {
    clearInterval(this.heartbeatTimer)
    for (const clientId of [...this.sessions.keys()]) {
      void this.raw('auth.logout', undefined, clientId).catch(() => undefined)
    }
    this.sessions.clear()
    this.client.dispose()
  }
}
