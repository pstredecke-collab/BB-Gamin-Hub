import dgram from 'node:dgram'
import { StatusProbeError, mapNetworkError, probeResolveHost, type ProbeOptions, type ProbeResult } from '../games/types'

const HEADER = Buffer.from([0xff, 0xff, 0xff, 0xff])
const TYPE_INFO = 0x49 // 'I'
const TYPE_CHALLENGE = 0x41 // 'A'
const TYPE_PLAYERS = 0x44 // 'D'

function buildInfoRequest(challenge?: Buffer): Buffer {
  const base = Buffer.concat([HEADER, Buffer.from([0x54]), Buffer.from('Source Engine Query\0', 'ascii')])
  return challenge ? Buffer.concat([base, challenge]) : base
}

function buildPlayerRequest(challenge: Buffer): Buffer {
  return Buffer.concat([HEADER, Buffer.from([0x55]), challenge])
}

class Cursor {
  private offset = 0
  constructor(private readonly buffer: Buffer) {}
  get remaining(): number {
    return this.buffer.length - this.offset
  }
  u8(): number {
    if (this.remaining < 1) throw new StatusProbeError('unavailable', 'A2S-Antwort ist unvollständig.')
    return this.buffer.readUInt8(this.offset++)
  }
  u16(): number {
    if (this.remaining < 2) throw new StatusProbeError('unavailable', 'A2S-Antwort ist unvollständig.')
    const value = this.buffer.readUInt16LE(this.offset)
    this.offset += 2
    return value
  }
  cstr(maxLength = 1024): string {
    const end = this.buffer.indexOf(0, this.offset)
    if (end === -1 || end - this.offset > maxLength) {
      throw new StatusProbeError('unavailable', 'A2S-Antwort enthält eine ungültige Zeichenkette.')
    }
    const value = this.buffer.subarray(this.offset, end).toString('utf8')
    this.offset = end + 1
    return value
  }
  skip(bytes: number): void {
    if (this.remaining < bytes) throw new StatusProbeError('unavailable', 'A2S-Antwort ist unvollständig.')
    this.offset += bytes
  }
}

function cleanText(value: string, maxLength = 120): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength)
}

interface ParsedInfo {
  name: string
  map: string
  players: number
  maxPlayers: number
  bots: number
  version: string
}

function parseInfoResponse(body: Buffer): ParsedInfo {
  const cursor = new Cursor(body)
  cursor.u8() // protocol version
  const name = cursor.cstr(512)
  const map = cursor.cstr(256)
  cursor.cstr(256) // folder
  cursor.cstr(512) // game
  const appId = cursor.u16()
  const players = cursor.u8()
  const maxPlayers = cursor.u8()
  const bots = cursor.u8()
  cursor.u8() // server type
  cursor.u8() // environment
  cursor.u8() // visibility
  cursor.u8() // VAC
  if (appId === 2400) cursor.u8() // The Ship
  const version = cursor.cstr(128)
  if (cursor.remaining > 0) {
    const edf = cursor.u8()
    if (edf & 0x80) cursor.skip(2) // port
    if (edf & 0x10) cursor.skip(8) // steamid
    if (edf & 0x40) {
      cursor.skip(2) // spectator port
      cursor.cstr(256) // spectator name
    }
    if (edf & 0x20) cursor.cstr(1024) // keywords
    if (edf & 0x01) cursor.skip(8) // game id
  }
  return {
    name: cleanText(name, 200),
    map: cleanText(map, 120),
    players,
    maxPlayers,
    bots,
    version: cleanText(version, 40)
  }
}

function parsePlayersResponse(body: Buffer): string[] {
  const cursor = new Cursor(body)
  const count = cursor.u8()
  const names: string[] = []
  for (let i = 0; i < count && i < 128; i++) {
    cursor.u8() // index
    const name = cleanText(cursor.cstr(256), 64)
    cursor.skip(4) // score (int32)
    cursor.skip(4) // duration (float32)
    if (name) names.push(name)
  }
  return names
}

interface PendingRequest {
  acceptTypes: number[]
  resolve: (value: { type: number; body: Buffer; rttMs: number }) => void
  reject: (error: StatusProbeError) => void
  timer: NodeJS.Timeout
  sentAt: number
}

class UdpRpc {
  private readonly socket: dgram.Socket
  private pending: PendingRequest | null = null
  private closed = false

  constructor(socket: dgram.Socket) {
    this.socket = socket
    socket.on('message', (message) => this.onMessage(message))
    socket.on('error', (error) => {
      this.failPending(mapNetworkError(error))
    })
    socket.on('close', () => {
      this.closed = true
      this.failPending(new StatusProbeError('offline', 'Verbindung wurde geschlossen.'))
    })
  }

