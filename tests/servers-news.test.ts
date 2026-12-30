import { afterEach, describe, expect, it } from 'vitest'
import type { ServerInput } from '@shared/types'
import { call, closeCore, createTestCore, registerMember, setupAdmin, type TestCore } from './helpers'

const cores: TestCore[] = []
async function fresh(): Promise<TestCore> {
  const test = await createTestCore()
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

function serverInput(overrides: Partial<ServerInput> = {}): ServerInput {
  return {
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
}

describe('Serververwaltung, Favoriten und letzte Verbindungen', () => {
  it('validiert Servereingaben streng und normalisiert Hosts', async () => {
    const { core } = await fresh()

    const created = await call(
      core,
      'admin-client',
      'servers.create',
      serverInput({ name: '  Survival  ', host: '  Play.Example.COM  ', description: 'Unsere Runde', gameMode: 'Survival' })
    )
    expect(created.name).toBe('Survival')
    expect(created.host).toBe('play.example.com')
    expect(created.port).toBe(25565)
    expect(created.favorite).toBe(false)

    await expect(
      call(core, 'admin-client', 'servers.create', serverInput({ host: 'https://evil.example' }))
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'admin-client', 'servers.create', serverInput({ host: 'böser host' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'admin-client', 'servers.create', serverInput({ host: 'host:25565' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'admin-client', 'servers.create', serverInput({ port: 70000 }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'admin-client', 'servers.create', serverInput({ queryPort: 0 }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'admin-client', 'servers.create', serverInput({ name: 'A' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(
      call(core, 'admin-client', 'servers.create', { ...serverInput(), extra: 'unerlaubt' } as never)
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Gleiche Adresse im selben Spiel ist ein Duplikat, in einem anderen Spiel erlaubt.
    await expect(
      call(core, 'admin-client', 'servers.create', serverInput({ host: 'play.example.com', name: 'Kopie' }))
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    const dayz = await call(
      core,
      'admin-client',
      'servers.create',
      serverInput({ name: 'DayZ Test', gameId: 'dayz', host: 'play.example.com', port: 2302, queryPort: 27016 })
    )
    expect(dayz.gameId).toBe('dayz')
  })

  it('verwaltet Favoriten pro Benutzer und protokolliert Verbindungen', async () => {
    const { core } = await fresh()
    const member = await registerMember(core)

    const first = await call(core, 'admin-client', 'servers.create', serverInput({ name: 'Erster Server', port: 25565, queryPort: 25565 }))
    const second = await call(
      core,
      'admin-client',
      'servers.create',
      serverInput({ name: 'Zweiter Server', gameId: 'rust', port: 28015, queryPort: 28016 })
    )

    await call(core, 'member-client', 'servers.setFavorite', { id: first.id, favorite: true })
    await call(core, 'admin-client', 'servers.setFavorite', { id: second.id, favorite: true })
    const memberView = await call(core, 'member-client', 'servers.list')
    expect(memberView.find((server) => server.id === first.id)?.favorite).toBe(true)
    expect(memberView.find((server) => server.id === second.id)?.favorite).toBe(false)
    const adminView = await call(core, 'admin-client', 'servers.list')
    expect(adminView.find((server) => server.id === second.id)?.favorite).toBe(true)

    await call(core, 'member-client', 'servers.setFavorite', { id: first.id, favorite: false })
    expect((await call(core, 'member-client', 'servers.list')).find((server) => server.id === first.id)?.favorite).toBe(false)

    // Deaktivierte Server können nicht favorisiert werden und liefern keine Verbindung.
    await call(core, 'admin-client', 'servers.update', { id: second.id, input: serverInput({ name: 'Zweiter Server', gameId: 'rust', port: 28015, queryPort: 28016, enabled: false }) })
    await expect(call(core, 'member-client', 'servers.setFavorite', { id: second.id, favorite: true })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    const refused = await call(core, 'member-client', 'connect.server', { id: second.id })
    expect(refused.ok).toBe(false)
    expect(refused.steps[0]?.detail).toContain('deaktiviert')

    // Verbindung zu aktivem Server wird als "letzte Verbindung" gespeichert.
    const result = await call(core, 'member-client', 'connect.server', { id: first.id })
    expect(result.ok).toBe(true)
    let recent = await call(core, 'member-client', 'connections.recent')
    expect(recent).toHaveLength(2)
    expect(recent[0]?.serverId).toBe(first.id)
    expect(recent[0]?.success).toBe(true)
    expect(recent[1]?.success).toBe(false)

    // Favorit und Server löschen: Verlauf bleibt erhalten, Referenz wird NULL.
    await call(core, 'member-client', 'servers.setFavorite', { id: first.id, favorite: true })
    await call(core, 'admin-client', 'servers.delete', { id: first.id })
    expect((await call(core, 'member-client', 'servers.list')).some((server) => server.id === first.id)).toBe(false)
    recent = await call(core, 'member-client', 'connections.recent')
    expect(recent.find((entry) => entry.serverId === first.id)).toBeUndefined()
    expect(recent.some((entry) => entry.serverId === null && entry.serverName === 'Erster Server')).toBe(true)
    await expect(call(core, 'admin-client', 'servers.delete', { id: first.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(call(core, 'admin-client', 'servers.update', { id: 9999, input: serverInput() })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
  })

  it('kopiert die Serveradresse und verwaltet Spielkonfigurationen', async () => {
    const { core, platform } = await fresh()
    const server = await call(core, 'admin-client', 'servers.create', serverInput({ host: '127.0.0.1', port: 25570 }))

    const copied = await call(core, 'admin-client', 'servers.copyAddress', { id: server.id })
    expect(copied.address).toBe('127.0.0.1:25570')
    expect(platform.clipboard.at(-1)).toBe('127.0.0.1:25570')

    const games = await call(core, 'admin-client', 'games.list')
    expect(games.map((game) => game.id)).toEqual(['minecraft', 'dayz', 'rust', 'ark', 'fivem'])

    // Deaktiviertes Spiel: keine neuen Server, bestehende Server werden nicht verbunden.
    await call(core, 'admin-client', 'games.update', { id: 'rust', input: { enabled: false } })
    await expect(
      call(core, 'admin-client', 'servers.create', serverInput({ name: 'Rust', gameId: 'rust', port: 28015, queryPort: 28016 }))
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const rustServer = await call(core, 'admin-client', 'servers.create', serverInput({ name: 'Rust Alt', gameId: 'rust', port: 28017, queryPort: 28018 })).catch(() => null)
    expect(rustServer).toBeNull()
    await call(core, 'admin-client', 'games.update', { id: 'rust', input: { enabled: true } })

    const updated = await call(core, 'admin-client', 'games.update', {
      id: 'minecraft',
      input: { launchPath: 'C:\\Program Files\\Java\\bin\\javaw.exe', defaultPort: 25566 }
    })
    expect(updated.launchPath).toBe('C:\\Program Files\\Java\\bin\\javaw.exe')
    expect(updated.defaultPort).toBe(25566)

    await expect(
      call(core, 'admin-client', 'games.update', { id: 'minecraft', input: { launchPath: 'javaw.exe' } })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'games.update', { id: 'minecraft', input: { launchPath: 'C:\\Tools\\..\\javaw.exe' } })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'games.update', { id: 'minecraft', input: { description: 'zu kurz' } })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'games.update', { id: 'unbekannt' as never, input: {} })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    const removed = await call(core, 'admin-client', 'games.update', { id: 'minecraft', input: { launchPath: null } })
    expect(removed.launchPath).toBeNull()
  })

  it('verwaltet News, Events und Ankündigungen mit Sichtbarkeitsregeln', async () => {
    const { core } = await fresh()
    await registerMember(core)
    const initialPosts = await call(core, 'member-client', 'news.list')
    const seedIds = initialPosts.map((post) => post.id)
    expect(initialPosts.some((post) => post.authorName === 'BEERENBANDE System')).toBe(true)

    const draft = await call(core, 'admin-client', 'news.create', {
      type: 'news',
      title: 'Entwurf für später',
      summary: '',
      body: 'Dieser Beitrag ist noch nicht veröffentlicht.',
      imageUrl: null,
      eventStart: null,
      eventEnd: null,
      location: null,
      pinned: false,
      published: false
    })
    expect(draft.authorName).toBe('Admin Beere')
    expect(draft.published).toBe(false)

    const published = await call(core, 'admin-client', 'news.create', {
      type: 'announcement',
      title: 'Willkommen',
      summary: 'Kurztext',
      body: 'Willkommen in der Beerenbande!',
      imageUrl: 'https://example.com/bild.png',
      eventStart: null,
      eventEnd: null,
      location: null,
      pinned: true,
      published: true
    })
    expect(published.imageUrl).toBe('https://example.com/bild.png')

    const memberPosts = await call(core, 'member-client', 'news.list')
    expect(memberPosts.map((post) => post.id).sort()).toEqual([...seedIds, published.id].sort())
    const adminPosts = await call(core, 'admin-client', 'news.list', { includeDrafts: true })
    expect(adminPosts).toHaveLength(seedIds.length + 2)

    const becamePublished = await call(core, 'admin-client', 'news.update', {
      id: draft.id,
      input: {
        type: draft.type,
        title: draft.title,
        summary: draft.summary,
        body: draft.body,
        imageUrl: draft.imageUrl,
        eventStart: draft.eventStart,
        eventEnd: draft.eventEnd,
        location: draft.location,
        pinned: draft.pinned,
        published: true
      }
    })
    expect(becamePublished.published).toBe(true)
    expect((await call(core, 'member-client', 'news.list')).map((post) => post.id).sort()).toEqual(
      [...seedIds, draft.id, published.id].sort()
    )

    // Event-Regeln und Bildvalidierung.
    const basePost = {
      type: 'event' as const,
      title: 'Wipe Night',
      summary: '',
      body: 'Gemeinsamer Wipe-Abend auf dem Rust-Server.',
      imageUrl: null,
      eventStart: null,
      eventEnd: null,
      location: 'Discord',
      pinned: false,
      published: true
    }
    await expect(call(core, 'admin-client', 'news.create', basePost)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'news.create', {
        ...basePost,
        eventStart: '2027-01-09T18:00:00.000Z',
        eventEnd: '2027-01-09T17:00:00.000Z'
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'news.create', { ...basePost, eventStart: '2027-01-09T18:00:00.000Z', imageUrl: 'http://example.com/x.png' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'news.create', { ...basePost, eventStart: '2027-01-09T18:00:00.000Z', imageUrl: 'javascript:alert(1)' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const event = await call(core, 'admin-client', 'news.create', {
      ...basePost,
      eventStart: '2027-01-09T18:00:00.000Z',
      eventEnd: '2027-01-09T22:00:00.000Z'
    })
    expect(event.type).toBe('event')
    expect(event.eventStart).toBe('2027-01-09T18:00:00.000Z')

    await call(core, 'admin-client', 'news.delete', { id: published.id })
    expect((await call(core, 'member-client', 'news.list')).some((post) => post.id === published.id)).toBe(false)

    // Ankündigungen: nur aktive und nicht abgelaufene sind für Mitglieder sichtbar.
    const now = Date.now()
    const active = await call(core, 'admin-client', 'announcements.create', {
      title: 'Wartung',
      message: 'Am Sonntag ist ein Wartungsfenster geplant.',
      level: 'maintenance',
      active: true,
      expiresAt: null
    })
    const expired = await call(core, 'admin-client', 'announcements.create', {
      title: 'Abgelaufen',
      message: 'Diese Ankündigung ist bereits vorbei.',
      level: 'info',
      active: true,
      expiresAt: new Date(now - 60_000).toISOString()
    })
    const inactive = await call(core, 'admin-client', 'announcements.create', {
      title: 'Inaktiv',
      message: 'Diese Ankündigung ist deaktiviert.',
      level: 'warning',
      active: false,
      expiresAt: null
    })
    const memberAnnouncements = await call(core, 'member-client', 'announcements.list')
    expect(memberAnnouncements.map((item) => item.id)).toEqual([active.id])
    const allAnnouncements = await call(core, 'admin-client', 'announcements.list', { includeInactive: true })
    expect(allAnnouncements).toHaveLength(3)
    expect(allAnnouncements.some((item) => item.id === expired.id && item.level === 'info')).toBe(true)
    expect(allAnnouncements.some((item) => item.id === inactive.id)).toBe(true)

    const reactivated = await call(core, 'admin-client', 'announcements.update', {
      id: inactive.id,
      input: { title: 'Inaktiv', message: 'Diese Ankündigung ist jetzt aktiv.', level: 'warning', active: true, expiresAt: null }
    })
    expect(reactivated.active).toBe(true)
    expect((await call(core, 'member-client', 'announcements.list')).map((item) => item.id).sort()).toEqual(
      [active.id, inactive.id].sort()
    )

    await call(core, 'admin-client', 'announcements.delete', { id: expired.id })
    await expect(call(core, 'member-client', 'announcements.delete', { id: active.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('prüft Discord-Einladungen und öffnet sie nur nach Freigabe', async () => {
    const { core, platform } = await fresh()

    expect((await call(core, 'admin-client', 'settings.get')).discordUrl).toBe('')
    await expect(call(core, 'admin-client', 'system.openDiscord')).rejects.toMatchObject({ code: 'VALIDATION' })

    await expect(
      call(core, 'admin-client', 'settings.updateGlobal', { discordUrl: 'https://evil.example/invite/beerenbande' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'settings.updateGlobal', { discordUrl: 'http://discord.gg/beerenbande' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'settings.updateGlobal', { discordUrl: 'https://discord.gg/beerenbande/extra' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    const saved = await call(core, 'admin-client', 'settings.updateGlobal', { discordUrl: 'https://discord.gg/beerenbande' })
    expect(saved.discordUrl).toBe('https://discord.gg/beerenbande')
    expect((await call(core, 'admin-client', 'app.bootstrap')).discordUrl).toBe('https://discord.gg/beerenbande')

    const opened = await call(core, 'admin-client', 'system.openDiscord')
    expect(opened).toEqual({ ok: true })
    expect(platform.calls.at(-1)).toEqual({ type: 'openExternal', value: 'https://discord.gg/beerenbande' })

    platform.failOpenExternal = true
    const failed = await call(core, 'admin-client', 'system.openDiscord')
    expect(failed.ok).toBe(false)
    expect(failed.message).toBeTruthy()
  })
})
