import { afterEach, describe, expect, it } from 'vitest'
import type { ConnectResult, ServerInput } from '@shared/types'
import { ADMIN_PASSWORD, MEMBER_PASSWORD, call, closeCore, createPlatform, createTestCore, registerMember, setupAdmin, type TestCore } from './helpers'

const cores: TestCore[] = []
async function fresh(platform = createPlatform()): Promise<TestCore> {
  const test = await createTestCore(platform)
  cores.push(test)
  await setupAdmin(test.core)
  return test
}

afterEach(async () => {
  while (cores.length > 0) {
    const test = cores.pop()
    if (test) await closeCore(test)
  }
})

async function addServer(core: TestCore['core'], overrides: Partial<ServerInput>): Promise<number> {
  const input: ServerInput = {
    name: 'Test Server',
    gameId: 'minecraft',
    host: '127.0.0.1',
    port: 25565,
    queryPort: 25565,
    description: '',
    gameMode: '',
    enabled: true,
    ...overrides
  }
  const server = await call(core, 'admin-client', 'servers.create', input)
  return server.id
}

describe('One-Click-Connect für alle fünf Spiele', () => {
  it('Minecraft ohne Startpfad: Adresse kopieren und Launcher öffnen', async () => {
    const test = await fresh()
    const id = await addServer(test.core, { name: 'MC Survival', gameId: 'minecraft', port: 25571, queryPort: 25571 })

    const connect = await call(test.core, 'admin-client', 'connect.server', { id })
    expect(connect.ok).toBe(true)
    expect(connect.address).toBe('127.0.0.1:25571')
    expect(connect.method).toBe('Minecraft-Launcher')
    expect(connect.copiedAddress).toBe(true)
    expect(connect.message).toContain('127.0.0.1:25571')
    expect(connect.steps.map((step) => step.key)).toEqual(['validate', 'launch', 'connect'])
    expect(connect.steps.every((step) => step.status === 'ok')).toBe(true)
    expect(connect.hint).toContain('Mehrspieler')

    expect(test.platform.calls).toEqual([
      { type: 'clipboard', value: '127.0.0.1:25571' },
      { type: 'openExternal', value: 'minecraft://' }
    ])

    const recent = await call(test.core, 'admin-client', 'connections.recent')
    expect(recent[0]).toMatchObject({ serverId: id, serverName: 'MC Survival', gameId: 'minecraft', success: true })
  })

  it('Minecraft mit javaw.exe: Quick Play ohne Shell, fehlender Pfad kopiert nur die Adresse', async () => {
    const test = await fresh()
    const javaw = 'C:\\Program Files\\Java\\bin\\javaw.exe'
    test.platform.files.add(javaw)
    await call(test.core, 'admin-client', 'games.update', { id: 'minecraft', input: { launchPath: javaw } })

    const quickPlayId = await addServer(test.core, { name: 'MC Quick', gameId: 'minecraft', port: 25572, queryPort: 25572 })
    const quick = await call(test.core, 'admin-client', 'connect.server', { id: quickPlayId })
    expect(quick.ok).toBe(true)
    expect(quick.method).toBe('Minecraft Quick Play')
    expect(quick.message).toContain('127.0.0.1:25572')
    expect(test.platform.calls).toEqual([
      { type: 'clipboard', value: '127.0.0.1:25572' },
      { type: 'spawn', value: javaw, args: ['--quickPlayMultiplayer', '127.0.0.1:25572'] }
    ])

    // Startprogramm fehlt: kontrollierter Fehler, Adresse landet trotzdem in der Zwischenablage.
    test.platform.files.delete(javaw)
    test.platform.calls.length = 0
    const missing = await call(test.core, 'admin-client', 'connect.server', { id: quickPlayId })
    expect(missing.ok).toBe(false)
    expect(missing.copiedAddress).toBe(true)
    expect(missing.message).toContain('Startprogramm nicht gefunden')
    expect(missing.message).toContain('Zwischenablage kopiert')
    expect(missing.steps.find((step) => step.key === 'launch')?.status).toBe('error')
    expect(missing.hint).toContain('Mehrspieler')
    expect(test.platform.calls).toEqual([{ type: 'clipboard', value: '127.0.0.1:25572' }])
  })

  it('nutzt für DayZ, Rust, ARK und FiveM die jeweils vorgesehenen Protokollaufrufe', async () => {
    const test = await fresh()

    const dayzId = await addServer(test.core, { name: 'DayZ', gameId: 'dayz', port: 2302, queryPort: 27016 })
    const dayz = await call(test.core, 'admin-client', 'connect.server', { id: dayzId })
    expect(dayz.ok).toBe(true)
    expect(test.platform.calls.at(-1)).toEqual({ type: 'openExternal', value: 'steam://run/221100//-connect=127.0.0.1%20-port=2302' })
    expect(dayz.method).toContain('DayZ')

    const rustId = await addServer(test.core, { name: 'Rust', gameId: 'rust', port: 28015, queryPort: 28016 })
    const rust = await call(test.core, 'admin-client', 'connect.server', { id: rustId })
    expect(rust.ok).toBe(true)
    expect(test.platform.calls.at(-1)).toEqual({ type: 'openExternal', value: 'steam://run/252490//+connect%20127.0.0.1:28015' })

    const arkId = await addServer(test.core, { name: 'ARK', gameId: 'ark', port: 7777, queryPort: 27017 })
    const ark = await call(test.core, 'admin-client', 'connect.server', { id: arkId })
    expect(ark.ok).toBe(true)
    expect(test.platform.calls.at(-1)).toEqual({ type: 'openExternal', value: 'steam://run/346110//+connect%20127.0.0.1:7777' })
    expect(ark.steps.every((step) => !step.detail?.includes('steam://connect'))).toBe(true)

    const fivemId = await addServer(test.core, { name: 'FiveM', gameId: 'fivem', port: 30120, queryPort: 30120 })
    const fivem = await call(test.core, 'admin-client', 'connect.server', { id: fivemId })
    expect(fivem.ok).toBe(true)
    expect(test.platform.calls.at(-1)).toEqual({ type: 'openExternal', value: 'fivem://connect/127.0.0.1:30120' })

    // Genau ein Protokollaufruf pro Verbindung, keine Shell, keine weiteren Aktionen.
    expect(test.platform.calls.map((entry) => entry.type)).toEqual(['openExternal', 'openExternal', 'openExternal', 'openExternal'])

    const recent = await call(test.core, 'admin-client', 'connections.recent')
    expect(recent.map((entry) => entry.gameId)).toEqual(['fivem', 'ark', 'rust', 'dayz'])
    expect(recent.every((entry) => entry.success)).toBe(true)
  })

  it('meldet Fehler verständlich mit Fallback und zeigt keinen Erfolg vor', async () => {
    const test = await fresh()
    test.platform.failOpenExternal = true
    const dayzId = await addServer(test.core, { name: 'DayZ', gameId: 'dayz', port: 2302, queryPort: 27016 })

    const failed = await call(test.core, 'admin-client', 'connect.server', { id: dayzId })
    expect(failed.ok).toBe(false)
    expect(failed.copiedAddress).toBe(true)
    expect(failed.steps.map((step) => `${step.key}:${step.status}`)).toEqual(['validate:ok', 'launch:error'])
    expect(failed.message).toContain('nicht geöffnet werden')
    expect(failed.message).toContain('Zwischenablage kopiert')
    expect(failed.hint).toContain('Direct Connect')
    expect(test.platform.clipboard).toEqual(['127.0.0.1:2302'])

    const recent = await call(test.core, 'admin-client', 'connections.recent')
    expect(recent[0]).toMatchObject({ serverId: dayzId, success: false })

    // Deaktiviertes Spiel verhindert die Verbindung.
    test.platform.failOpenExternal = false
    await call(test.core, 'admin-client', 'games.update', { id: 'dayz', input: { enabled: false } })
    const before = test.platform.calls.length
    const blocked = await call(test.core, 'admin-client', 'connect.server', { id: dayzId })
    expect(blocked.ok).toBe(false)
    expect(blocked.steps[0]?.detail).toContain('deaktiviert')
    expect(test.platform.calls.length).toBe(before)
  })

  it(
    'bricht bei nicht auflösbarer Serveradresse ab, bevor ein Spiel gestartet wird',
    async () => {
      const test = await fresh()
      const id = await addServer(test.core, { name: 'Unbekannt', gameId: 'fivem', host: 'gibt-es-nicht.invalid', port: 30120, queryPort: 30120 })

      const result = await call(test.core, 'admin-client', 'connect.server', { id })
      expect(result.ok).toBe(false)
      expect(result.steps).toHaveLength(1)
      expect(result.steps[0]?.key).toBe('validate')
      expect(result.steps[0]?.status).toBe('error')
      expect(result.message).toContain('konnte nicht aufgelöst werden')
      expect(test.platform.calls).toEqual([])
    },
    15000
  )
})

