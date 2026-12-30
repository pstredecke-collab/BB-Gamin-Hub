import type {
  AnnouncementInput,
  BootstrapInfo,
  ChatMessage,
  ChatMessagePage,
  ChatModerationState,
  ChatSanctionState,
  ConnectResult,
  DirectConversation,
  DirectMessage,
  DirectMessagePage,
  DmReadEvent,
  DataImportResult,
  DataTransferResult,
  GameId,
  GameRecord,
  GameUpdateInput,
  GlobalSettings,
  LauncherAnnouncement,
  MaintenanceInput,
  MaintenanceState,
  NewsInput,
  NewsPost,
  OwnServerInput,
  PresenceChange,
  PresenceEntry,
  ProposalAcceptResult,
  ProposalChange,
  ProposalInput,
  PushKeyResult,
  RecentConnection,
  Role,
  ServerAccessRequest,
  ServerChange,
  ServerCondition,
  ServerInput,
  ServerProposal,
  ServerStatus,
  ServerWithStatus,
  SessionInfo,
  UpdateStatus,
  UserAdminView,
  UserPreferences,
  VoiceRoom,
  VoiceSignal,
  VoiceSignalData
} from './types'
import type { ServerAccessMode } from './serverAccess'

export interface ApiMap {
  'app.bootstrap': { params: undefined; result: BootstrapInfo }

  'auth.setupAdmin': { params: { username: string; displayName: string; password: string }; result: SessionInfo }
  'auth.register': { params: { username: string; displayName: string; password: string }; result: SessionInfo }
  'auth.login': { params: { username: string; password: string }; result: SessionInfo }
  'auth.logout': { params: undefined; result: { ok: true } }
  'auth.me': { params: undefined; result: SessionInfo | null }
  'auth.updateProfile': {
    params: { displayName?: string; avatar?: string | null; preferences?: Partial<UserPreferences> }
    result: SessionInfo
  }
  'auth.changePassword': { params: { currentPassword: string; newPassword: string }; result: { ok: true } }

  'users.list': { params: undefined; result: UserAdminView[] }
  'users.create': {
    params: { username: string; displayName: string; password: string; role: Role }
    result: UserAdminView
  }
  'users.update': {
    params: { id: number; displayName?: string; role?: Role; disabled?: boolean }
    result: UserAdminView
  }
  'users.resetPassword': { params: { id: number; newPassword: string }; result: { ok: true } }

  'games.list': { params: undefined; result: GameRecord[] }
  'games.update': { params: { id: GameId; input: GameUpdateInput }; result: GameRecord }

  'servers.list': { params: undefined; result: ServerWithStatus[] }
  'servers.create': { params: ServerInput; result: ServerWithStatus }
  'servers.createOwn': { params: OwnServerInput; result: ServerWithStatus }
  'servers.update': { params: { id: number; input: ServerInput }; result: ServerWithStatus }
  'servers.setStatus': { params: { id: number; condition: ServerCondition; note?: string }; result: ServerWithStatus }
  'servers.delete': { params: { id: number }; result: { ok: true } }
  'servers.setFavorite': { params: { id: number; favorite: boolean }; result: { ok: true; favorite: boolean } }
  'servers.refreshStatus': { params: { id: number }; result: ServerStatus }
  'servers.refreshAll': { params: undefined; result: ServerStatus[] }
  'servers.copyAddress': { params: { id: number }; result: { address: string } }
  'servers.setRecommendation': { params: { id: number; recommended: boolean }; result: { ok: true; recommended: boolean } }
  'servers.approve': { params: { id: number }; result: ServerWithStatus }
  'servers.reject': { params: { id: number }; result: { ok: true } }
  'servers.setAccess': { params: { id: number; mode: ServerAccessMode; note?: string }; result: ServerWithStatus }
  'servers.accessRequests': { params: { serverId: number }; result: ServerAccessRequest[] }
  'servers.requestAccess': { params: { id: number; reason?: string }; result: ServerAccessRequest }
  'servers.cancelAccessRequest': { params: { serverId: number }; result: { ok: true } }
  'servers.decideAccess': { params: { id: number; decision: 'accepted' | 'rejected' }; result: ServerAccessRequest }
  'servers.revokeAccess': { params: { id: number }; result: ServerAccessRequest }

  'proposals.list': { params: undefined; result: ServerProposal[] }
  'proposals.create': { params: ProposalInput; result: ServerProposal }
  'proposals.vote': { params: { id: number; vote: boolean }; result: ServerProposal }
  'proposals.accept': { params: { id: number }; result: ProposalAcceptResult }
  'proposals.delete': { params: { id: number }; result: { ok: true } }

