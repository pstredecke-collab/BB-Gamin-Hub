// Development-only mock game servers for the browser preview / manual connect tests.
// They speak the real wire protocols (Minecraft Server List Ping, Steam A2S, FiveM HTTP)
// on localhost and contain only invented test data for local development.
// They are NOT part of the packaged app and are never started automatically.
import dgram from 'node:dgram'
import http from 'node:http'
import net from 'node:net'

const HOST = '127.0.0.1'
const sockets = []

function log(message) {
  console.log(`[mock-servers] ${message}`)
}

// ---------------------------------------------------------------------------
// Minecraft Java – Server List Ping (TCP 25565)
// ---------------------------------------------------------------------------
function encodeVarInt(value) {
  const bytes = []
  let remaining = value >>> 0
  do {
    let byte = remaining & 0x7f
    remaining >>>= 7
    if (remaining !== 0) byte |= 0x80
    bytes.push(byte)
  } while (remaining !== 0)
  return Buffer.from(bytes)
}

function encodeString(value) {
  const data = Buffer.from(value, 'utf8')
  return Buffer.concat([encodeVarInt(data.length), data])
}

const minecraftStatus = JSON.stringify({
  version: { name: 'Paper 1.21.4', protocol: 769 },
  players: {
    max: 20,
    online: 7,
    sample: [
      { name: 'BeereMax', id: '00000000-0000-0000-0000-000000000001' },
      { name: 'Lena', id: '00000000-0000-0000-0000-000000000002' },
      { name: 'Kilian', id: '00000000-0000-0000-0000-000000000003' },
      { name: 'Mara', id: '00000000-0000-0000-0000-000000000004' }
    ]
  },
  description: { text: 'Beerenbande Survival · Lokaler Testserver' }
})

const minecraftServer = net.createServer((socket) => {
  let answered = false
  socket.on('data', () => {
    if (answered) return
    answered = true
    const body = Buffer.concat([encodeVarInt(0x00), encodeString(minecraftStatus)])
    const packet = Buffer.concat([encodeVarInt(body.length), body])
    socket.write(packet)
    setTimeout(() => socket.end(), 250)
  })
  socket.on('error', () => {})
})
minecraftServer.listen(25565, HOST, () => log('Minecraft (TCP 25565) bereit – 7/20 Spieler'))
sockets.push(minecraftServer)

// ---------------------------------------------------------------------------
// Steam A2S – DayZ (UDP 27016)
// ---------------------------------------------------------------------------
const A2S_CHALLENGE = Buffer.from([0x12, 0x34, 0x56, 0x78])
const A2S_HEADER = Buffer.from([0xff, 0xff, 0xff, 0xff])

function cstr(value) {
  return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0x00])])
}

function a2sInfoPayload() {
  const players = 12
  const prefix = Buffer.concat([cstr('Beerenbande Chernarus #1 (Testserver)'), cstr('chernarusplus'), cstr('dayz'), cstr('DayZ')])
  const numbers = Buffer.alloc(9)
  numbers.writeUInt16LE(223350 & 0xffff, 0)
  numbers.writeUInt8(players, 2)
  numbers.writeUInt8(60, 3)
  numbers.writeUInt8(0, 4) // bots
  numbers.writeUInt8(0x64, 5) // dedicated
  numbers.writeUInt8(0x6c, 6) // linux
  numbers.writeUInt8(0, 7) // visible
  numbers.writeUInt8(0, 8) // VAC
  return Buffer.concat([A2S_HEADER, Buffer.from([0x49, 17]), prefix, numbers, cstr('1.26.159123')])
}

const a2sPlayers = ['BeereMax', 'Lena', 'Kilian', 'Mara', 'Waldlaeufer', 'NachtEule', 'Krauterhex', 'Funkel', 'Rabe', 'Eichhorn', 'Moos', 'Tanne']

