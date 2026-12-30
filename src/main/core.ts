import {
  API_METHODS,
  COMMUNITY_EXTRA_METHODS,
  type ApiMethod,
  type ApiResult,
  type AppEventMap,
  type AppEventName
} from '@shared/api'
import type {
  BootstrapInfo,
  ConnectResult,
  DataImportResult,
  DataTransferResult,
  GameRecord,
  GameUpdateInput,
  GlobalSettings,
  LauncherAnnouncement,
  NewsInput,
  NewsPost,
  OwnServerInput,
  ProposalAcceptResult,
  ProposalInput,
  RecentConnection,
  ServerAccessRequest,
  ServerInput,
  ServerProposal,
  ServerRecord,
  ServerStatus,
  ServerWithStatus,
  SessionInfo,
  UpdateStatus,
  UserAdminView,
  UserPreferences,
  UserPublic
} from '@shared/types'
import { SERVER_CONDITION_META, normalizeServerCondition } from '@shared/serverConditions'
import { getServerAccessOutcome, serverAccessAllowedToConnect, serverAccessBlockedMessage } from '@shared/serverAccess'
import { VOICE_SIGNAL_MAX_BYTES } from '@shared/voice'
import type { AppDatabase } from './db/database'
import { AppError } from './errors'
import type { Platform } from './platform'
import { AnnouncementService } from './services/announcementService'
import { AuthService, parsePreferences } from './services/authService'
import { ChatService } from './services/chatService'
import { ConnectService } from './services/connectService'
import { DataTransferService } from './services/dataTransferService'
import { DmService } from './services/dmService'
import { GameService } from './services/gameService'
import { NewsService } from './services/newsService'
import { PresenceService } from './services/presenceService'
import { ProposalService } from './services/proposalService'
import type { PushService } from './services/pushService'
import { ServerService } from './services/serverService'
import { SettingsService } from './services/settingsService'
import { StatusService } from './services/statusService'
import { VoiceService } from './services/voiceService'
import { isSafeHttpsUrl } from './utils/network'
import {
  accessDecisionSchema,
  accessRequestSchema,
  announcementInputSchema,
  announcementListSchema,
  announcementUpdateSchema,
  changePasswordSchema,
  chatBanSchema,
  chatListSchema,
  chatMessageInputSchema,
  chatTimeoutSchema,
  chatUserSchema,
  connectionsLogSchema,
  dataImportBundleSchema,
  dmListSchema,
  dmPeerSchema,
  dmSendSchema,
  gameUpdateSchema,
  globalSettingsUpdateSchema,
  idSchema,
  loginSchema,
  maintenanceInputSchema,
  newsInputSchema,
  newsListSchema,
  newsUpdateSchema,
  ownServerInputSchema,
  parseInput,
  presenceActivitySchema,
  presenceLookingForGroupSchema,
  proposalInputSchema,
  proposalVoteSchema,
  pushSubscribeSchema,
  pushUnsubscribeSchema,
  registerSchema,
  serverAccessRequestsSchema,
  serverAccessSchema,
  serverInputSchema,
  serverStatusSchema,
  serverUpdateSchema,
  setFavoriteSchema,
  setRecommendationSchema,
  setupAdminSchema,
  updateProfileSchema,
  userCreateSchema,
  userResetPasswordSchema,
  userUpdateSchema,
  voiceJoinSchema,
  voiceMutedSchema,
  voiceRoomSchema,
  voiceRoomUpdateSchema,
  voiceSignalSchema
} from './validation'

export interface RequestContext {
  clientId: string
}

export interface CoreOptions {
  db: AppDatabase
  platform: Platform
  appVersion: string
  emitEvent?: <K extends AppEventName>(event: K, payload: AppEventMap[K]) => void
  onSessionChange?: (clientId: string, session: SessionInfo | null) => void
  /** Push notifications are only available on the central community service. */
  push?: PushService | null
}

interface SessionState {
  userId: number
  createdAt: number
  lastSeen: number
}

const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Application core: owns all services, sessions and the API dispatch table.
 * Permission checks live here, on the trusted side, never in the renderer.
 */
export class AppCore {
  readonly auth: AuthService
  readonly games: GameService
  readonly servers: ServerService
  readonly proposals: ProposalService
  readonly status: StatusService
  readonly connect: ConnectService
  readonly presence: PresenceService
  readonly voice: VoiceService
  readonly chat: ChatService
  readonly dms: DmService
  readonly news: NewsService
  readonly announcements: AnnouncementService
  readonly settings: SettingsService
  readonly dataTransfer: DataTransferService

  private readonly sessions = new Map<string, SessionState>()
  private readonly platform: Platform
  private readonly appVersion: string
  private readonly emitEvent: CoreOptions['emitEvent']
  private readonly onSessionChange: CoreOptions['onSessionChange']
  private readonly push: PushService | null

