import { describe, expect, it } from 'vitest'
import type { ApiMethod, ApiParams, ApiResult } from '@shared/api'
import { initializeDatabase } from '../src/main/db/schema'
import { startCommunityServer } from '../src/main/community/communityServer'
import { LauncherCore } from '../src/main/launcherCore'
import { ADMIN_PASSWORD, MEMBER_PASSWORD, WASM_PATH, createPlatform } from './helpers'

function callL<K extends ApiMethod>(
  core: LauncherCore,
  clientId: string,
  method: K,
  params?: ApiParams<K>
): Promise<ApiResult<K>> {
  return core.handle(method, params, { clientId })
}

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: Ereignis nicht eingetroffen.')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

interface CommunityEnv {
  url: string
  a: LauncherCore
  b: LauncherCore
  platformA: ReturnType<typeof createPlatform>
  platformB: ReturnType<typeof createPlatform>
  eventsA: Array<{ event: string; payload: unknown }>
  cleanup: () => Promise<void>
}

/** Two independent launcher installations ("PC A" and "PC B") sharing one community service. */
async function setupCommunity(): Promise<CommunityEnv> {
  const communityDb = await initializeDatabase({ filePath: null, wasmPath: WASM_PATH })
  const running = await startCommunityServer({ db: communityDb, appVersion: 'test', host: '127.0.0.1', port: 0 })
  const dbA = await initializeDatabase({ filePath: null, wasmPath: WASM_PATH })
  const dbB = await initializeDatabase({ filePath: null, wasmPath: WASM_PATH })
  const platformA = createPlatform()
  const platformB = createPlatform()
  const eventsA: Array<{ event: string; payload: unknown }> = []
  const eventsB: Array<{ event: string; payload: unknown }> = []
  const a = new LauncherCore({
    db: dbA,
    platform: platformA,
    appVersion: 'test',
    defaultCommunityUrl: running.url,
    emitEvent: (event, payload) => eventsA.push({ event, payload })
  })
  const b = new LauncherCore({
    db: dbB,
    platform: platformB,
    appVersion: 'test',
    defaultCommunityUrl: running.url,
    emitEvent: (event, payload) => eventsB.push({ event, payload })
  })
  const cleanup = async (): Promise<void> => {
    a.dispose()
    b.dispose()
    await running.close()
    for (const db of [dbA, dbB, communityDb]) {
      try {
        db.close()
      } catch {
        // ignore
      }
    }
  }
  return { url: running.url, a, b, platformA, platformB, eventsA, cleanup }
}

async function startTwoLaunchers(env: CommunityEnv): Promise<void> {
  await callL(env.a, 'pc-a', 'auth.setupAdmin', {
    username: 'admin',
    displayName: 'Admin Beere',
    password: ADMIN_PASSWORD
  })
  await callL(env.b, 'pc-b', 'auth.register', {
    username: 'mitglied',
    displayName: 'Mitglied Beere',
    password: MEMBER_PASSWORD
  })
}

const OFFICIAL_INPUT = {
  name: 'Auftakt-Server',
  gameId: 'minecraft' as const,
  host: '127.0.0.1',
  port: 25565,
  queryPort: 25565,
  description: 'Gemeinsamer Server',
  gameMode: 'Survival',
  enabled: true,
  tags: ['vanilla' as const, 'deutsch' as const]
}

