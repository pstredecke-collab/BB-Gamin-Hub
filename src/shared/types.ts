import type { ServerTagId } from './serverTags'
import type { ServerCondition } from './serverConditions'
import type { ServerAccessMode, ServerAccessRequestStatus, ServerAccessView } from './serverAccess'

export type { ServerCondition } from './serverConditions'
export type { ServerAccessMode, ServerAccessRequestStatus, ServerAccessView } from './serverAccess'

export const GAME_IDS = ['minecraft', 'dayz', 'rust', 'ark', 'fivem'] as const
export type GameId = (typeof GAME_IDS)[number]

export const ROLES = ['admin', 'moderator', 'member'] as const
export type Role = (typeof ROLES)[number]

/** Maps stored/unknown role strings to a known role (fallback: member). */
export function normalizeRole(value: unknown): Role {
  return value === 'admin' || value === 'moderator' ? value : 'member'
}

export type ThemeId = 'crimson' | 'violet' | 'ember' | 'aurora'
export type StartView = 'dashboard' | 'servers' | 'favorites' | 'news'

export interface UserPreferences {
  theme: ThemeId
  startView: StartView
  minimizeToTray: boolean
  autostart: boolean
  startMinimized: boolean
  refreshIntervalSec: number
  glowEffects: boolean
  animations: boolean
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'crimson',
  startView: 'dashboard',
  minimizeToTray: true,
  autostart: false,
  startMinimized: false,
  refreshIntervalSec: 60,
  glowEffects: true,
  animations: true
}

export interface UserPublic {
  id: number
  username: string
  displayName: string
  role: Role
  /** True for the first account: owner and creator of the app. */
  isOwner: boolean
  avatar: string | null
  createdAt: string
}

export interface UserAdminView extends UserPublic {
  disabled: boolean
  updatedAt: string
}

export interface SessionInfo {
  user: UserPublic
  preferences: UserPreferences
}

export interface MaintenanceState {
  active: boolean
  message: string
  startedAt: string | null
  startedBy: string | null
}

export interface MaintenanceInput {
  active: boolean
  message?: string
}

export const DEFAULT_MAINTENANCE_MESSAGE =
  'Der Launcher ist gerade in Wartung. Verbindungen sind vorübergehend gesperrt – wir sind bald wieder da.'

export interface BootstrapInfo {
  version: string
  platform: NodeJS.Platform | 'web' | 'test'
  isPackaged: boolean
  isDesktop: boolean
  hasUsers: boolean
  session: SessionInfo | null
  discordUrl: string
  updateConfigured: boolean
  autostartSupported: boolean
  maintenance: MaintenanceState
  /** Address of the community service this launcher is connected to (local setting). */
  communityUrl?: string
}

export interface GameRecord {
  id: GameId
  name: string
  shortName: string
  tagline: string
  description: string
  defaultPort: number
  defaultQueryPort: number
  queryProtocol: string
  connectMechanism: string
  statusNote: string
  connectNote: string
  launchPathHint: string
  launchPath: string | null
  enabled: boolean
  accent: string
  updatedAt: string
}

export interface GameUpdateInput {
  description?: string
  defaultPort?: number
  defaultQueryPort?: number
  launchPath?: string | null
  enabled?: boolean
}

export type ServerStatusState = 'online' | 'offline' | 'unavailable'

export interface ServerStatus {
  serverId: number
  state: ServerStatusState
  players: number | null
  maxPlayers: number | null
  pingMs: number | null
  lastCheckedAt: string | null
  error: string | null
  playerNames: string[] | null
}

export function emptyStatus(serverId: number): ServerStatus {
  return {
    serverId,
    state: 'unavailable',
    players: null,
    maxPlayers: null,
    pingMs: null,
    lastCheckedAt: null,
    error: null,
    playerNames: null
  }
}

export type ServerReviewStatus = 'pending' | 'approved'