  constructor(options: CoreOptions) {
    this.platform = options.platform
    this.appVersion = options.appVersion
    this.emitEvent = options.emitEvent
    this.onSessionChange = options.onSessionChange
    this.push = options.push ?? null

    this.auth = new AuthService(options.db)
    this.games = new GameService(options.db)
    this.servers = new ServerService(options.db, this.games)
    this.proposals = new ProposalService(options.db, this.games)
    this.status = new StatusService(options.db)
    this.connect = new ConnectService(this.platform)
    this.presence = new PresenceService(options.db)
    this.voice = new VoiceService(options.db)
    this.chat = new ChatService(options.db)
    this.dms = new DmService(options.db)
    this.news = new NewsService(options.db)
    this.announcements = new AnnouncementService(options.db)
    this.settings = new SettingsService(options.db)
    this.dataTransfer = new DataTransferService(
      options.db,
      options.appVersion,
      this.auth,
      this.games,
      this.servers,
      this.news,
      this.announcements,
      this.settings
    )
    this.status.setListener((status) => {
      this.emit('status:update', status)
    })
    this.presence.setListener(() => {
      this.emit('presence:changed', { at: new Date().toISOString() })
    })
    this.presence.start()
  }

  private emit<K extends AppEventName>(event: K, payload: AppEventMap[K]): void {
    try {
      this.emitEvent?.(event, payload)
    } catch {
      // Event delivery must never break backend operations.
    }
  }

  // ---------------------------------------------------------------------------
  // Session handling
  // ---------------------------------------------------------------------------

  private notifySession(clientId: string, session: SessionInfo | null): void {
    try {
      this.onSessionChange?.(clientId, session)
    } catch {
      // Ignore listener failures.
    }
  }

  /** Removes a client from presence and from any voice chat room it is in. */
  private removeClient(clientId: string): void {
    this.presence.removeClient(clientId)
    const roomId = this.voice.leave(clientId)
    if (roomId !== null) this.emit('voice:rooms', { roomId })
  }

  private cleanupInactiveSessions(): void {
    const now = Date.now()
    for (const [clientId, state] of this.sessions) {
      if (now - state.lastSeen > SESSION_IDLE_MS) {
        this.sessions.delete(clientId)
        this.removeClient(clientId)
        this.notifySession(clientId, null)
      }
    }
    if (this.sessions.size === 0) this.status.stopAutoRefresh()
  }

  private trySession(clientId: string, touch = true): SessionInfo | null {
    const state = this.sessions.get(clientId)
    if (!state) return null
    if (Date.now() - state.lastSeen > SESSION_IDLE_MS) {
      this.sessions.delete(clientId)
      this.removeClient(clientId)
      this.notifySession(clientId, null)
      if (this.sessions.size === 0) this.status.stopAutoRefresh()
      return null
    }
    try {
      const info = this.auth.getSessionInfo(state.userId)
      if (touch) state.lastSeen = Date.now()
      return info
    } catch {
      this.sessions.delete(clientId)
      this.removeClient(clientId)
      this.notifySession(clientId, null)
      if (this.sessions.size === 0) this.status.stopAutoRefresh()
      return null
    }
  }

  private requireSession(clientId: string): SessionInfo {
    const session = this.trySession(clientId)
    if (!session) throw new AppError('UNAUTHENTICATED', 'Bitte melde dich an, um fortzufahren.')
    return session
  }

  private requireAdmin(clientId: string): SessionInfo {
    const session = this.requireSession(clientId)
    if (session.user.role !== 'admin') {
      throw new AppError('FORBIDDEN', 'Nur Administratoren dürfen diese Aktion ausführen.')
    }
    return session
  }

  /** Only the server owner or an administrator may manage access mode and requests. */
  private assertCanManageServerAccess(session: SessionInfo, server: ServerRecord): void {
    if (session.user.role === 'admin') return
    if (server.ownerId !== null && server.ownerId === session.user.id) return
    throw new AppError('FORBIDDEN', 'Nur der Eigentümer des Servers oder ein Administrator darf den Zugang verwalten.')
  }

  private bindSession(clientId: string, info: SessionInfo): void {
    this.sessions.set(clientId, { userId: info.user.id, createdAt: Date.now(), lastSeen: Date.now() })
    if (this.platform.isAutoStartSupported()) {
      this.platform.setAutoStart(info.preferences.autostart, info.preferences.startMinimized)
    }
    this.status.startAutoRefresh(info.preferences.refreshIntervalSec)
    this.presence.heartbeat(clientId, info.user)
    this.notifySession(clientId, info)
  }

  /** Drops all sessions of a user, e.g. after an admin disabled the account or reset the password. */
  private dropUserSessions(userId: number, exceptClientId?: string): void {
    for (const [clientId, state] of this.sessions) {
      if (state.userId === userId && clientId !== exceptClientId) {
        this.sessions.delete(clientId)
        this.removeClient(clientId)
        this.notifySession(clientId, null)
      }
    }
    if (this.sessions.size === 0) this.status.stopAutoRefresh()
  }

  /** Called by the IPC layer when a renderer is destroyed. */
  detachClient(clientId: string): void {
    if (this.sessions.delete(clientId)) {
      this.removeClient(clientId)
      if (this.sessions.size === 0) this.status.stopAutoRefresh()
      this.notifySession(clientId, null)
    }
  }

  /** Clears sessions (used when the user logs out) without touching data. */
  logout(clientId: string): { ok: true } {
    this.sessions.delete(clientId)
    this.removeClient(clientId)
    if (this.sessions.size === 0) this.status.stopAutoRefresh()
    this.notifySession(clientId, null)
    return { ok: true }
  }