  'connect.server': { params: { id: number }; result: ConnectResult }
  'connections.recent': { params: undefined; result: RecentConnection[] }

  'presence.list': { params: undefined; result: PresenceEntry[] }
  'presence.heartbeat': { params: undefined; result: { ok: true } }
  'presence.setActivity': { params: { serverId: number | null }; result: { ok: true } }
  'presence.setLookingForGroup': { params: { enabled: boolean }; result: PresenceEntry[] }

  'voice.list': { params: undefined; result: VoiceRoom[] }
  'voice.create': { params: { name: string; isPublic: boolean; password?: string }; result: VoiceRoom }
  'voice.update': { params: { id: number; name: string; isPublic: boolean; password?: string }; result: VoiceRoom }
  'voice.delete': { params: { id: number }; result: { ok: true } }
  'voice.join': { params: { id: number; password?: string }; result: VoiceRoom }
  'voice.leave': { params: undefined; result: { ok: true } }
  'voice.setMuted': { params: { muted: boolean }; result: { ok: true } }
  'voice.signal': { params: { toUserId: number; data: VoiceSignalData }; result: { ok: true } }

  'chat.list': { params: { beforeId?: number; limit?: number } | undefined; result: ChatMessagePage }
  'chat.send': { params: { body: string }; result: ChatMessage }
  'chat.delete': { params: { id: number }; result: { ok: true } }
  'chat.moderation': { params: undefined; result: ChatModerationState }
  'chat.timeout': {
    params: { userId: number; durationMinutes: number; reason?: string }
    result: ChatSanctionState
  }
  'chat.clearTimeout': { params: { userId: number }; result: ChatSanctionState }
  'chat.ban': { params: { userId: number; reason?: string }; result: ChatSanctionState }
  'chat.unban': { params: { userId: number }; result: ChatSanctionState }

  'dm.conversations': { params: undefined; result: DirectConversation[] }
  'dm.list': { params: { peerId: number; beforeId?: number; limit?: number }; result: DirectMessagePage }
  'dm.send': { params: { recipientId: number; body: string }; result: DirectMessage }
  'dm.markRead': { params: { peerId: number }; result: { ok: true; changed: number } }

  'push.getKey': { params: undefined; result: PushKeyResult }
  'push.subscribe': {
    params: { endpoint: string; keys: { p256dh: string; auth: string } }
    result: { ok: true }
  }
  'push.unsubscribe': { params: { endpoint: string }; result: { ok: true } }

  'news.list': { params: { includeDrafts?: boolean } | undefined; result: NewsPost[] }
  'news.create': { params: NewsInput; result: NewsPost }
  'news.update': { params: { id: number; input: NewsInput }; result: NewsPost }
  'news.delete': { params: { id: number }; result: { ok: true } }

  'announcements.list': { params: { includeInactive?: boolean } | undefined; result: LauncherAnnouncement[] }
  'announcements.create': { params: AnnouncementInput; result: LauncherAnnouncement }
  'announcements.update': { params: { id: number; input: AnnouncementInput }; result: LauncherAnnouncement }
  'announcements.delete': { params: { id: number }; result: { ok: true } }

  'settings.get': { params: undefined; result: GlobalSettings }
  'settings.updateGlobal': { params: { discordUrl: string }; result: GlobalSettings }
  'maintenance.set': { params: MaintenanceInput; result: MaintenanceState }
  'system.openDiscord': { params: undefined; result: { ok: boolean; message?: string } }
  'system.getCommunityUrl': { params: undefined; result: { url: string } }
  'system.setCommunityUrl': { params: { url: string }; result: { url: string } }

  'data.export': { params: undefined; result: DataTransferResult }
  'data.import': { params: undefined; result: DataImportResult }

  'updates.check': { params: undefined; result: UpdateStatus }
  'updates.download': { params: undefined; result: UpdateStatus }
  'updates.install': { params: undefined; result: { ok: boolean } }
}

export type ApiMethod = keyof ApiMap
export type ApiParams<K extends ApiMethod> = ApiMap[K]['params']
export type ApiResult<K extends ApiMethod> = ApiMap[K]['result']