describe('Zentraler Community-Dienst', () => {
  it('teilt Konten, Server, Chat, Vorschläge, News und Wartung zwischen zwei PCs', async () => {
    const env = await setupCommunity()
    try {
      const bootBefore = await callL(env.a, 'pc-a', 'app.bootstrap')
      expect(bootBefore.hasUsers).toBe(false)
      expect(bootBefore.communityUrl).toBe(env.url)

      await callL(env.a, 'pc-a', 'auth.setupAdmin', {
        username: 'admin',
        displayName: 'Admin Beere',
        password: ADMIN_PASSWORD
      })

      const bootB = await callL(env.b, 'pc-b', 'app.bootstrap')
      expect(bootB.hasUsers).toBe(true)
      expect(bootB.session).toBeNull()

      await callL(env.b, 'pc-b', 'auth.register', {
        username: 'mitglied',
        displayName: 'Mitglied Beere',
        password: MEMBER_PASSWORD
      })

      const official = await callL(env.a, 'pc-a', 'servers.create', OFFICIAL_INPUT)
      expect(official.tags).toEqual(['deutsch', 'vanilla'])
      const listB = await callL(env.b, 'pc-b', 'servers.list')
      expect(listB.find((server) => server.id === official.id)?.tags).toEqual(['deutsch', 'vanilla'])

      const own = await callL(env.b, 'pc-b', 'servers.createOwn', {
        name: 'Mitgliederwelt',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25566,
        queryPort: 25566,
        description: 'Von Mitglied B',
        gameMode: '',
        tags: ['pvp']
      })
      const listA = await callL(env.a, 'pc-a', 'servers.list')
      const seenOwn = listA.find((server) => server.id === own.id)
      expect(seenOwn?.ownerUsername).toBe('mitglied')
      expect(seenOwn?.tags).toEqual(['pvp'])

      const message = await callL(env.b, 'pc-b', 'chat.send', { body: 'Hallo von PC B' })
      const chatA = await callL(env.a, 'pc-a', 'chat.list', { limit: 10 })
      expect(chatA.messages.some((entry) => entry.id === message.id)).toBe(true)

      const proposal = await callL(env.b, 'pc-b', 'proposals.create', {
        name: 'Rust-Vorschlag',
        gameId: 'rust',
        host: '127.0.0.1',
        port: 28015,
        queryPort: 28016,
        description: '',
        gameMode: ''
      })
      await callL(env.a, 'pc-a', 'proposals.vote', { id: proposal.id, vote: true })
      const proposalsB = await callL(env.b, 'pc-b', 'proposals.list')
      expect(proposalsB.find((entry) => entry.id === proposal.id)?.voteCount).toBe(1)

      await callL(env.a, 'pc-a', 'news.create', {
        type: 'news',
        title: 'Neuigkeit von PC A',
        summary: '',
        body: 'Ein wichtiger Beitrag, der auf allen PCs erscheint.',
        imageUrl: null,
        eventStart: null,
        eventEnd: null,
        location: null,
        pinned: false,
        published: true
      })
      const newsB = await callL(env.b, 'pc-b', 'news.list', {})
      expect(newsB.some((post) => post.title === 'Neuigkeit von PC A')).toBe(true)

      await callL(env.a, 'pc-a', 'maintenance.set', { active: true, message: 'Wartung läuft' })
      const bootMaintenance = await callL(env.b, 'pc-b', 'app.bootstrap')
      expect(bootMaintenance.maintenance.active).toBe(true)
      await expect(callL(env.b, 'pc-b', 'connect.server', { id: official.id })).rejects.toMatchObject({ code: 'CONFLICT' })
      await callL(env.a, 'pc-a', 'maintenance.set', { active: false })

      const exported = await callL(env.a, 'pc-a', 'data.export')
      expect(exported.canceled).toBe(false)
      expect(exported.scope).toBe('full')
      expect(env.platformA.savedJson?.json).toContain('Auftakt-Server')
      expect(env.platformA.savedJson?.json).toContain('Mitgliederwelt')

      // A backup exported through the launcher can be imported again by an admin (duplicates are skipped).
      env.platformA.importJson = env.platformA.savedJson?.json ?? ''
      const imported = await callL(env.a, 'pc-a', 'data.import')
      expect(imported.canceled).toBe(false)
      expect(imported.summary).toContain('importiert')
      await expect(callL(env.b, 'pc-b', 'data.import')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      await env.cleanup()
    }
  })

  it('zeigt live, wer online ist, was gespielt wird und wer eine Gruppe sucht', async () => {
    const env = await setupCommunity()
    try {
      await startTwoLaunchers(env)
      const server = await callL(env.a, 'pc-a', 'servers.create', OFFICIAL_INPUT)

      let listA = await callL(env.a, 'pc-a', 'presence.list')
      expect(listA.map((entry) => entry.username).sort()).toEqual(['admin', 'mitglied'])
      expect(listA.find((entry) => entry.username === 'mitglied')?.activity).toBeNull()

      const result = await callL(env.b, 'pc-b', 'connect.server', { id: server.id })
      expect(result.ok).toBe(true)
      expect(env.platformB.calls.some((entry) => entry.type === 'openExternal' && entry.value === 'minecraft://')).toBe(true)

      listA = await callL(env.a, 'pc-a', 'presence.list')
      const memberEntry = listA.find((entry) => entry.username === 'mitglied')
      expect(memberEntry?.activity).toMatchObject({
        serverId: server.id,
        gameId: 'minecraft',
        serverName: 'Auftakt-Server',
        host: '127.0.0.1',
        port: 25565
      })
      expect(listA[0]?.username).toBe('mitglied')

      const recentB = await callL(env.b, 'pc-b', 'connections.recent')
      expect(recentB[0]).toMatchObject({ serverId: server.id, success: true })

      await waitFor(() => env.eventsA.some((entry) => entry.event === 'presence:changed'))

      const lfgList = await callL(env.a, 'pc-a', 'presence.setLookingForGroup', { enabled: true })
      expect(lfgList.find((entry) => entry.username === 'admin')?.lookingForGroup).toBe(true)

      await callL(env.b, 'pc-b', 'auth.logout')
      listA = await callL(env.a, 'pc-a', 'presence.list')
      expect(listA.map((entry) => entry.username)).toEqual(['admin'])

      await callL(env.b, 'pc-b', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })
      listA = await callL(env.a, 'pc-a', 'presence.list')
      const backOnline = listA.find((entry) => entry.username === 'mitglied')
      expect(backOnline).toBeDefined()
      expect(backOnline?.activity).toBeNull()
      expect(backOnline?.lookingForGroup).toBe(false)

      await callL(env.a, 'pc-a', 'presence.setActivity', { serverId: null })
      await expect(callL(env.a, 'pc-a', 'presence.setActivity', { serverId: 99999 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await callL(env.a, 'pc-a', 'presence.list')).find((entry) => entry.username === 'admin')?.activity).toBeNull()
    } finally {
      await env.cleanup()
    }
  })

  it('synchronisiert Empfehlungen und schützt eigene Server', async () => {
    const env = await setupCommunity()
    try {
      await startTwoLaunchers(env)
      const official = await callL(env.a, 'pc-a', 'servers.create', OFFICIAL_INPUT)
      const own = await callL(env.b, 'pc-b', 'servers.createOwn', {
        name: 'Mitgliederwelt',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25567,
        queryPort: 25567,
        description: '',
        gameMode: '',
        tags: ['einsteigerfreundlich', 'whitelist']
      })
      expect(own.reviewStatus).toBe('pending')
      await callL(env.a, 'pc-a', 'servers.approve', { id: own.id })

      await expect(
        callL(env.b, 'pc-b', 'servers.setRecommendation', { id: own.id, recommended: true })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })

      const recommended = await callL(env.b, 'pc-b', 'servers.setRecommendation', { id: official.id, recommended: true })
      expect(recommended).toEqual({ ok: true, recommended: true })

      const listB = await callL(env.b, 'pc-b', 'servers.list')
      expect(listB.find((entry) => entry.id === official.id)).toMatchObject({ recommendCount: 1, hasRecommended: true })
      const listA = await callL(env.a, 'pc-a', 'servers.list')
      expect(listA.find((entry) => entry.id === official.id)).toMatchObject({ recommendCount: 1, hasRecommended: false })

      await waitFor(() =>
        env.eventsA.some(
          (entry) => entry.event === 'servers:changed' && (entry.payload as { action?: string }).action === 'recommended'
        )
      )

      // Repeated recommendations do not count twice.
      await callL(env.b, 'pc-b', 'servers.setRecommendation', { id: official.id, recommended: true })
      expect((await callL(env.b, 'pc-b', 'servers.list')).find((entry) => entry.id === official.id)?.recommendCount).toBe(1)

      await callL(env.b, 'pc-b', 'servers.setRecommendation', { id: official.id, recommended: false })
      expect((await callL(env.a, 'pc-a', 'servers.list')).find((entry) => entry.id === official.id)?.recommendCount).toBe(0)

      // Admins may recommend member servers, just not their own.
      await callL(env.a, 'pc-a', 'servers.setRecommendation', { id: own.id, recommended: true })
      const ownSeenByB = (await callL(env.b, 'pc-b', 'servers.list')).find((entry) => entry.id === own.id)
      expect(ownSeenByB).toMatchObject({ recommendCount: 1, hasRecommended: false })

      await expect(
        callL(env.a, 'pc-a', 'servers.setRecommendation', { id: 99999, recommended: true })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    } finally {
      await env.cleanup()
    }
  })

  it('hält Startpfade lokal und teilt die Spielkonfiguration', async () => {
    const env = await setupCommunity()
    try {
      await startTwoLaunchers(env)
      await callL(env.a, 'pc-a', 'games.update', {
        id: 'minecraft',
        input: { launchPath: 'C:\\Java\\bin\\javaw.exe' }
      })
      expect((await callL(env.a, 'pc-a', 'games.list')).find((game) => game.id === 'minecraft')?.launchPath).toBe(
        'C:\\Java\\bin\\javaw.exe'
      )
      expect((await callL(env.b, 'pc-b', 'games.list')).find((game) => game.id === 'minecraft')?.launchPath).toBeNull()

      await callL(env.a, 'pc-a', 'games.update', { id: 'ark', input: { enabled: false } })
      expect((await callL(env.b, 'pc-b', 'games.list')).find((game) => game.id === 'ark')?.enabled).toBe(false)

      await expect(
        callL(env.b, 'pc-b', 'games.update', { id: 'minecraft', input: { launchPath: 'C:\\Users\\B\\javaw.exe' } })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect((await callL(env.b, 'pc-b', 'games.list')).find((game) => game.id === 'minecraft')?.launchPath).toBeNull()
      expect((await callL(env.a, 'pc-a', 'games.list')).find((game) => game.id === 'minecraft')?.launchPath).toBe(
        'C:\\Java\\bin\\javaw.exe'
      )
    } finally {
      await env.cleanup()
    }
  })

  it('richtet die Adresse des Community-Dienstes ein und schützt sie vor Mitgliedern', async () => {
    const communityDb = await initializeDatabase({ filePath: null, wasmPath: WASM_PATH })
    const running = await startCommunityServer({ db: communityDb, appVersion: 'test', host: '127.0.0.1', port: 0 })
    const db = await initializeDatabase({ filePath: null, wasmPath: WASM_PATH })
    const core = new LauncherCore({ db, platform: createPlatform(), appVersion: 'test' })
    try {
      await expect(core.handle('app.bootstrap', undefined, { clientId: 'client-1' })).rejects.toMatchObject({
        code: 'UNAVAILABLE'
      })
      expect((await core.handle('system.getCommunityUrl', undefined, { clientId: 'client-1' })).url).toBe('')

      await expect(
        core.handle('system.setCommunityUrl', { url: 'ftp://example.com' }, { clientId: 'client-1' })
      ).rejects.toMatchObject({ code: 'VALIDATION' })

      const saved = await core.handle('system.setCommunityUrl', { url: `${running.url}/` }, { clientId: 'client-1' })
      expect(saved.url).toBe(running.url)
      const boot = await core.handle('app.bootstrap', undefined, { clientId: 'client-1' })
      expect(boot.communityUrl).toBe(running.url)

      await core.handle(
        'auth.setupAdmin',
        { username: 'admin', displayName: 'Admin Beere', password: ADMIN_PASSWORD },
        { clientId: 'client-1' }
      )
      await core.handle(
        'auth.register',
        { username: 'mitglied', displayName: 'Mitglied Beere', password: MEMBER_PASSWORD },
        { clientId: 'client-2' }
      )

      await expect(
        core.handle('system.setCommunityUrl', { url: 'http://127.0.0.1:1' }, { clientId: 'client-2' })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })

      const changed = await core.handle('system.setCommunityUrl', { url: 'http://127.0.0.1:1' }, { clientId: 'client-1' })
      expect(changed.url).toBe('http://127.0.0.1:1')
      await expect(core.handle('app.bootstrap', undefined, { clientId: 'client-1' })).rejects.toMatchObject({
        code: 'UNAVAILABLE'
      })
    } finally {
      core.dispose()
      await running.close()
      db.close()
      communityDb.close()
    }
  })

  it('weist lokale Methoden und ungültige Client-Token am Community-Dienst ab', async () => {
    const env = await setupCommunity()
    try {
      const health = (await (await fetch(`${env.url}/health`)).json()) as { ok: boolean; service: string }
      expect(health.ok).toBe(true)
      expect(health.service).toBe('beerenbande-community')

      const invoke = async (method: string, token: string): Promise<unknown> => {
        const response = await fetch(`${env.url}/invoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bb-client': token },
          body: JSON.stringify({ method, params: { id: 1 } })
        })
        return await response.json()
      }

      expect(await invoke('connect.server', 'a'.repeat(64))).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
      expect(await invoke('updates.install', 'a'.repeat(64))).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
      expect(await invoke('auth.me', 'short')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })
      expect(await invoke('data.exportBundle', 'b'.repeat(64))).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })
      expect(await invoke('connections.log', 'b'.repeat(64))).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })
    } finally {
      await env.cleanup()
    }
  })
})