  private onMessage(message: Buffer): void {
    const pending = this.pending
    if (!pending) return
    if (message.length < 5 || !message.subarray(0, 4).equals(HEADER)) {
      this.failPending(new StatusProbeError('unavailable', 'Ungültige A2S-Antwort erhalten.'))
      return
    }
    const type = message.readUInt8(4)
    if (!pending.acceptTypes.includes(type)) {
      // Some servers send informational packets; keep waiting until the timeout.
      return
    }
    this.pending = null
    clearTimeout(pending.timer)
    pending.resolve({
      type,
      body: message.subarray(5),
      rttMs: Math.max(0, Math.round(performance.now() - pending.sentAt))
    })
  }

  private failPending(error: StatusProbeError): void {
    const pending = this.pending
    if (!pending) return
    this.pending = null
    clearTimeout(pending.timer)
    pending.reject(error)
  }

  request(payload: Buffer, acceptTypes: number[], timeoutMs: number): Promise<{ type: number; body: Buffer; rttMs: number }> {
    if (this.closed) {
      return Promise.reject(new StatusProbeError('offline', 'Verbindung wurde geschlossen.'))
    }
    if (this.pending) {
      return Promise.reject(new StatusProbeError('unavailable', 'A2S-Abfrage läuft bereits.'))
    }
    return new Promise((resolve, reject) => {
      const entry: PendingRequest = {
        acceptTypes,
        resolve,
        reject,
        sentAt: performance.now(),
        timer: setTimeout(() => {
          if (this.pending === entry) {
            this.pending = null
            reject(new StatusProbeError('unavailable', 'Keine Antwort auf die A2S-Statusabfrage (Timeout).', 'ETIMEDOUT'))
          }
        }, timeoutMs)
      }
      this.pending = entry
      this.socket.send(payload, (error) => {
        if (error && this.pending === entry) {
          this.pending = null
          clearTimeout(entry.timer)
          reject(mapNetworkError(error))
        }
      })
    })
  }
}

/**
 * Queries a Steam A2S server (DayZ, Rust, ARK) via A2S_INFO and optionally A2S_PLAYER.
 * Challenge responses (0x41) are handled automatically. Real values only: if a server
 * hides its player list, playerNames stays null and the UI says so.
 */
export async function queryA2S(host: string, port: number, options: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 4500
  const includePlayers = options.includePlayers !== false
  const resolved = await probeResolveHost(host, Math.min(timeoutMs, 4000))

  const socket = dgram.createSocket(resolved.family === 6 ? 'udp6' : 'udp4')
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(mapNetworkError(error))
    }
    try {
      // Connecting the UDP socket lets Node surface ICMP "port unreachable" errors as ECONNREFUSED.
      socket.connect(port, resolved.address, () => {
        socket.removeListener('error', onError)
        resolve()
      })
      socket.once('error', onError)
    } catch (error) {
      reject(mapNetworkError(error))
    }
  }).catch((error) => {
    try {
      socket.close()
    } catch {
      // ignore
    }
    throw mapNetworkError(error)
  })

  const rpc = new UdpRpc(socket)
  try {
    const infoExchange = await requestInfo(rpc, timeoutMs)
    const info = parseInfoResponse(infoExchange.body)
    let playerNames: string[] | null = null

    if (includePlayers) {
      if (info.players === 0) {
        playerNames = []
      } else {
        try {
          playerNames = await requestPlayerNames(rpc, Math.min(timeoutMs, 1800))
        } catch {
          playerNames = null
        }
      }
    }

    return {
      state: 'online',
      players: info.players,
      maxPlayers: info.maxPlayers,
      pingMs: infoExchange.rttMs,
      playerNames,
      detail: info.name || null
    }
  } finally {
    try {
      socket.close()
    } catch {
      // Socket may already be closed after an error.
    }
  }
}

async function requestInfo(rpc: UdpRpc, timeoutMs: number): Promise<{ body: Buffer; rttMs: number }> {
  let challenge: Buffer | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await rpc.request(buildInfoRequest(challenge), [TYPE_INFO, TYPE_CHALLENGE], timeoutMs)
    if (response.type === TYPE_INFO) return { body: response.body, rttMs: response.rttMs }
    if (response.body.length < 4) {
      throw new StatusProbeError('unavailable', 'Ungültige A2S-Challenge erhalten.')
    }
    challenge = response.body.subarray(0, 4)
  }
  throw new StatusProbeError('unavailable', 'Server hat die A2S-Abfrage nicht akzeptiert.')
}

async function requestPlayerNames(rpc: UdpRpc, timeoutMs: number): Promise<string[] | null> {
  let challenge: Buffer = Buffer.from([0xff, 0xff, 0xff, 0xff])
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await rpc.request(buildPlayerRequest(challenge), [TYPE_PLAYERS, TYPE_CHALLENGE], timeoutMs)
    if (response.type === TYPE_PLAYERS) return parsePlayersResponse(response.body)
    if (response.body.length < 4) return null
    challenge = response.body.subarray(0, 4)
  }
  return null
}