export const API_METHODS: readonly ApiMethod[] = [
  'app.bootstrap',
  'auth.setupAdmin',
  'auth.register',
  'auth.login',
  'auth.logout',
  'auth.me',
  'auth.updateProfile',
  'auth.changePassword',
  'users.list',
  'users.create',
  'users.update',
  'users.resetPassword',
  'games.list',
  'games.update',
  'servers.list',
  'servers.create',
  'servers.createOwn',
  'servers.update',
  'servers.setStatus',
  'servers.delete',
  'servers.setFavorite',
  'servers.refreshStatus',
  'servers.refreshAll',
  'servers.copyAddress',
  'servers.setRecommendation',
  'servers.approve',
  'servers.reject',
  'servers.setAccess',
  'servers.accessRequests',
  'servers.requestAccess',
  'servers.cancelAccessRequest',
  'servers.decideAccess',
  'servers.revokeAccess',
  'proposals.list',
  'proposals.create',
  'proposals.vote',
  'proposals.accept',
  'proposals.delete',
  'connect.server',
  'connections.recent',
  'presence.list',
  'presence.heartbeat',
  'presence.setActivity',
  'presence.setLookingForGroup',
  'voice.list',
  'voice.create',
  'voice.update',
  'voice.delete',
  'voice.join',
  'voice.leave',
  'voice.setMuted',
  'voice.signal',
  'chat.list',
  'chat.send',
  'chat.delete',
  'chat.moderation',
  'chat.timeout',
  'chat.clearTimeout',
  'chat.ban',
  'chat.unban',
  'dm.conversations',
  'dm.list',
  'dm.send',
  'dm.markRead',
  'push.getKey',
  'push.subscribe',
  'push.unsubscribe',
  'news.list',
  'news.create',
  'news.update',
  'news.delete',
  'announcements.list',
  'announcements.create',
  'announcements.update',
  'announcements.delete',
  'settings.get',
  'settings.updateGlobal',
  'maintenance.set',
  'system.openDiscord',
  'system.getCommunityUrl',
  'system.setCommunityUrl',
  'data.export',
  'data.import',
  'updates.check',
  'updates.download',
  'updates.install'
] as const

export interface AppEventMap {
  'status:update': ServerStatus
  'update:status': UpdateStatus
  'chat:message': ChatMessage
  'chat:delete': { id: number }
  'chat:moderation': { userId: number }
  'dm:message': DirectMessage
  'dm:read': DmReadEvent
  'maintenance:update': MaintenanceState
  'proposals:changed': ProposalChange
  'servers:changed': ServerChange
  'servers:access': { serverId: number }
  'presence:changed': PresenceChange
  'voice:rooms': { roomId: number | null }
  'voice:signal': VoiceSignal
}

export type AppEventName = keyof AppEventMap

export const APP_EVENTS: readonly AppEventName[] = [
  'status:update',
  'update:status',
  'chat:message',
  'chat:delete',
  'chat:moderation',
  'dm:message',
  'dm:read',
  'maintenance:update',
  'proposals:changed',
  'servers:changed',
  'servers:access',
  'presence:changed',
  'voice:rooms',
  'voice:signal'
] as const

/**
 * Methods that need the local launcher (game launch, file dialogs, updater, service address)
 * and are therefore never offered by the central community service.
 */
export const COMMUNITY_EXCLUDED_METHODS: readonly ApiMethod[] = [
  'connect.server',
  'servers.copyAddress',
  'system.openDiscord',
  'system.getCommunityUrl',
  'system.setCommunityUrl',
  'updates.check',
  'updates.download',
  'updates.install',
  'data.export',
  'data.import'
]

/** Extra methods that only the launcher backend calls on the community service. */
export const COMMUNITY_EXTRA_METHODS = ['connections.log', 'data.exportBundle', 'data.importBundle'] as const
export type CommunityExtraMethod = (typeof COMMUNITY_EXTRA_METHODS)[number]

/** Complete allowlist of the community service HTTP endpoint. */
export const COMMUNITY_SERVER_METHODS: readonly string[] = [
  ...API_METHODS.filter((method) => !COMMUNITY_EXCLUDED_METHODS.includes(method)),
  ...COMMUNITY_EXTRA_METHODS
]

export interface BridgeError {
  code: string
  message: string
}

export type BridgeEnvelope<T = unknown> = { ok: true; result: T } | { ok: false; error: BridgeError }

export interface DesktopBridge {
  isDesktop: true
  invoke<K extends ApiMethod>(method: K, params?: ApiParams<K>): Promise<ApiResult<K>>
  on<K extends AppEventName>(event: K, listener: (payload: AppEventMap[K]) => void): () => void
}

export const IPC_INVOKE_CHANNEL = 'beerenbande:invoke'
export const IPC_EVENT_CHANNEL = 'beerenbande:event'
