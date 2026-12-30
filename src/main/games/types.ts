import { isIP } from 'node:net'
import { formatAddress, resolveHost, type ResolvedHost } from '../utils/network'
export type { ResolvedHost }
import type { GameRecord, ServerRecord } from '@shared/types'

export type ProbeState = 'offline' | 'unavailable'

/** Error that maps a failed live query to "Offline" or "Status nicht verfügbar". */
export class StatusProbeError extends Error {
  readonly state: ProbeState
  readonly code: string | undefined

  constructor(state: ProbeState, message: string, code?: string) {
    super(message)
    this.name = 'StatusProbeError'
    this.state = state
    this.code = code
  }
}

export function mapNetworkError(error: unknown): StatusProbeError {
  if (error instanceof StatusProbeError) return error
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? ''
  if (code === 'ECONNREFUSED') {
    return new StatusProbeError('offline', 'Verbindung abgelehnt – der Server ist nicht erreichbar.', code)
  }
  if (code === 'ENOTFOUND' || code === 'EAI_NONAME') {
    return new StatusProbeError('offline', 'Hostname konnte nicht aufgelöst werden.', code)
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'EHOSTDOWN') {
    return new StatusProbeError('offline', 'Server ist nicht erreichbar.', code)
  }
  if (code === 'ECONNRESET' || code === 'EPIPE') {
    return new StatusProbeError('offline', 'Verbindung wurde vom Server getrennt.', code)
  }
  if (code === 'ETIMEDOUT') {
    return new StatusProbeError('unavailable', 'Zeitüberschreitung bei der Statusabfrage.', code)
  }
  return new StatusProbeError('unavailable', 'Statusabfrage fehlgeschlagen.', code || undefined)
}

export async function probeResolveHost(host: string, timeoutMs: number): Promise<ResolvedHost> {
  try {
    return await resolveHost(host, timeoutMs)
  } catch (error) {
    throw mapNetworkError(error)
  }
}

export function safeProbeMessage(error: unknown, fallback = 'Statusabfrage fehlgeschlagen.'): StatusProbeError {
  if (error instanceof StatusProbeError) return error
  const mapped = mapNetworkError(error)
  if (mapped.message === 'Statusabfrage fehlgeschlagen.') {
    return new StatusProbeError(mapped.state, fallback, mapped.code)
  }
  return mapped
}

export interface ProbeResult {
  state: 'online'
  players: number | null
  maxPlayers: number | null
  pingMs: number | null
  playerNames: string[] | null
  detail?: string | null
}

export interface ProbeOptions {
  timeoutMs?: number
  includePlayers?: boolean
}

/** A game adapter bundles everything game-specific in one module. */
export interface GameAdapter {
  readonly gameId: GameRecord['id']
  /** Live status query using the game's native protocol. */
  queryStatus(host: string, queryPort: number, options?: ProbeOptions): Promise<ProbeResult>
  /** Builds the connect steps for a server. URIs and spawn actions are validated by the caller. */
  buildConnectPlan(input: { server: ServerRecord; game: GameRecord }): ConnectPlan
}

export type ConnectAction =
  | { type: 'clipboard'; text: string }
  | { type: 'open-uri'; uri: string }
  | { type: 'spawn'; executable: string; args: string[] }

export interface ConnectPlan {
  method: string
  /** Short feedback message after success. */
  message: string
  actions: ConnectAction[]
  /** Optional manual fallback for the user. */
  manualHint?: string
}

export function serverAddress(server: Pick<ServerRecord, 'host' | 'port'>): string {
  return formatAddress(server.host, server.port)
}

export function isIpHost(host: string): boolean {
  return isIP(host) !== 0
}
