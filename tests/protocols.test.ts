import { describe, expect, it } from 'vitest'
import { getGameAdapter, listAdapterIds } from '../src/main/games/registry'
import { closeCore, createTestCore } from './helpers'
import { queryA2S } from '../src/main/protocols/a2s'
import { queryFiveMStatus } from '../src/main/protocols/fivem'
import { queryMinecraftStatus } from '../src/main/protocols/minecraft'
import { closedTcpPort, startMockA2S, startMockFiveM, startMockMinecraft } from './mockServers'

describe('Live-Status-Protokolle', () => {
  it('fragt Minecraft über Server List Ping ab (echte Werte, Timeout, abgelehnte Verbindung)', async () => {
    const mock = await startMockMinecraft({ online: 7, max: 20, names: ['Alex', 'Steve'] })
    try {
      const result = await queryMinecraftStatus('127.0.0.1', mock.port)
      expect(result.state).toBe('online')
      expect(result.players).toBe(7)
      expect(result.maxPlayers).toBe(20)
      expect(result.playerNames).toEqual(['Alex', 'Steve'])
      expect(typeof result.pingMs).toBe('number')
      expect(result.detail).toBe('Mock Survival')
    } finally {
      await mock.close()
    }

    const silent = await startMockMinecraft({ silent: true })
    try {
      await expect(queryMinecraftStatus('127.0.0.1', silent.port, { timeoutMs: 500 })).rejects.toMatchObject({
        name: 'StatusProbeError',
        state: 'unavailable',
        code: 'ETIMEDOUT'
      })
    } finally {
      await silent.close()
    }

    const closedPort = await closedTcpPort()
    await expect(queryMinecraftStatus('127.0.0.1', closedPort, { timeoutMs: 1500 })).rejects.toMatchObject({
      name: 'StatusProbeError',
      state: 'offline'
    })
  })

  it('fragt Steam A2S mit Challenge-Ablauf ab (INFO + PLAYER)', async () => {
    const mock = await startMockA2S({ players: 9, max: 40, names: ['Alpha', 'Bravo', 'Charlie'] })
    try {
      const result = await queryA2S('127.0.0.1', mock.port)
      expect(result.state).toBe('online')
      expect(result.players).toBe(9)
      expect(result.maxPlayers).toBe(40)
      expect(result.playerNames).toEqual(['Alpha', 'Bravo', 'Charlie'])
      expect(typeof result.pingMs).toBe('number')
      expect(result.detail).toBe('Mock A2S Server')

      const withoutPlayers = await queryA2S('127.0.0.1', mock.port, { includePlayers: false })
      expect(withoutPlayers.players).toBe(9)
      expect(withoutPlayers.playerNames).toBeNull()
    } finally {
      await mock.close()
    }

    const silent = await startMockA2S({ silent: true })
    try {
      await expect(queryA2S('127.0.0.1', silent.port, { timeoutMs: 500 })).rejects.toMatchObject({
        name: 'StatusProbeError',
        state: 'unavailable',
        code: 'ETIMEDOUT'
      })
    } finally {
      await silent.close()
    }
  })

  it('fragt FiveM über info.json, dynamic.json und players.json ab', async () => {
    const mock = await startMockFiveM({ clients: 4, max: 32, names: ['Lena', 'Max', 'Kilian', 'Mara'] })
    try {
      const result = await queryFiveMStatus('127.0.0.1', mock.port)
      expect(result.state).toBe('online')
      expect(result.players).toBe(4)
      expect(result.maxPlayers).toBe(32)
      expect(result.playerNames).toEqual(['Lena', 'Max', 'Kilian', 'Mara'])
      expect(typeof result.pingMs).toBe('number')
      expect(result.detail).toBe('Mock FiveM Hostname')
    } finally {
      await mock.close()
    }

    // info.json erreichbar, dynamic.json fehlt: online, aber keine erfundenen Spielerzahlen.
    const partial = await startMockFiveM({ dynamic: false })
    try {
      const result = await queryFiveMStatus('127.0.0.1', partial.port)
      expect(result.state).toBe('online')
      expect(result.players).toBeNull()
      expect(result.maxPlayers).toBeNull()
      expect(result.playerNames).toBeNull()
    } finally {
      await partial.close()
    }

    // Ungültige Spielerliste: Zahlen bleiben gültig, Namen werden ehrlich weggelassen.
    const badPlayers = await startMockFiveM({ clients: 4, max: 32, playersMode: 'bad-json' })
    try {
      const result = await queryFiveMStatus('127.0.0.1', badPlayers.port, { timeoutMs: 1200 })
      expect(result.state).toBe('online')
      expect(result.players).toBe(4)
      expect(result.maxPlayers).toBe(32)
      expect(result.playerNames).toBeNull()
    } finally {
      await badPlayers.close()
    }

    // info.json antwortet mit HTTP 500: keine Live-Werte, Status nicht verfügbar.
    const failing = await startMockFiveM({ infoStatus: 500 })
    try {
      await expect(queryFiveMStatus('127.0.0.1', failing.port, { timeoutMs: 1200 })).rejects.toMatchObject({
        name: 'StatusProbeError',
        state: 'unavailable'
      })
    } finally {
      await failing.close()
    }
  })

  it('registriert für alle fünf Spiele einen eigenen Adapter', async () => {
    expect([...listAdapterIds()].sort()).toEqual(['ark', 'dayz', 'fivem', 'minecraft', 'rust'])
    expect(getGameAdapter('minecraft').gameId).toBe('minecraft')
    expect(getGameAdapter('fivem').gameId).toBe('fivem')
    expect(() => getGameAdapter('unbekannt' as never)).toThrowError(/kein Adapter/)

    // Der Status-Service cached echte Ergebnisse und sendet status:update-Ereignisse.
    const test = await createTestCore()
    try {
      const mock = await startMockMinecraft({ online: 3, max: 10, names: ['NurEiner', 'NochEiner', 'Dritter'] })
      const port = mock.port
      const admin = await test.core.handle(
        'auth.setupAdmin',
        { username: 'admin', displayName: 'Admin Beere', password: 'Beerenbande2026' },
        { clientId: 'admin-client' }
      )
      const created = await test.core.handle(
        'servers.create',
        {
          name: 'Status Test MC',
          gameId: 'minecraft',
          host: '127.0.0.1',
          port,
          queryPort: port,
          description: '',
          gameMode: '',
          enabled: true
        },
        { clientId: 'admin-client' }
      )
      expect(admin.user.role).toBe('admin')
      const status = await test.core.handle('servers.refreshStatus', { id: created.id }, { clientId: 'admin-client' })
      expect(status.state).toBe('online')
      expect(status.players).toBe(3)
      expect(status.maxPlayers).toBe(10)
      expect(status.playerNames).toEqual(['NurEiner', 'NochEiner', 'Dritter'])
      expect(test.events.some((entry) => entry.event === 'status:update')).toBe(true)

      const listed = await test.core.handle('servers.list', undefined, { clientId: 'admin-client' })
      expect(listed[0]?.status.state).toBe('online')

      await mock.close()
      const afterClose = await test.core.handle('servers.refreshStatus', { id: created.id }, { clientId: 'admin-client' })
      expect(afterClose.state).toBe('offline')
      expect(afterClose.players).toBeNull()
      expect(afterClose.error).toBeTruthy()
    } finally {
      await closeCore(test)
    }
  })
})