describe('Datenexport und -import', () => {
  it('exportiert vollständige Community-Daten ohne Zugangsdaten und importiert sie duplikatfrei', async () => {
    const source = await fresh()
    await call(source.core, 'admin-client', 'settings.updateGlobal', { discordUrl: 'https://discord.gg/beerenbande' })
    await call(source.core, 'admin-client', 'games.update', {
      id: 'minecraft',
      input: { launchPath: 'C:\\Java\\bin\\javaw.exe', defaultPort: 25570, enabled: false }
    })
    await addServer(source.core, { name: 'Quell-Server', gameId: 'fivem', port: 30121, queryPort: 30121 })
    await call(source.core, 'admin-client', 'news.create', {
      type: 'event',
      title: 'Quell-Event',
      summary: '',
      body: 'Ein Event aus der Exportdatei.',
      imageUrl: null,
      eventStart: '2027-02-01T18:00:00.000Z',
      eventEnd: null,
      location: null,
      pinned: false,
      published: true
    })
    await call(source.core, 'admin-client', 'announcements.create', {
      title: 'Quell-Hinweis',
      message: 'Eine Ankündigung aus der Exportdatei.',
      level: 'update',
      active: true,
      expiresAt: null
    })

    const exported = await call(source.core, 'admin-client', 'data.export')
    expect(exported.canceled).toBe(false)
    expect(exported.scope).toBe('full')
    expect(exported.summary).toContain('1 Server')
    expect(source.platform.savedJson).not.toBeNull()
    const fullJson = source.platform.savedJson!.json
    const fullPayload = JSON.parse(fullJson) as {
      format: string
      version: number
      scope: string
      data: { games: unknown[]; servers: unknown[]; news: unknown[]; announcements: unknown[]; settings: { discordUrl: string } }
    }
    expect(fullPayload.format).toBe('beerenbande-gaming-hub-export')
    expect(fullPayload.scope).toBe('full')
    expect(fullPayload.data.servers).toHaveLength(1)
    expect(fullPayload.data.announcements).toHaveLength(1)
    expect(fullJson).not.toContain(ADMIN_PASSWORD)
    expect(fullJson).not.toContain('password')
    expect(fullJson).not.toContain('"users"')

    // Persönlicher Export eines Mitglieds enthält Profil, Favoriten und Verlauf.
    await registerMember(source.core)
    const fivemServer = (await call(source.core, 'member-client', 'servers.list'))[0]!
    await call(source.core, 'member-client', 'servers.setFavorite', { id: fivemServer.id, favorite: true })
    await call(source.core, 'member-client', 'connect.server', { id: fivemServer.id })
    const personal = await call(source.core, 'member-client', 'data.export')
    expect(personal.canceled).toBe(false)
    expect(personal.scope).toBe('personal')
    const personalPayload = JSON.parse(source.platform.savedJson!.json) as {
      scope: string
      data: { profile: { username: string }; favorites: unknown[]; recentConnections: unknown[] }
    }
    expect(personalPayload.scope).toBe('personal')
    expect(personalPayload.data.profile.username).toBe('mitglied')
    expect(personalPayload.data.favorites).toHaveLength(1)
    expect(personalPayload.data.recentConnections).toHaveLength(1)
    expect(source.platform.savedJson!.json).not.toContain(MEMBER_PASSWORD)

    // Import in eine zweite, frische Installation.
    const target = await fresh()
    await addServer(target.core, { name: 'Schon da', gameId: 'fivem', host: '127.0.0.1', port: 30121, queryPort: 30121 })
    target.platform.importJson = 'kein json'
    await expect(call(target.core, 'admin-client', 'data.import')).rejects.toMatchObject({ code: 'VALIDATION' })

    target.platform.importJson = JSON.stringify(personalPayload)
    await expect(call(target.core, 'admin-client', 'data.import')).rejects.toMatchObject({ code: 'VALIDATION' })

    target.platform.importJson = fullJson
    const imported = await call(target.core, 'admin-client', 'data.import')
    expect(imported.canceled).toBe(false)
    expect(imported.summary).toContain('0 Server')
    expect(imported.summary).toContain('1 Duplikat übersprungen')
    expect(imported.summary).toContain(`${fullPayload.data.news.length} ${fullPayload.data.news.length === 1 ? 'Beitrag' : 'Beiträge'}`)
    expect(imported.summary).toContain('1 Ankündigung')
    expect(imported.summary).toContain('Benutzerkonten bleiben unverändert')

    const targetServers = await call(target.core, 'admin-client', 'servers.list')
    expect(targetServers).toHaveLength(1)
    expect(targetServers[0]?.name).toBe('Schon da')
    const targetGames = await call(target.core, 'admin-client', 'games.list')
    const minecraft = targetGames.find((game) => game.id === 'minecraft')
    expect(minecraft).toMatchObject({ enabled: false, launchPath: 'C:\\Java\\bin\\javaw.exe', defaultPort: 25570 })
    expect((await call(target.core, 'admin-client', 'settings.get')).discordUrl).toBe('https://discord.gg/beerenbande')
    const targetNews = await call(target.core, 'admin-client', 'news.list', { includeDrafts: true })
    expect(targetNews.some((post) => post.title === 'Quell-Event')).toBe(true)
    const targetAnnouncements = await call(target.core, 'admin-client', 'announcements.list', { includeInactive: true })
    expect(targetAnnouncements.some((item) => item.title === 'Quell-Hinweis')).toBe(true)
    const targetUsers = await call(target.core, 'admin-client', 'users.list')
    expect(targetUsers).toHaveLength(1)

    // Erneuter Import: alles ist Duplikat, nichts wird doppelt angelegt.
    const again = await call(target.core, 'admin-client', 'data.import')
    expect(again.summary).toContain('0 Server')
    expect(again.summary).toContain(`${fullPayload.data.news.length + 2} Duplikate übersprungen`)

    // Abbrechen des Dateidialogs ist kein Fehler.
    target.platform.importJson = null
    expect((await call(target.core, 'admin-client', 'data.import')).canceled).toBe(true)

    // Mitglieder dürfen nicht importieren.
    target.platform.importJson = fullJson
    await call(target.core, 'member-client', 'auth.register', { username: 'mitglied', displayName: 'Mitglied', password: MEMBER_PASSWORD })
    await expect(call(target.core, 'member-client', 'data.import')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
