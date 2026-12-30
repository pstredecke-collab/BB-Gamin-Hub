import net from 'node:net'
import { resolveMinecraftSrv } from '../utils/network'
import { StatusProbeError, mapNetworkError, probeResolveHost, type ProbeOptions, type ProbeResult } from '../games/types'

const DEFAULT_PORT = 25565
const MAX_PACKET_LENGTH = 2 * 1024 * 1024
const PROTOCOL_VERSION = 47 // Status handshakes are version-agnostic; 47 is widely accepted.

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = []
  let remaining = value >>> 0
  do {
    let byte = remaining & 0x7f
    remaining >>>= 7
    if (remaining !== 0) byte |= 0x80
    bytes.push(byte)
  } while (remaining !== 0)
  return Buffer.from(bytes)
}

function tryReadVarInt(buffer: Buffer, offset: number): { value: number; size: number } | null {
  let result = 0
  let size = 0
  let byte: number
  do {
    if (offset + size >= buffer.length) return null
    byte = buffer[offset + size]
    result += (byte & 0x7f) * 2 ** (7 * size)
    size += 1
    if (size > 5) throw new StatusProbeError('unavailable', 'Ungültige Antwort des Servers (VarInt zu lang).')
  } while ((byte & 0x80) !== 0)
  return { value: result, size }
}

function encodeString(value: string): Buffer {
  const data = Buffer.from(value, 'utf8')
  return Buffer.concat([encodeVarInt(data.length), data])
}

function buildHandshake(originalHost: string, originalPort: number): Buffer {
  const portBuffer = Buffer.alloc(2)
  portBuffer.writeUInt16BE(originalPort, 0)
  const body = Buffer.concat([
    encodeVarInt(0x00),
    encodeVarInt(PROTOCOL_VERSION),
    encodeString(originalHost),
    portBuffer,
    encodeVarInt(1) // next state: status
  ])
  return Buffer.concat([encodeVarInt(body.length), body])
}

function flattenMotd(description: unknown): string | null {
  if (typeof description === 'string') return stripFormatting(description).trim() || null
  if (description && typeof description === 'object') {
    const parts: string[] = []
    const visit = (node: unknown, depth: number): void => {
      if (depth > 6 || parts.length > 80) return
      if (typeof node === 'string') {
        parts.push(node)
        return
      }
      if (Array.isArray(node)) {
        for (const child of node) visit(child, depth + 1)
        return
      }
      if (node && typeof node === 'object') {
        const record = node as Record<string, unknown>
        if (typeof record.text === 'string') parts.push(record.text)
        if (Array.isArray(record.extra)) visit(record.extra, depth + 1)
      }
    }
    visit(description, 0)
    const text = stripFormatting(parts.join('')).trim()
    return text || null
  }
  return null
}

function stripFormatting(value: string): string {
  // Remove legacy section-sign formatting codes.
  return value.replace(/§[0-9a-fk-or]/gi, '')
}

interface RawMinecraftStatus {
  players?: { online?: unknown; max?: unknown; sample?: unknown }
  version?: { name?: unknown }
  description?: unknown
}

function parseStatusJson(json: string): ProbeResult {
  let parsed: RawMinecraftStatus
  try {
    parsed = JSON.parse(json) as RawMinecraftStatus
  } catch {
    throw new StatusProbeError('unavailable', 'Server hat keine gültige Statusantwort geliefert.')
  }
  const online = parsed.players?.online
  const max = parsed.players?.max
  if (typeof online !== 'number' || !Number.isFinite(online) || online < 0) {
    throw new StatusProbeError('unavailable', 'Statusantwort enthält keine gültige Spielerzahl.')
  }
  if (typeof max !== 'number' || !Number.isFinite(max) || max < 0) {
    throw new StatusProbeError('unavailable', 'Statusantwort enthält keine gültige maximale Spielerzahl.')
  }

  let playerNames: string[] | null = null
  const sample = parsed.players?.sample
  if (Array.isArray(sample) && sample.length > 0) {
    playerNames = sample
      .map((entry) => {
        if (entry && typeof entry === 'object' && typeof (entry as { name?: unknown }).name === 'string') {
          return stripFormatting((entry as { name: string }).name).trim().slice(0, 48)
        }
        return ''
      })
      .filter((name) => name.length > 0)
      .slice(0, 100)
    if (playerNames.length === 0) playerNames = null
  } else if (online === 0) {
    playerNames = []
  }

  return {
    state: 'online',
    players: Math.round(online),
    maxPlayers: Math.round(max),
    pingMs: null,
    playerNames,
    detail: flattenMotd(parsed.description)
  }
}

