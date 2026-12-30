import dgram from 'node:dgram'
import http from 'node:http'
import net from 'node:net'

export interface MockServer {
  port: number
  close: () => Promise<void>
}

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

function encodeString(value: string): Buffer {
  const data = Buffer.from(value, 'utf8')
  return Buffer.concat([encodeVarInt(data.length), data])
}

function cstr(value: string): Buffer {
  return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0x00])])
}

export async function startMockMinecraft(
  options: { online?: number; max?: number; names?: string[]; silent?: boolean } = {}
): Promise<MockServer> {
  const { online = 7, max = 20, names = ['Alex', 'Steve', 'Lena'], silent = false } = options
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    if (silent) return
    let answered = false
    socket.on('data', () => {
      if (answered) return
      answered = true
      const status = {
        version: { name: 'Mock 1.21', protocol: 769 },
        players: {
          max,
          online,
          ...(names.length > 0 ? { sample: names.map((name, index) => ({ name, id: `00000000-0000-0000-0000-00000000000${index}` })) } : {})
        },
        description: { text: 'Mock Survival' }
      }
      const body = Buffer.concat([encodeVarInt(0x00), encodeString(JSON.stringify(status))])
      socket.write(Buffer.concat([encodeVarInt(body.length), body]))
      setTimeout(() => socket.destroy(), 20)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address() as net.AddressInfo
  return {
    port: address.port,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}

const A2S_HEADER = Buffer.from([0xff, 0xff, 0xff, 0xff])
const A2S_CHALLENGE = Buffer.from([0xaa, 0xbb, 0xcc, 0xdd])

export async function startMockA2S(
  options: { players?: number; max?: number; names?: string[]; silent?: boolean } = {}
): Promise<MockServer> {
  const { players = 9, max = 40, names = ['Alpha', 'Bravo', 'Charlie'], silent = false } = options
  const socket = dgram.createSocket('udp4')

  const infoPayload = (): Buffer => {
    const numbers = Buffer.alloc(9)
    numbers.writeUInt16LE(223350 & 0xffff, 0)
    numbers.writeUInt8(players, 2)
    numbers.writeUInt8(max, 3)
    numbers.writeUInt8(0, 4)
    numbers.writeUInt8(0x64, 5)
    numbers.writeUInt8(0x6c, 6)
    numbers.writeUInt8(0, 7)
    numbers.writeUInt8(0, 8)
    return Buffer.concat([A2S_HEADER, Buffer.from([0x49, 17]), cstr('Mock A2S Server'), cstr('mock_map'), cstr('mock'), cstr('Mock Game'), numbers, cstr('1.0.0')])
  }

  const playersPayload = (): Buffer => {
    const parts: Buffer[] = [A2S_HEADER, Buffer.from([0x44, names.length])]
    names.forEach((name, index) => {
      const meta = Buffer.alloc(8)
      meta.writeInt32LE(index, 0)
      meta.writeFloatLE(60 + index, 4)
      parts.push(Buffer.from([index]), cstr(name), meta)
    })
    return Buffer.concat(parts)
  }

  socket.on('message', (message, remote) => {
    if (silent || message.length < 5 || !message.subarray(0, 4).equals(A2S_HEADER)) return
    const type = message[4]
    if (type === 0x54) {
      const hasChallenge = message.length >= 29 && message.subarray(message.length - 4).equals(A2S_CHALLENGE)
      if (hasChallenge) socket.send(infoPayload(), remote.port, remote.address)
      else socket.send(Buffer.concat([A2S_HEADER, Buffer.from([0x41]), A2S_CHALLENGE]), remote.port, remote.address)
      return
    }
    if (type === 0x55) {
      const challenge = message.subarray(message.length - 4)
      if (challenge.equals(A2S_CHALLENGE)) socket.send(playersPayload(), remote.port, remote.address)
      else socket.send(Buffer.concat([A2S_HEADER, Buffer.from([0x41]), A2S_CHALLENGE]), remote.port, remote.address)
    }
  })
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', () => resolve()))
  const port = socket.address().port
  return {
    port,
    close: async () => {
      await new Promise<void>((resolve) => socket.close(() => resolve()))
    }
  }
}

export async function startMockFiveM(
  options: {
    infoStatus?: number
    dynamic?: boolean
    playersMode?: 'ok' | 'missing' | 'bad-json'
    clients?: number
    max?: number
    names?: string[]
  } = {}
): Promise<MockServer> {
  const { infoStatus = 200, dynamic = true, playersMode = 'ok', clients = 4, max = 32, names = ['Lena', 'Max', 'Kilian', 'Mara'] } = options
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const sendJson = (status: number, body: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/info.json') {
      if (infoStatus !== 200) {
        sendJson(infoStatus, { error: 'nope' })
        return
      }
      sendJson(200, { vars: { sv_projectName: 'Mock RP' } })
      return
    }
    if (url.pathname === '/dynamic.json') {
      if (!dynamic) {
        sendJson(404, { error: 'not found' })
        return
      }
      sendJson(200, { clients, sv_maxclients: max, hostname: 'Mock FiveM Hostname' })
      return
    }
    if (url.pathname === '/players.json') {
      if (playersMode === 'missing') {
        sendJson(404, { error: 'not found' })
        return
      }
      if (playersMode === 'bad-json') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('das ist kein json')
        return
      }
      sendJson(200, names.map((name, index) => ({ id: index + 1, name })))
      return
    }
    sendJson(404, { error: 'not found' })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address() as net.AddressInfo
  return {
    port: address.port,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}

/** Returns a port that is (almost certainly) closed on localhost. */
export async function closedTcpPort(): Promise<number> {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as net.AddressInfo).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

export async function closedUdpPort(): Promise<number> {
  const socket = dgram.createSocket('udp4')
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', () => resolve()))
  const port = socket.address().port
  await new Promise<void>((resolve) => socket.close(() => resolve()))
  return port
}