  getSessionForClient(clientId: string): SessionInfo | null {
    return this.trySession(clientId, false)
  }

  // ---------------------------------------------------------------------------
  // API dispatch
  // ---------------------------------------------------------------------------

  async handle<K extends ApiMethod>(method: K, rawParams: unknown, ctx: RequestContext): Promise<ApiResult<K>> {
    if (!(API_METHODS as readonly string[]).includes(method) && !(COMMUNITY_EXTRA_METHODS as readonly string[]).includes(method)) {
      throw new AppError('VALIDATION', 'Unbekannte Aktion.')
    }
    return (await this.dispatch(method, rawParams, ctx)) as ApiResult<K>
  }

  private kickStatusRefresh(serverId: number): void {
    void this.status.refresh(serverId).catch(() => undefined)
  }

  private kickRefreshAll(): void {
    void this.status.refreshAll().catch(() => undefined)
  }

  private async dispatch(method: string, params: unknown, ctx: RequestContext): Promise<unknown> {
    const clientId = ctx.clientId
    switch (method) {
      // ----- App / auth -------------------------------------------------------
      case 'app.bootstrap': {
        const session = this.trySession(clientId)
        const updateStatus = this.platform.getUpdateStatus()
        const bootstrap: BootstrapInfo = {
          version: this.appVersion,
          platform: this.platform.kind,
          isPackaged: this.platform.isPackaged,
          isDesktop: this.platform.kind !== 'web',
          hasUsers: this.auth.hasUsers(),
          session,
          discordUrl: this.settings.getGlobal().discordUrl,
          updateConfigured: updateStatus.state !== 'unavailable',
          autostartSupported: this.platform.isAutoStartSupported(),
          maintenance: this.settings.getMaintenance()
        }
        return bootstrap
      }
      case 'auth.setupAdmin': {
        const input = parseInput(setupAdminSchema, params)
        const info = await this.auth.setupAdmin(input)
        this.bindSession(clientId, info)
        return info
      }
      case 'auth.register': {
        const input = parseInput(registerSchema, params)
        const info = await this.auth.register(input)
        this.bindSession(clientId, info)
        return info
      }
      case 'auth.login': {
        const input = parseInput(loginSchema, params)
        const info = await this.auth.login(input)
        this.bindSession(clientId, info)
        return info
      }
      case 'auth.logout': {
        return this.logout(clientId)
      }
      case 'auth.me': {
        return this.trySession(clientId)
      }
      case 'auth.updateProfile': {
        const session = this.requireSession(clientId)
        const input = parseInput(updateProfileSchema, params)
        const info = this.auth.updateProfile(session.user.id, input)
        const prefsChanged = (key: keyof UserPreferences): boolean =>
          input.preferences !== undefined && input.preferences[key] !== undefined && input.preferences[key] !== session.preferences[key]
        if (this.platform.isAutoStartSupported() && (prefsChanged('autostart') || prefsChanged('startMinimized'))) {
          this.platform.setAutoStart(info.preferences.autostart, info.preferences.startMinimized)
        }
        if (prefsChanged('refreshIntervalSec')) {
          this.status.startAutoRefresh(info.preferences.refreshIntervalSec)
        }
        this.notifySession(clientId, info)
        return info
      }
      case 'auth.changePassword': {
        const session = this.requireSession(clientId)
        const input = parseInput(changePasswordSchema, params)
        await this.auth.changePassword(session.user.id, input)
        return { ok: true as const }
      }

      // ----- User management (admin) -----------------------------------------
      case 'users.list': {
        this.requireAdmin(clientId)
        return this.auth.listUsers()
      }
      case 'users.create': {
        this.requireAdmin(clientId)
        const input = parseInput(userCreateSchema, params)
        return await this.auth.createUser(input)
      }
      case 'users.update': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(userUpdateSchema, params)
        const updated = this.auth.updateUser(admin.user.id, input)
        if (updated.disabled) this.dropUserSessions(updated.id)
        return updated
      }
      case 'users.resetPassword': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(userResetPasswordSchema, params)
        await this.auth.resetPassword(input.id, input.newPassword)
        this.dropUserSessions(input.id, clientId)
        return { ok: true as const }
      }

      // ----- Games ------------------------------------------------------------
      case 'games.list': {
        this.requireSession(clientId)
        return this.games.list()
      }
      case 'games.update': {
        this.requireAdmin(clientId)
        const parsed = parseInput(gameUpdateSchema, params)
        const updated = this.games.update(parsed.id, parsed.input as GameUpdateInput)
        this.kickRefreshAll()
        return updated
      }

