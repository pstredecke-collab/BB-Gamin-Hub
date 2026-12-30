import { GAME_META } from '@shared/games'
import type {
  AnnouncementLevel,
  GameId,
  LauncherAnnouncement,
  NewsPost,
  PostType,
  Role,
  ServerStatus,
  ServerWithStatus
} from '@shared/types'

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function formatAddress(host: string, port: number): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`
}

export function gameName(gameId: GameId): string {
  return GAME_META[gameId]?.name ?? gameId
}

export function gameShortName(gameId: GameId): string {
  return GAME_META[gameId]?.shortName ?? ''
}

const numberFormat = new Intl.NumberFormat('de-DE')

export function formatNumber(value: number): string {
  return numberFormat.format(value)
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '–'
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '–'
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' }).format(date)
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '–'
  return new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'short' }).format(date)
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '–'
  return new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' }).format(date)
}

export function formatEventRange(start: string | null, end: string | null): string {
  if (!start) return 'Termin folgt'
  const startDate = new Date(start)
  const endDate = end ? new Date(end) : null
  const sameDay =
    endDate &&
    startDate.toDateString() === endDate.toDateString()
  if (!endDate) return `${formatDateTime(start)} Uhr`
  if (sameDay) return `${formatDateTime(start)} – ${formatTime(end)} Uhr`
  return `${formatDateTime(start)} – ${formatDateTime(end)} Uhr`
}

export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'noch nie'
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return '–'
  const diff = Math.round((now - time) / 1000)
  const future = diff < 0
  const abs = Math.abs(diff)
  if (abs < 10) return 'gerade eben'
  if (abs < 60) return future ? `in ${abs} Sek.` : `vor ${abs} Sek.`
  const minutes = Math.round(abs / 60)
  if (minutes < 60) return future ? `in ${minutes} Min.` : `vor ${minutes} Min.`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return future ? `in ${hours} Std.` : `vor ${hours} Std.`
  const days = Math.round(hours / 24)
  if (days < 31) return future ? `in ${days} Tg.` : `vor ${days} Tg.`
  return formatDate(iso)
}

export type StatusKey = 'online' | 'offline' | 'unavailable' | 'disabled' | 'maintenance'

export interface StatusView {
  key: StatusKey
  label: string
  detail: string
  tone: 'success' | 'danger' | 'warning' | 'muted'
}

export function getStatusView(server: ServerWithStatus, gameEnabled: boolean, maintenanceActive = false): StatusView {
  if (maintenanceActive) {
    return {
      key: 'maintenance',
      label: 'Wartung',
      detail: 'Wegen Wartungsarbeiten sind Verbindungen vorübergehend gesperrt.',
      tone: 'danger'
    }
  }
  if (!server.enabled) {
    return { key: 'disabled', label: 'Deaktiviert', detail: 'Dieser Server ist deaktiviert.', tone: 'muted' }
  }
  if (!gameEnabled) {
    return { key: 'disabled', label: 'Spiel deaktiviert', detail: 'Das zugehörige Spiel ist deaktiviert.', tone: 'muted' }
  }
  const status = server.status
  if (status.state === 'online') {
    return { key: 'online', label: 'Online', detail: 'Server antwortet auf Statusabfragen.', tone: 'success' }
  }
  if (status.state === 'offline') {
    return { key: 'offline', label: 'Offline', detail: status.error ?? 'Server ist nicht erreichbar.', tone: 'danger' }
  }
  if (!status.lastCheckedAt) {
    return { key: 'unavailable', label: 'Status nicht verfügbar', detail: 'Noch nicht geprüft.', tone: 'warning' }
  }
  return {
    key: 'unavailable',
    label: 'Status nicht verfügbar',
    detail: status.error ?? 'Statusabfrage nicht möglich.',
    tone: 'warning'
  }
}

export function formatPlayers(server: ServerWithStatus): string {
  const status = server.status
  if (status.state !== 'online') return '–'
  if (status.players === null || status.maxPlayers === null) return '–'
  return `${formatNumber(status.players)} / ${formatNumber(status.maxPlayers)}`
}

export function formatPing(status: ServerStatus): string {
  if (status.state !== 'online' || status.pingMs === null) return '–'
  return `${status.pingMs} ms`
}

export function playerPercent(server: ServerWithStatus): number {
  const { players, maxPlayers, state } = server.status
  if (state !== 'online' || players === null || maxPlayers === null || maxPlayers <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((players / maxPlayers) * 100)))
}

export function initials(name: string): string {
  const cleaned = name.trim().replace(/^@/, '')
  if (!cleaned) return '?'
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return cleaned.slice(0, 2).toUpperCase()
}

export function toDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromDateTimeLocal(value: string): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export interface PostTypeMeta {
  label: string
  short: string
}

export function postTypeMeta(type: PostType): PostTypeMeta {
  switch (type) {
    case 'announcement':
      return { label: 'Ankündigung', short: 'Ankündigung' }
    case 'maintenance':
      return { label: 'Wartung', short: 'Wartung' }
    case 'event':
      return { label: 'Event', short: 'Event' }
    default:
      return { label: 'Community-News', short: 'News' }
  }
}

export function isEventUpcoming(post: NewsPost, now = Date.now()): boolean {
  if (post.type !== 'event' || !post.eventStart) return false
  const end = post.eventEnd ? new Date(post.eventEnd).getTime() : new Date(post.eventStart).getTime() + 2 * 60 * 60 * 1000
  return end >= now
}

export function eventStatusLabel(post: NewsPost, now = Date.now()): { label: string; tone: 'violet' | 'muted' } {
  if (!post.eventStart) return { label: 'Termin folgt', tone: 'violet' }
  const start = new Date(post.eventStart).getTime()
  const end = post.eventEnd ? new Date(post.eventEnd).getTime() : start + 2 * 60 * 60 * 1000
  if (now < start) return { label: 'Bevorstehend', tone: 'violet' }
  if (now <= end) return { label: 'Läuft gerade', tone: 'violet' }
  return { label: 'Vorbei', tone: 'muted' }
}

export function announcementTone(level: AnnouncementLevel): 'info' | 'warning' | 'danger' | 'violet' {
  switch (level) {
    case 'warning':
      return 'warning'
    case 'maintenance':
      return 'danger'
    case 'update':
      return 'violet'
    default:
      return 'info'
  }
}

export function announcementLevelLabel(level: AnnouncementLevel): string {
  switch (level) {
    case 'warning':
      return 'Wichtig'
    case 'maintenance':
      return 'Wartung'
    case 'update':
      return 'Update'
    default:
      return 'Info'
  }
}

export function isAnnouncementExpired(item: LauncherAnnouncement, now = Date.now()): boolean {
  return Boolean(item.expiresAt && new Date(item.expiresAt).getTime() <= now)
}

export function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural
}

export function roleLabel(role: Role, isOwner = false): string {
  if (isOwner) return 'Inhaber'
  if (role === 'admin') return 'Administrator'
  if (role === 'moderator') return 'Moderator'
  return 'Mitglied'
}
