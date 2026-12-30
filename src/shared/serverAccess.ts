import type { Role } from './types'

export const SERVER_ACCESS_MODES = ['open', 'whitelist', 'password'] as const
export type ServerAccessMode = (typeof SERVER_ACCESS_MODES)[number]

export type ServerAccessTone = 'default' | 'success' | 'warning' | 'danger' | 'muted' | 'violet' | 'info' | 'accent'

export interface ServerAccessMeta {
  id: ServerAccessMode
  label: string
  description: string
  /** Short hint shown to members who cannot join directly. */
  hint: string
  tone: ServerAccessTone
  requiresApproval: boolean
}

export const SERVER_ACCESS_NOTE_MAX = 160
export const SERVER_ACCESS_REASON_MAX = 300

export const SERVER_ACCESS_META: Record<ServerAccessMode, ServerAccessMeta> = {
  open: {
    id: 'open',
    label: 'Offen',
    description: 'Jeder kann direkt verbinden – ohne Anfrage.',
    hint: '',
    tone: 'success',
    requiresApproval: false
  },
  whitelist: {
    id: 'whitelist',
    label: 'Whitelist',
    description: 'Nur freigegebene Mitglieder können verbinden. Jeder andere stellt eine Anfrage mit Begründung.',
    hint: 'Nur freigegebene Mitglieder können verbinden – stelle eine Anfrage mit Begründung.',
    tone: 'info',
    requiresApproval: true
  },
  password: {
    id: 'password',
    label: 'Passwortgeschützt',
    description: 'Zugang nur nach angenommener Anfrage. Das Passwort teilt der Eigentümer nach der Annahme mit.',
    hint: 'Zugang nur nach Annahme deiner Anfrage – das Passwort teilt dir der Eigentümer danach mit.',
    tone: 'warning',
    requiresApproval: true
  }
}

export function normalizeServerAccessMode(value: unknown): ServerAccessMode {
  return typeof value === 'string' && (SERVER_ACCESS_MODES as readonly string[]).includes(value)
    ? (value as ServerAccessMode)
    : 'open'
}

export const SERVER_ACCESS_REQUEST_STATUSES = ['pending', 'accepted', 'rejected'] as const
export type ServerAccessRequestStatus = (typeof SERVER_ACCESS_REQUEST_STATUSES)[number]

export function normalizeAccessRequestStatus(value: unknown): ServerAccessRequestStatus {
  return typeof value === 'string' && (SERVER_ACCESS_REQUEST_STATUSES as readonly string[]).includes(value)
    ? (value as ServerAccessRequestStatus)
    : 'pending'
}

export const SERVER_ACCESS_REQUEST_STATUS_META: Record<ServerAccessRequestStatus, { label: string; tone: ServerAccessTone }> = {
  pending: { label: 'In Bearbeitung', tone: 'warning' },
  accepted: { label: 'Angenommen', tone: 'success' },
  rejected: { label: 'Abgelehnt', tone: 'danger' }
}

/** The signed-in member's own request state for a server. */
export interface ServerAccessView {
  status: ServerAccessRequestStatus
  reason: string
  decidedAt: string | null
  decidedByName: string | null
}

export type ServerAccessOutcome = 'open' | 'bypass' | 'accepted' | 'pending' | 'rejected' | 'request'

export interface ServerAccessSubject {
  accessMode: ServerAccessMode
  ownerId: number | null
  viewerAccess: ServerAccessView | null
}

export interface ServerAccessViewer {
  id: number
  role: Role
}

/**
 * Decides how the current viewer may access a server:
 * - open: everyone can connect.
 * - bypass: owner and administrators can always connect and manage access.
 * - accepted: a request was accepted, connecting is allowed.
 * - pending/rejected/request: connecting is blocked; the member needs to request access.
 */
export function getServerAccessOutcome(server: ServerAccessSubject, viewer: ServerAccessViewer | null): ServerAccessOutcome {
  const mode = normalizeServerAccessMode(server.accessMode)
  if (mode === 'open') return 'open'
  if (!viewer) return 'request'
  if (viewer.role === 'admin' || (server.ownerId !== null && server.ownerId === viewer.id)) return 'bypass'
  const status = server.viewerAccess?.status ?? null
  if (status === 'accepted') return 'accepted'
  if (status === 'pending') return 'pending'
  if (status === 'rejected') return 'rejected'
  return 'request'
}

export function serverAccessAllowedToConnect(outcome: ServerAccessOutcome): boolean {
  return outcome === 'open' || outcome === 'bypass' || outcome === 'accepted'
}

export function serverAccessNeedsRequest(outcome: ServerAccessOutcome): boolean {
  return !serverAccessAllowedToConnect(outcome)
}

/** Label of the primary connect/request button. Null when the member can connect directly. */
export function serverAccessPrimaryLabel(outcome: ServerAccessOutcome): string | null {
  if (outcome === 'request') return 'Anfrage stellen'
  if (outcome === 'pending') return 'Anfrage läuft'
  if (outcome === 'rejected') return 'Erneut anfragen'
  return null
}

export function serverAccessBlockedMessage(outcome: ServerAccessOutcome, mode: ServerAccessMode): string | null {
  if (outcome === 'pending') return 'Deine Anfrage wartet noch auf die Antwort des Server-Eigentümers.'
  if (outcome === 'rejected') return 'Deine Anfrage wurde abgelehnt. Du kannst eine neue Anfrage mit Begründung stellen.'
  if (outcome === 'request') {
    return normalizeServerAccessMode(mode) === 'password'
      ? 'Dieser Server ist passwortgeschützt. Stelle zuerst eine Anfrage – nach der Annahme bekommst du den Zugang vom Eigentümer.'
      : 'Dieser Server ist nur für freigegebene Mitglieder (Whitelist) zugänglich. Stelle zuerst eine Anfrage mit Begründung.'
  }
  return null
}

/**
 * Hint shown on server cards and details when joining is restricted or not directly possible.
 * Always includes the server address so members can see where the server is.
 */
export function serverAccessHint(
  outcome: ServerAccessOutcome,
  mode: ServerAccessMode,
  note: string,
  address: string
): string | null {
  const normalized = normalizeServerAccessMode(mode)
  const trimmedNote = note.trim()
  const noteSuffix = trimmedNote ? ` Hinweis des Eigentümers: ${trimmedNote}` : ''
  if (outcome === 'open') return null
  if (outcome === 'bypass') return trimmedNote ? `Hinweis des Eigentümers: ${trimmedNote}` : null
  if (outcome === 'accepted') return `Zugelassen. Adresse: ${address}. Du kannst jetzt verbinden.${noteSuffix}`
  if (outcome === 'pending') return `Anfrage läuft. Adresse: ${address}. Du kannst verbinden, sobald der Eigentümer annimmt.${noteSuffix}`
  if (outcome === 'rejected') {
    return `Anfrage abgelehnt. Adresse: ${address}. Du kannst eine neue Anfrage mit Begründung stellen.${noteSuffix}`
  }
  return `Kein direkter Beitritt möglich. Adresse: ${address}. ${SERVER_ACCESS_META[normalized].hint}${noteSuffix}`
}