function a2sPlayersPayload() {
  const parts = [A2S_HEADER, Buffer.from([0x44, a2sPlayers.length])]
  a2sPlayers.forEach((name, index) => {
    const meta = Buffer.alloc(8)
    meta.writeInt32LE(index * 7, 0)
    meta.writeFloatLE(120 + index * 37.5, 4)
    parts.push(Buffer.from([index]), cstr(name), meta)
  })
  return Buffer.concat(parts)
}

const dayzSocket = dgram.createSocket('udp4')
dayzSocket.on('message', (message, remote) => {
  if (message.length >= 5 && message.subarray(0, 4).equals(A2S_HEADER)) {
    const type = message[4]
    if (type === 0x54) {
      // A2S_INFO: request challenge first, then answer info.
      if (message.length >= 29 && message.subarray(message.length - 4).equals(A2S_CHALLENGE)) {
        dayzSocket.send(a2sInfoPayload(), remote.port, remote.address)
      } else {
        dayzSocket.send(Buffer.concat([A2S_HEADER, Buffer.from([0x41]), A2S_CHALLENGE]), remote.port, remote.address)
      }
      return
    }
    if (type === 0x55) {
      const challenge = message.subarray(message.length - 4)
      if (challenge.equals(A2S_CHALLENGE)) {
        dayzSocket.send(a2sPlayersPayload(), remote.port, remote.address)
      } else {
        dayzSocket.send(Buffer.concat([A2S_HEADER, Buffer.from([0x41]), A2S_CHALLENGE]), remote.port, remote.address)
      }
    }
  }
})
dayzSocket.bind(27016, HOST, () => log('DayZ A2S (UDP 27016) bereit – 12/60 Spieler, 12 Namen'))

// ---------------------------------------------------------------------------
// ARK – silent UDP endpoint (never answers → "Status nicht verfügbar")
// ---------------------------------------------------------------------------
const arkSilent = dgram.createSocket('udp4')
arkSilent.on('message', () => {
  // Intentionally no response: the launcher must show "Status nicht verfügbar".
})
arkSilent.bind(27017, HOST, () => log('ARK A2S-Senke (UDP 27017) bereit – antwortet absichtlich nicht (Timeout)'))
sockets.push(dayzSocket, arkSilent)

// ---------------------------------------------------------------------------
// FiveM – HTTP endpoints (TCP 30120)
// ---------------------------------------------------------------------------
const fivemPlayers = [
  'Lena', 'BeereMax', 'Kilian', 'Mara', 'Waldlaeufer', 'NachtEule', 'Krauterhex', 'Funkel',
  'Rabe', 'Eichhorn', 'Moos', 'Tanne', 'Fichte', 'Beere', 'Brombeere', 'Himbeere'
]

const fivemServer = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:30120`)
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (url.pathname === '/info.json') {
    res.end(JSON.stringify({ server: 'FXServer-master v1.0.0 linux', vars: { sv_projectName: 'Beerenbande Roleplay (Testserver)', sv_maxclients: '48' } }))
    return
  }
  if (url.pathname === '/dynamic.json') {
    res.end(JSON.stringify({ clients: fivemPlayers.length, sv_maxclients: 48, hostname: 'Beerenbande Roleplay | Deutsch' }))
    return
  }
  if (url.pathname === '/players.json') {
    res.end(JSON.stringify(fivemPlayers.map((name, index) => ({ id: index + 1, name, ping: 18 + index }))))
    return
  }
  res.statusCode = 404
  res.end(JSON.stringify({ error: 'not found' }))
})
fivemServer.listen(30120, HOST, () => log('FiveM HTTP (TCP 30120) bereit – 16/48 Spieler'))
sockets.push(fivemServer)

log('Alle Mock-Server laufen auf 127.0.0.1. Rust bleibt absichtlich ohne Listener (Port 28016) → offline.')

function shutdown() {
  for (const socket of sockets) {
    try {
      if (typeof socket.close === 'function') socket.close()
    } catch {
      // ignore
    }
  }
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