export interface ServerRecord {
  id: number
  gameId: GameId
  name: string
  host: string
  port: number
  queryPort: number
  description: string
  gameMode: string
  enabled: boolean
  favorite: boolean
  ownerId: number | null
  ownerName: string | null
  ownerUsername: string | null
  tags: ServerTagId[]
  recommendCount: number
  hasRecommended: boolean
  /** Member servers start as 'pending' until an administrator approves them. */
  reviewStatus: ServerReviewStatus
  /** Owner/admin controlled status shown next to the real live status. */
  condition: ServerCondition
  /** Optional short note shown with the status. */
  conditionNote: string
  /** Owner/admin controlled access mode: open, whitelist or password protected. */
  accessMode: ServerAccessMode
  /** Optional owner note shown together with access hints. */
  accessNote: string
  /** The signed-in member's own access request for this server, if one exists. */
  viewerAccess: ServerAccessView | null
  /** Number of pending access requests (relevant for owners and administrators). */
  pendingAccessCount: number
  createdAt: string
  updatedAt: string
}

export interface ServerAccessRequest {
  id: number
  serverId: number
  userId: number
  username: string
  displayName: string
  avatar: string | null
  requesterRole: Role
  requesterIsOwner: boolean
  reason: string
  status: ServerAccessRequestStatus
  createdAt: string
  updatedAt: string
  decidedAt: string | null
  decidedByName: string | null
}

export interface ServerWithStatus extends ServerRecord {
  status: ServerStatus
}

export interface ServerInput {
  name: string
  gameId: GameId
  host: string
  port: number
  queryPort: number
  description: string
  gameMode: string
  enabled: boolean
  /** Optional: omitted on update keeps the existing tags, omitted on create means no tags. */
  tags?: ServerTagId[]
}

export type OwnServerInput = Omit<ServerInput, 'enabled'>

export type ServerChangeAction = 'created' | 'updated' | 'deleted' | 'recommended' | 'approved' | 'rejected' | 'status'

export interface ServerChange {
  id: number
  action: ServerChangeAction
}

export type ProposalStatus = 'open' | 'accepted'

