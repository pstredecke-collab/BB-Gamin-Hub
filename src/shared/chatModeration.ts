import type { Role } from './types'

export interface ChatTimeoutOption {
  minutes: number
  label: string
}

/** Preset durations offered in the moderation dialog. */
export const CHAT_TIMEOUT_OPTIONS: readonly ChatTimeoutOption[] = [
  { minutes: 5, label: '5 Minuten' },
  { minutes: 15, label: '15 Minuten' },
  { minutes: 60, label: '1 Stunde' },
  { minutes: 480, label: '8 Stunden' },
  { minutes: 1440, label: '1 Tag' },
  { minutes: 10080, label: '7 Tage' }
]

export const CHAT_TIMEOUT_MAX_MINUTES = 43200 // 30 Tage
export const CHAT_SANCTION_REASON_MAX = 120

export interface ChatModerationActor {
  role: Role
  isOwner: boolean
}

export function isChatModerator(role: Role): boolean {
  return role === 'admin' || role === 'moderator'
}

/** Higher rank may moderate lower ranks. The owner outranks every admin. */
export function roleRank(role: Role, isOwner: boolean): number {
  if (isOwner) return 4
  if (role === 'admin') return 3
  if (role === 'moderator') return 2
  return 1
}

/** Moderators may timeout members; admins may timeout moderators and members. */
export function canTimeoutChatUser(actor: ChatModerationActor, target: ChatModerationActor): boolean {
  return isChatModerator(actor.role) && roleRank(actor.role, actor.isOwner) > roleRank(target.role, target.isOwner)
}

/** Only admins may ban; the owner may also ban admins, admins may ban moderators and members. */
export function canBanChatUser(actor: ChatModerationActor, target: ChatModerationActor): boolean {
  return actor.role === 'admin' && roleRank(actor.role, actor.isOwner) > roleRank(target.role, target.isOwner)
}

export function isChatTimeoutActive(timeoutUntil: string | null, nowMs = Date.now()): boolean {
  if (!timeoutUntil) return false
  const until = Date.parse(timeoutUntil)
  return Number.isFinite(until) && until > nowMs
}

export function chatTimeoutLabel(minutes: number): string {
  const preset = CHAT_TIMEOUT_OPTIONS.find((option) => option.minutes === minutes)
  if (preset) return preset.label
  if (minutes % 1440 === 0) return `${minutes / 1440} ${minutes === 1440 ? 'Tag' : 'Tage'}`
  if (minutes % 60 === 0) return `${minutes / 60} ${minutes === 60 ? 'Stunde' : 'Stunden'}`
  return `${minutes} ${minutes === 1 ? 'Minute' : 'Minuten'}`
}

/** Short local date/time label used in chat and moderation notices. */
export function formatSanctionTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}