/**
 * Queries a Minecraft Java server using the Server List Ping protocol.
 * Supports DNS SRV records for the default port, like the vanilla client.
 */
export async function queryMinecraftStatus(host: string, port: number, options: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 4500
  let targetHost = host
  let targetPort = port

  if (port === DEFAULT_PORT) {
    const srv = await resolveMinecraftSrv(host)
    if (srv && srv.port !== DEFAULT_PORT) {
      targetHost = srv.host
      targetPort = srv.port
    }
  }

  // Resolve first so DNS failures are classified cleanly before connecting.
  try {
    await probeResolveHost(targetHost, Math.min(timeoutMs, 4000))
  } catch (error) {
    throw mapNetworkError(error)
  }

  return new Promise<ProbeResult>((resolve, reject) => {
    const socket = net.createConnection({ host: targetHost, port: targetPort })
    socket.setNoDelay(true)
    let buffer: Buffer = Buffer.alloc(0)
    let settled = false
    let statusSentAt = 0
    let connected = false

    const finish = (error: StatusProbeError | null, result?: ProbeResult): void => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      socket.destroy()
      if (error) reject(error)
      else if (result) resolve(result)
    }

    socket.setTimeout(timeoutMs, () => {
      finish(new StatusProbeError('unavailable', 'Zeitüberschreitung bei der Statusabfrage.', 'ETIMEDOUT'))
    })

    socket.on('connect', () => {
      connected = true
      try {
        const handshake = buildHandshake(host, port)
        const request = Buffer.from([0x01, 0x00]) // packet length 1, packet id 0 (status request)
        socket.write(Buffer.concat([handshake, request]))
        statusSentAt = Date.now()
      } catch (error) {
        finish(mapNetworkError(error))
      }
    })

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > MAX_PACKET_LENGTH) {
        finish(new StatusProbeError('unavailable', 'Statusantwort des Servers ist zu groß.'))
        return
      }
      try {
        while (buffer.length > 0) {
          const lengthInfo = tryReadVarInt(buffer, 0)
          if (!lengthInfo) return
          if (lengthInfo.value <= 0 || lengthInfo.value > MAX_PACKET_LENGTH) {
            finish(new StatusProbeError('unavailable', 'Ungültige Antwort des Servers.'))
            return
          }
          const totalLength = lengthInfo.size + lengthInfo.value
          if (buffer.length < totalLength) return
          const packet = buffer.subarray(lengthInfo.size, totalLength)
          buffer = buffer.subarray(totalLength)

          const idInfo = tryReadVarInt(packet, 0)
          if (!idInfo) {
            finish(new StatusProbeError('unavailable', 'Ungültige Antwort des Servers.'))
            return
          }
          if (idInfo.value !== 0x00) continue // Ignore unrelated packets until the status response arrives.

          const strLengthInfo = tryReadVarInt(packet, idInfo.size)
          if (!strLengthInfo || strLengthInfo.value < 0 || strLengthInfo.value > MAX_PACKET_LENGTH) {
            finish(new StatusProbeError('unavailable', 'Ungültige Antwort des Servers.'))
            return
          }
          const strStart = idInfo.size + strLengthInfo.size
          if (packet.length < strStart + strLengthInfo.value) {
            finish(new StatusProbeError('unavailable', 'Ungültige Antwort des Servers.'))
            return
          }
          const json = packet.subarray(strStart, strStart + strLengthInfo.value).toString('utf8')
          const result = parseStatusJson(json)
          result.pingMs = Math.max(0, Date.now() - statusSentAt)
          finish(null, result)
          return
        }
      } catch (error) {
        finish(mapNetworkError(error))
      }
    })

    socket.on('error', (error) => {
      finish(mapNetworkError(error))
    })

    socket.on('close', () => {
      if (settled) return
      if (connected) {
        finish(new StatusProbeError('offline', 'Server hat die Verbindung ohne Statusantwort geschlossen.'))
      } else {
        finish(new StatusProbeError('offline', 'Verbindung zum Server fehlgeschlagen.'))
      }
    })
  })
}