export interface ServerProposal {
  id: number
  gameId: GameId
  name: string
  host: string
  port: number
  queryPort: number
  description: string
  gameMode: string
  status: ProposalStatus
  authorId: number | null
  authorName: string
  authorUsername: string
  authorAvatar: string | null
  voteCount: number
  hasVoted: boolean
  acceptedServerId: number | null
  acceptedByName: string | null
  acceptedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ProposalInput {
  name: string
  gameId: GameId
  host: string
  port: number
  queryPort: number
  description: string
  gameMode: string
}

export interface ProposalAcceptResult {
  proposal: ServerProposal
  server: ServerWithStatus
}

export type ProposalChangeAction = 'created' | 'voted' | 'accepted' | 'deleted'

export interface ProposalChange {
  id: number
  action: ProposalChangeAction
}

export interface PresenceActivity {
  serverId: number
  gameId: GameId
  serverName: string
  host: string
  port: number
  connectedAt: string
}

/** A member who is currently online in the launcher. */
export interface PresenceEntry {
  userId: number
  username: string
  displayName: string
  avatar: string | null
  role: Role
  isOwner: boolean
  /** Server the member connected to through the launcher; null when not playing. */
  activity: PresenceActivity | null
  lookingForGroup: boolean
  lastSeenAt: string
}

export interface PresenceChange {
  at: string
}

export interface RecentConnection {
  id: number
  serverId: number | null
  serverName: string
  gameId: GameId
  host: string
  port: number
  connectedAt: string
  success: boolean
  message: string
}

export type ConnectStepKey = 'validate' | 'launch' | 'connect' | 'finish'
export type ConnectStepStatus = 'ok' | 'error' | 'info'

export interface ConnectStep {
  key: ConnectStepKey
  label: string
  status: ConnectStepStatus
  detail?: string
}

export interface ConnectResult {
  ok: boolean
  serverId: number
  address: string
  method: string
  message: string
  steps: ConnectStep[]
  copiedAddress: boolean
  hint: string | null
}

export const POST_TYPES = ['news', 'announcement', 'maintenance', 'event'] as const
export type PostType = (typeof POST_TYPES)[number]

export interface NewsPost {
  id: number
  type: PostType
  title: string
  summary: string
  body: string
  imageUrl: string | null
  eventStart: string | null
  eventEnd: string | null
  location: string | null
  pinned: boolean
  published: boolean
  authorName: string
  createdAt: string
  updatedAt: string
}

export interface NewsInput {
  type: PostType
  title: string
  summary: string
  body: string
  imageUrl: string | null
  eventStart: string | null
  eventEnd: string | null
  location: string | null
  pinned: boolean
  published: boolean
}

export type AnnouncementLevel = 'info' | 'warning' | 'maintenance' | 'update'

export interface LauncherAnnouncement {
  id: number
  title: string
  message: string
  level: AnnouncementLevel
  active: boolean
  expiresAt: string | null
  createdAt: string
  updatedAt: string
}

export interface AnnouncementInput {
  title: string
  message: string
  level: AnnouncementLevel
  active: boolean
  expiresAt: string | null
}

export interface ChatMessage {
  id: number
  userId: number | null
  authorName: string
  authorUsername: string
  authorRole: Role
  authorIsOwner: boolean
  authorAvatar: string | null
  body: string
  createdAt: string
}

export interface ChatMessagePage {
  messages: ChatMessage[]
  hasMore: boolean
}

/** Active chat sanction (timeout or permanent chat ban) of one account. */
export interface ChatSanctionState {
  userId: number
  username: string
  displayName: string
  avatar: string | null
  role: Role
  isOwner: boolean
  timeoutUntil: string | null
  timeoutReason: string
  timeoutByName: string | null
  banned: boolean
  banReason: string
  bannedByName: string | null
}

/** Own sanction status plus the member list visible to moderators/admins. */
export interface ChatModerationState {
  me: ChatSanctionState
  /** All active accounts with their sanction state; empty for regular members. */
  members: ChatSanctionState[]
}

export interface DirectMessage {
  id: number
  senderId: number
  recipientId: number
  authorName: string
  authorUsername: string
  authorRole: Role
  authorIsOwner: boolean
  authorAvatar: string | null
  body: string
  createdAt: string
  readAt: string | null
}

export interface DirectMessagePage {
  messages: DirectMessage[]
  hasMore: boolean
}

export interface DirectConversation {
  userId: number
  username: string
  displayName: string
  avatar: string | null
  role: Role
  isOwner: boolean
  lastMessage: string | null
  lastMessageAt: string | null
  lastMessageFromMe: boolean
  unreadCount: number
}

export interface DmReadEvent {
  /** Member who read the conversation. */
  readerId: number
  /** Other member of the conversation. */
  peerId: number
  readAt: string
}

export interface PushKeyResult {
  publicKey: string | null
}

export interface GlobalSettings {
  discordUrl: string
}

export interface VoiceParticipant {
  userId: number
  username: string
  displayName: string
  avatar: string | null
  role: Role
  isOwner: boolean
  muted: boolean
  joinedAt: string
}

export interface VoiceRoom {
  id: number
  name: string
  ownerId: number | null
  ownerName: string
  ownerUsername: string | null
  isPublic: boolean
  hasPassword: boolean
  maxParticipants: number
  participants: VoiceParticipant[]
  createdAt: string
  updatedAt: string
}

export type VoiceSignalType = 'offer' | 'answer' | 'candidate' | 'bye'

export interface VoiceSignalData {
  type: VoiceSignalType
  sdp?: string
  candidate?: unknown
}

export interface VoiceSignal {
  fromUserId: number
  toUserId: number
  roomId: number
  data: VoiceSignalData
}

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'unavailable'

export interface UpdateStatus {
  state: UpdateState
  message: string
  version?: string
  releaseNotes?: string
  progress?: number
}

export interface DataTransferResult {
  canceled: boolean
  filePath?: string
  scope?: 'full' | 'personal'
  summary?: string
}

export interface DataImportResult {
  canceled: boolean
  summary?: string
}

export interface DashboardStats {
  totalServers: number
  reachableServers: number
  onlinePlayers: number | null
  favorites: number
}

export interface AppErrorShape {
  code: string
  message: string
}