      // ----- Servers ----------------------------------------------------------
      case 'servers.list': {
        const session = this.requireSession(clientId)
        const rows = this.servers.listForUser(session.user.id, session.user.role === 'admin')
        return rows.map<ServerWithStatus>((server) => ({ ...server, status: this.status.getCached(server.id) }))
      }
      case 'servers.create': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(serverInputSchema, params) as ServerInput
        const created = this.servers.create(admin.user.id, input)
        this.status.invalidate(created.id)
        this.kickStatusRefresh(created.id)
        this.emit('servers:changed', { id: created.id, action: 'created' })
        return { ...created, status: this.status.getCached(created.id) } satisfies ServerWithStatus
      }
      case 'servers.createOwn': {
        const session = this.requireSession(clientId)
        const input = parseInput(ownServerInputSchema, params) as OwnServerInput
        // Member entries are checked by an administrator first; admin entries are approved immediately.
        const reviewStatus = session.user.role === 'admin' ? 'approved' : 'pending'
        const created = this.servers.create(session.user.id, { ...input, enabled: true }, session.user.id, reviewStatus)
        if (created.reviewStatus === 'approved') {
          this.status.invalidate(created.id)
          this.kickStatusRefresh(created.id)
        }
        this.emit('servers:changed', { id: created.id, action: 'created' })
        if (created.reviewStatus === 'pending') {
          void this.push?.notifyAdminsNewServer(created, created.ownerUsername)
        }
        return { ...created, status: this.status.getCached(created.id) } satisfies ServerWithStatus
      }
      case 'servers.update': {
        const session = this.requireSession(clientId)
        const parsed = parseInput(serverUpdateSchema, params)
        const existing = this.servers.getRow(parsed.id)
        const isAdmin = session.user.role === 'admin'
        if (!isAdmin && (existing.ownerId === null || existing.ownerId !== session.user.id)) {
          throw new AppError('FORBIDDEN', 'Du kannst nur deine eigenen Server bearbeiten.')
        }
        const input = parsed.input as ServerInput
        // Members cannot activate or deactivate servers; administrators manage the enabled state.
        const nextInput = isAdmin ? input : { ...input, enabled: existing.enabled }
        // Changes by a member go back into review; admin edits keep the current review state.
        const nextReviewStatus = isAdmin ? existing.reviewStatus : 'pending'
        const updated = this.servers.update(session.user.id, parsed.id, nextInput, { reviewStatus: nextReviewStatus })
        this.status.invalidate(updated.id)
        if (updated.reviewStatus === 'approved') this.kickStatusRefresh(updated.id)
        this.emit('servers:changed', { id: updated.id, action: 'updated' })
        return { ...updated, status: this.status.getCached(updated.id) } satisfies ServerWithStatus
      }
      case 'servers.setStatus': {
        const session = this.requireSession(clientId)
        const input = parseInput(serverStatusSchema, params)
        const existing = this.servers.getRow(input.id)
        const isAdmin = session.user.role === 'admin'
        if (!isAdmin && (existing.ownerId === null || existing.ownerId !== session.user.id)) {
          throw new AppError('FORBIDDEN', 'Du kannst den Status nur für deine eigenen Server ändern.')
        }
        if (existing.reviewStatus === 'pending') {
          throw new AppError('CONFLICT', 'Dieser Server wartet noch auf die Freigabe durch einen Administrator.')
        }
        this.servers.setCondition(input.id, input.condition, input.note)
        this.emit('servers:changed', { id: input.id, action: 'status' })
        const updated = this.servers.getForUser(session.user.id, input.id)
        return { ...updated, status: this.status.getCached(updated.id) } satisfies ServerWithStatus
      }
      case 'servers.setAccess': {
        const session = this.requireSession(clientId)
        const input = parseInput(serverAccessSchema, params)
        const existing = this.servers.getRow(input.id)
        this.assertCanManageServerAccess(session, existing)
        if (existing.reviewStatus === 'pending') {
          throw new AppError('CONFLICT', 'Dieser Server wartet noch auf die Freigabe durch einen Administrator.')
        }
        this.servers.setAccess(input.id, input.mode, input.note)
        this.emit('servers:access', { serverId: input.id })
        const updated = this.servers.getForUser(session.user.id, input.id)
        return { ...updated, status: this.status.getCached(updated.id) } satisfies ServerWithStatus
      }
      case 'servers.accessRequests': {
        const session = this.requireSession(clientId)
        const input = parseInput(serverAccessRequestsSchema, params)
        const server = this.servers.getRow(input.serverId)
        this.assertCanManageServerAccess(session, server)
        return this.servers.listAccessRequests(input.serverId) satisfies ServerAccessRequest[]
      }
      case 'servers.requestAccess': {
        const session = this.requireSession(clientId)
        const input = parseInput(accessRequestSchema, params)
        const server = this.servers.getForUser(session.user.id, input.id)
        if (server.reviewStatus === 'pending') {
          throw new AppError('CONFLICT', 'Dieser Server wird noch von einem Administrator geprüft.')
        }
        if (!server.enabled) throw new AppError('VALIDATION', 'Dieser Server ist deaktiviert.')
        if (server.accessMode === 'open') {
          throw new AppError('CONFLICT', 'Dieser Server ist offen – du kannst direkt verbinden.')
        }
        if (session.user.role === 'admin' || server.ownerId === session.user.id) {
          throw new AppError('CONFLICT', 'Du hast bereits Zugriff auf diesen Server.')
        }
        if (server.viewerAccess?.status === 'accepted') {
          throw new AppError('CONFLICT', 'Du hast bereits Zugriff auf diesen Server.')
        }
        if (server.viewerAccess?.status === 'pending') {
          throw new AppError('CONFLICT', 'Deine Anfrage wartet bereits auf eine Antwort.')
        }
        const request = this.servers.requestAccess(session.user.id, input.id, input.reason)
        this.emit('servers:access', { serverId: input.id })
        this.push?.notifyAccessRequest(server, request)
        return request satisfies ServerAccessRequest
      }
      case 'servers.cancelAccessRequest': {
        const session = this.requireSession(clientId)
        const input = parseInput(serverAccessRequestsSchema, params)
        this.servers.cancelAccessRequest(session.user.id, input.serverId)
        this.emit('servers:access', { serverId: input.serverId })
        return { ok: true as const }
      }
      case 'servers.decideAccess': {
        const session = this.requireSession(clientId)
        const input = parseInput(accessDecisionSchema, params)
        const requestRow = this.servers.getAccessRequestRow(input.id)
        const server = this.servers.getRow(requestRow.serverId)
        this.assertCanManageServerAccess(session, server)
        const request = this.servers.decideAccess(
          input.id,
          { id: session.user.id, displayName: session.user.displayName },
          input.decision
        )
        this.emit('servers:access', { serverId: server.id })
        this.push?.notifyAccessDecision(request.userId, server, input.decision === 'accepted' ? 'accepted' : 'rejected')
        return request satisfies ServerAccessRequest
      }
      case 'servers.revokeAccess': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        const requestRow = this.servers.getAccessRequestRow(input.id)
        const server = this.servers.getRow(requestRow.serverId)
        this.assertCanManageServerAccess(session, server)
        const request = this.servers.revokeAccess(input.id, { id: session.user.id, displayName: session.user.displayName })
        this.emit('servers:access', { serverId: server.id })
        this.push?.notifyAccessDecision(request.userId, server, 'revoked')
        return request satisfies ServerAccessRequest
      }
      case 'servers.approve': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(idSchema, params)
        const existing = this.servers.getRow(input.id)
        if (existing.reviewStatus !== 'pending') {
          throw new AppError('CONFLICT', 'Dieser Server wartet nicht auf Prüfung.')
        }
        this.servers.setReviewStatus(input.id, 'approved')
        this.status.invalidate(input.id)
        this.kickStatusRefresh(input.id)
        this.emit('servers:changed', { id: input.id, action: 'approved' })
        if (existing.ownerId !== null) {
          void this.push?.notifyServerReview(existing.ownerId, { ...existing, reviewStatus: 'approved' }, true)
        }
        const updated = this.servers.getForUser(admin.user.id, input.id)
        return { ...updated, status: this.status.getCached(updated.id) } satisfies ServerWithStatus
      }
      case 'servers.reject': {
        this.requireAdmin(clientId)
        const input = parseInput(idSchema, params)
        const existing = this.servers.getRow(input.id)
        if (existing.reviewStatus !== 'pending') {
          throw new AppError('CONFLICT', 'Nur Server, die auf Prüfung warten, können abgelehnt werden.')
        }
        this.servers.delete(input.id)
        this.status.remove(input.id)
        this.emit('servers:changed', { id: input.id, action: 'rejected' })
        if (existing.ownerId !== null) this.push?.notifyServerReview(existing.ownerId, existing, false)
        return { ok: true as const }
      }
      case 'servers.delete': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        const existing = this.servers.getRow(input.id)
        if (session.user.role !== 'admin' && (existing.ownerId === null || existing.ownerId !== session.user.id)) {
          throw new AppError('FORBIDDEN', 'Du kannst nur deine eigenen Server löschen.')
        }
        this.servers.delete(input.id)
        this.status.remove(input.id)
        this.emit('servers:changed', { id: input.id, action: 'deleted' })
        return { ok: true as const }
      }
      case 'servers.setFavorite': {
        const session = this.requireSession(clientId)
        const input = parseInput(setFavoriteSchema, params)
        this.servers.setFavorite(session.user.id, input.id, input.favorite)
        return { ok: true as const, favorite: input.favorite }
      }
      case 'servers.setRecommendation': {
        const session = this.requireSession(clientId)
        const input = parseInput(setRecommendationSchema, params)
        this.servers.setRecommendation(session.user.id, input.id, input.recommended)
        this.emit('servers:changed', { id: input.id, action: 'recommended' })
        return { ok: true as const, recommended: input.recommended }
      }
      case 'servers.refreshStatus': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        const server = this.servers.getForUser(session.user.id, input.id)
        if (server.reviewStatus === 'pending') {
          throw new AppError('CONFLICT', 'Dieser Server wird noch von einem Administrator geprüft.')
        }
        return await this.status.refresh(input.id)
      }
      case 'servers.refreshAll': {
        this.requireSession(clientId)
        return await this.status.refreshAll()
      }
      case 'servers.copyAddress': {
        this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        const server = this.servers.getRow(input.id)
        return { address: this.connect.copyAddress(server) }
      }

      // ----- Server proposals -------------------------------------------------
      case 'proposals.list': {
        const session = this.requireSession(clientId)
        return this.proposals.listForUser(session.user.id)
      }
      case 'proposals.create': {
        const session = this.requireSession(clientId)
        const input = parseInput(proposalInputSchema, params) as ProposalInput
        const created = this.proposals.create(session.user, input)
        this.emit('proposals:changed', { id: created.id, action: 'created' })
        return created
      }
      case 'proposals.vote': {
        const session = this.requireSession(clientId)
        const input = parseInput(proposalVoteSchema, params)
        const updated = this.proposals.setVote(session.user, input.id, input.vote)
        this.emit('proposals:changed', { id: updated.id, action: 'voted' })
        return updated
      }
      case 'proposals.accept': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(idSchema, params)
        const proposal = this.proposals.getForUser(admin.user.id, input.id)
        if (proposal.status !== 'open') {
          throw new AppError('CONFLICT', 'Dieser Vorschlag wurde bereits als Server aufgenommen.')
        }
        const created = this.servers.create(admin.user.id, {
          name: proposal.name,
          gameId: proposal.gameId,
          host: proposal.host,
          port: proposal.port,
          queryPort: proposal.queryPort,
          description: proposal.description,
          gameMode: proposal.gameMode,
          enabled: true
        })
        let updated: ServerProposal
        try {
          updated = this.proposals.markAccepted(proposal.id, admin.user, created.id)
        } catch (error) {
          this.servers.delete(created.id)
          throw error
        }
        this.status.invalidate(created.id)
        this.kickStatusRefresh(created.id)
        this.emit('servers:changed', { id: created.id, action: 'created' })
        this.emit('proposals:changed', { id: updated.id, action: 'accepted' })
        return {
          proposal: updated,
          server: { ...created, status: this.status.getCached(created.id) }
        } satisfies ProposalAcceptResult
      }
      case 'proposals.delete': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        this.proposals.delete(input.id, session.user)
        this.emit('proposals:changed', { id: input.id, action: 'deleted' })
        return { ok: true as const }
      }

      // ----- One-click connect ------------------------------------------------
      case 'connect.server': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        if (this.settings.getMaintenance().active) {
          throw new AppError(
            'CONFLICT',
            'Wegen Wartungsarbeiten sind Verbindungen vorübergehend gesperrt. Bitte versuche es später noch einmal.'
          )
        }
        const server = this.servers.getForUser(session.user.id, input.id)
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
        const game = this.games.get(server.gameId)
        const result = await this.connect.connect(server, game, (success, message) => {
          this.servers.logConnection(session.user.id, {
            serverId: server.id,
            serverName: server.name,
            gameId: server.gameId,
            host: server.host,
            port: server.port,
            success,
            message
          })
        })
        if (result.ok) void this.status.refresh(server.id).catch(() => undefined)
        return result
      }
      case 'connections.recent': {
        const session = this.requireSession(clientId)
        return this.servers.recentConnections(session.user.id, 20) satisfies RecentConnection[]
      }
      case 'connections.log': {
        const session = this.requireSession(clientId)
        const input = parseInput(connectionsLogSchema, params)
        let server
        try {
          server = this.servers.getRow(input.serverId)
        } catch {
          return { ok: true as const }
        }
        this.servers.logConnection(session.user.id, {
          serverId: server.id,
          serverName: server.name,
          gameId: server.gameId,
          host: server.host,
          port: server.port,
          success: input.success,
          message: input.message
        })
        return { ok: true as const }
      }

      // ----- Presence (who is online and what they play) ---------------------
      case 'presence.heartbeat': {
        const session = this.requireSession(clientId)
        this.presence.heartbeat(clientId, session.user)
        this.voice.touch(clientId)
        return { ok: true as const }
      }
      case 'presence.list': {
        this.requireSession(clientId)
        return this.presence.list()
      }
      case 'presence.setActivity': {
        const session = this.requireSession(clientId)
        const input = parseInput(presenceActivitySchema, params)
        const server = input.serverId === null ? null : this.servers.getRow(input.serverId)
        this.presence.setActivity(session.user.id, server)
        return { ok: true as const }
      }
      case 'presence.setLookingForGroup': {
        const session = this.requireSession(clientId)
        const input = parseInput(presenceLookingForGroupSchema, params)
        this.presence.setLookingForGroup(session.user.id, input.enabled)
        return this.presence.list()
      }

      // ----- Voice chat (Sprachchat) -----------------------------------------
      case 'voice.list': {
        this.requireSession(clientId)
        this.voice.touch(clientId)
        const pruned = this.voice.pruneStale()
        if (pruned.length > 0) this.emit('voice:rooms', { roomId: null })
        return this.voice.list()
      }
      case 'voice.create': {
        const session = this.requireSession(clientId)
        const input = parseInput(voiceRoomSchema, params)
        this.voice.pruneStale()
        const room = this.voice.create(session.user, input)
        this.emit('voice:rooms', { roomId: room.id })
        return room
      }
      case 'voice.update': {
        const session = this.requireSession(clientId)
        const input = parseInput(voiceRoomUpdateSchema, params)
        const room = this.voice.update(session.user, input.id, input)
        this.emit('voice:rooms', { roomId: room.id })
        return room
      }
      case 'voice.delete': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        this.voice.delete(session.user, input.id)
        this.emit('voice:rooms', { roomId: input.id })
        return { ok: true as const }
      }
      case 'voice.join': {
        const session = this.requireSession(clientId)
        const input = parseInput(voiceJoinSchema, params)
        const room = this.voice.join(clientId, session.user, input.id, input.password)
        this.emit('voice:rooms', { roomId: room.id })
        return room
      }
      case 'voice.leave': {
        this.requireSession(clientId)
        const roomId = this.voice.leave(clientId)
        if (roomId !== null) this.emit('voice:rooms', { roomId })
        return { ok: true as const }
      }
      case 'voice.setMuted': {
        this.requireSession(clientId)
        const input = parseInput(voiceMutedSchema, params)
        const roomId = this.voice.setMuted(clientId, input.muted)
        this.emit('voice:rooms', { roomId })
        return { ok: true as const }
      }
      case 'voice.signal': {
        this.requireSession(clientId)
        const input = parseInput(voiceSignalSchema, params)
        if (Buffer.byteLength(JSON.stringify(input.data), 'utf8') > VOICE_SIGNAL_MAX_BYTES) {
          throw new AppError('VALIDATION', 'Das Sprachchat-Signal ist zu groß.')
        }
        const info = this.voice.signal(clientId, input.toUserId, input.data)
        this.emit('voice:signal', {
          fromUserId: info.fromUserId,
          toUserId: input.toUserId,
          roomId: info.roomId,
          data: input.data
        })
        return { ok: true as const }
      }

      // ----- Community chat ---------------------------------------------------
      case 'chat.list': {
        this.requireSession(clientId)
        const parsed = parseInput(chatListSchema, params ?? undefined)
        return this.chat.list(parsed ?? {})
      }
      case 'chat.send': {
        const session = this.requireSession(clientId)
        const input = parseInput(chatMessageInputSchema, params)
        const message = this.chat.send(session.user, input.body)
        this.emit('chat:message', message)
        void this.push?.notifyChat(message)
        return message
      }
      case 'chat.delete': {
        const session = this.requireSession(clientId)
        const input = parseInput(idSchema, params)
        this.chat.delete(input.id, session.user)
        this.emit('chat:delete', { id: input.id })
        return { ok: true as const }
      }
      case 'chat.moderation': {
        const session = this.requireSession(clientId)
        return this.chat.moderationState(session.user)
      }
      case 'chat.timeout': {
        const session = this.requireSession(clientId)
        const input = parseInput(chatTimeoutSchema, params)
        const state = this.chat.setTimeout(session.user, input.userId, input.durationMinutes, input.reason ?? '')
        this.emit('chat:moderation', { userId: input.userId })
        return state
      }
      case 'chat.clearTimeout': {
        const session = this.requireSession(clientId)
        const input = parseInput(chatUserSchema, params)
        const state = this.chat.clearTimeout(session.user, input.userId)
        this.emit('chat:moderation', { userId: input.userId })
        return state
      }
      case 'chat.ban': {
        const session = this.requireSession(clientId)
        const input = parseInput(chatBanSchema, params)
        const state = this.chat.ban(session.user, input.userId, input.reason ?? '')
        this.emit('chat:moderation', { userId: input.userId })
        return state
      }
      case 'chat.unban': {
        const session = this.requireSession(clientId)
        const input = parseInput(chatUserSchema, params)
        const state = this.chat.unban(session.user, input.userId)
        this.emit('chat:moderation', { userId: input.userId })
        return state
      }

      // ----- Private messages --------------------------------------------------
      case 'dm.conversations': {
        const session = this.requireSession(clientId)
        return this.dms.conversations(session.user.id)
      }
      case 'dm.list': {
        const session = this.requireSession(clientId)
        const input = parseInput(dmListSchema, params)
        return this.dms.list(session.user.id, input.peerId, { beforeId: input.beforeId, limit: input.limit })
      }
      case 'dm.send': {
        const session = this.requireSession(clientId)
        const input = parseInput(dmSendSchema, params)
        const message = this.dms.send(session.user, input.recipientId, input.body)
        this.emit('dm:message', message)
        void this.push?.notifyDirectMessage(message)
        return message
      }
      case 'dm.markRead': {
        const session = this.requireSession(clientId)
        const input = parseInput(dmPeerSchema, params)
        const result = this.dms.markRead(session.user.id, input.peerId)
        if (result.changed > 0) {
          this.emit('dm:read', { readerId: session.user.id, peerId: input.peerId, readAt: result.readAt })
        }
        return { ok: true as const, changed: result.changed }
      }

      // ----- Push notifications (web app / PWA) -------------------------------
      case 'push.getKey': {
        this.requireSession(clientId)
        return { publicKey: this.push?.publicKey ?? null }
      }
      case 'push.subscribe': {
        const session = this.requireSession(clientId)
        const input = parseInput(pushSubscribeSchema, params)
        if (!this.push) {
          throw new AppError('UNAVAILABLE', 'Benachrichtigungen sind nur in der Web-App verfügbar.')
        }
        this.push.subscribe(session.user.id, input)
        void this.push.sendTest(session.user.id)
        return { ok: true as const }
      }
      case 'push.unsubscribe': {
        const session = this.requireSession(clientId)
        const input = parseInput(pushUnsubscribeSchema, params)
        this.push?.unsubscribe(session.user.id, input.endpoint)
        return { ok: true as const }
      }

      // ----- News / events ----------------------------------------------------
      case 'news.list': {
        const session = this.requireSession(clientId)
        const parsed = parseInput(newsListSchema, params ?? undefined)
        const includeDrafts = Boolean(parsed?.includeDrafts)
        if (includeDrafts && session.user.role !== 'admin') {
          throw new AppError('FORBIDDEN', 'Entwürfe sind nur für Administratoren sichtbar.')
        }
        return this.news.list(includeDrafts) satisfies NewsPost[]
      }
      case 'news.create': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(newsInputSchema, params) as NewsInput
        return this.news.create(admin.user.id, admin.user.displayName, input)
      }
      case 'news.update': {
        this.requireAdmin(clientId)
        const parsed = parseInput(newsUpdateSchema, params)
        return this.news.update(parsed.id, parsed.input as NewsInput)
      }
      case 'news.delete': {
        this.requireAdmin(clientId)
        const input = parseInput(idSchema, params)
        this.news.delete(input.id)
        return { ok: true as const }
      }

      // ----- Launcher announcements ------------------------------------------
      case 'announcements.list': {
        const session = this.requireSession(clientId)
        const parsed = parseInput(announcementListSchema, params ?? undefined)
        const includeInactive = Boolean(parsed?.includeInactive)
        if (includeInactive) {
          if (session.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Inaktive Ankündigungen sind nur für Administratoren sichtbar.')
          return this.announcements.listAll() satisfies LauncherAnnouncement[]
        }
        return this.announcements.listActive()
      }
      case 'announcements.create': {
        this.requireAdmin(clientId)
        const input = parseInput(announcementInputSchema, params)
        return this.announcements.create(input)
      }
      case 'announcements.update': {
        this.requireAdmin(clientId)
        const parsed = parseInput(announcementUpdateSchema, params)
        return this.announcements.update(parsed.id, parsed.input)
      }
      case 'announcements.delete': {
        this.requireAdmin(clientId)
        const input = parseInput(idSchema, params)
        this.announcements.delete(input.id)
        return { ok: true as const }
      }

      // ----- Settings / system ------------------------------------------------
      case 'settings.get': {
        this.requireSession(clientId)
        return this.settings.getGlobal() satisfies GlobalSettings
      }
      case 'settings.updateGlobal': {
        this.requireAdmin(clientId)
        const input = parseInput(globalSettingsUpdateSchema, params)
        return this.settings.updateGlobal(input)
      }
      case 'maintenance.set': {
        const admin = this.requireAdmin(clientId)
        const input = parseInput(maintenanceInputSchema, params)
        const state = this.settings.setMaintenance(input, admin.user)
        this.emit('maintenance:update', state)
        return state
      }
      case 'system.openDiscord': {
        this.requireSession(clientId)
        const { discordUrl } = this.settings.getGlobal()
        if (!discordUrl) throw new AppError('VALIDATION', 'Es ist noch keine Discord-Einladung hinterlegt.')
        if (!isSafeHttpsUrl(discordUrl)) throw new AppError('VALIDATION', 'Die hinterlegte Discord-Adresse ist ungültig.')
        try {
          await this.platform.openExternal(discordUrl)
          return { ok: true }
        } catch {
          return { ok: false, message: 'Discord konnte nicht geöffnet werden. Ist Discord bzw. der Browser verfügbar?' }
        }
      }

      // ----- Data export / import --------------------------------------------
      case 'data.export': {
        const session = this.requireSession(clientId)
        const bundle = this.dataTransfer.buildExport(session.user)
        const saved = await this.platform.saveJsonFile(bundle.fileName, bundle.json)
        if (saved.canceled) return { canceled: true } satisfies DataTransferResult
        return {
          canceled: false,
          filePath: saved.filePath,
          scope: bundle.scope,
          summary: bundle.summary
        } satisfies DataTransferResult
      }
      case 'data.import': {
        this.requireAdmin(clientId)
        const opened = await this.platform.openJsonFile()
        if (opened.canceled || !opened.json) return { canceled: true } satisfies DataImportResult
        const summary = this.dataTransfer.importJson(opened.json)
        this.kickRefreshAll()
        return { canceled: false, summary: summary.summary } satisfies DataImportResult
      }
      // Server-side helpers used by the launcher backend when it talks to the community service.
      case 'data.exportBundle': {
        const session = this.requireSession(clientId)
        return this.dataTransfer.buildExport(session.user)
      }
      case 'data.importBundle': {
        this.requireAdmin(clientId)
        const input = parseInput(dataImportBundleSchema, params)
        const summary = this.dataTransfer.importJson(input.json)
        this.kickRefreshAll()
        return { canceled: false as const, summary: summary.summary }
      }

      // ----- Updates ----------------------------------------------------------
      case 'updates.check': {
        this.requireSession(clientId)
        return (await this.platform.checkForUpdates()) satisfies UpdateStatus
      }
      case 'updates.download': {
        this.requireSession(clientId)
        return (await this.platform.downloadUpdate()) satisfies UpdateStatus
      }
      case 'updates.install': {
        this.requireSession(clientId)
        return await this.platform.installUpdate()
      }

      default:
        throw new AppError('VALIDATION', 'Unbekannte Aktion.')
    }
  }

  dispose(): void {
    this.status.dispose()
    this.presence.dispose()
    this.sessions.clear()
  }
}

export function getAdminView(session: SessionInfo): UserPublic {
  return session.user
}

export { parsePreferences }
