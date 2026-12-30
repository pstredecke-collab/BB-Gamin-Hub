import { afterEach, describe, expect, it } from 'vitest'
import { AppCore } from '../src/main/core'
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

describe('Wartungsmodus', () => {
  it('startet und beendet den Wartungsmodus nur für Administratoren und meldet ihn an alle', async () => {
    const { core, events } = await fresh()
    await registerMember(core)

    const initial = await call(core, 'anon-client', 'app.bootstrap')
    expect(initial.maintenance).toEqual({ active: false, message: '', startedAt: null, startedBy: null })

    await expect(call(core, 'anon-client', 'maintenance.set', { active: true })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'member-client', 'maintenance.set', { active: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(events.filter((entry) => entry.event === 'maintenance:update')).toHaveLength(0)

    const started = await call(core, 'admin-client', 'maintenance.set', { active: true, message: '  Wir updaten die Server.  ' })
    expect(started.active).toBe(true)
    expect(started.message).toBe('Wir updaten die Server.')
    expect(started.startedBy).toBe('Admin Beere')
    expect(started.startedAt).toBeTruthy()
    expect(Number.isNaN(Date.parse(started.startedAt ?? ''))).toBe(false)
    expect(events.at(-1)).toEqual({ event: 'maintenance:update', payload: started })

    // Alle sehen den Wartungsmodus – auch ohne Anmeldung (Anmeldeseite).
    const forMember = await call(core, 'member-client', 'app.bootstrap')
    expect(forMember.maintenance).toEqual(started)
    const forAnonymous = await call(core, 'anon-client', 'app.bootstrap')
    expect(forAnonymous.maintenance.active).toBe(true)

    // Nachricht ändern: Startzeit und Starter bleiben erhalten.
    const updated = await call(core, 'admin-client', 'maintenance.set', { active: true, message: 'Noch 10 Minuten.' })
    expect(updated.active).toBe(true)
    expect(updated.message).toBe('Noch 10 Minuten.')
    expect(updated.startedAt).toBe(started.startedAt)
    expect(updated.startedBy).toBe('Admin Beere')
    expect(events.at(-1)).toEqual({ event: 'maintenance:update', payload: updated })

    const stopped = await call(core, 'admin-client', 'maintenance.set', { active: false })
    expect(stopped).toEqual({ active: false, message: '', startedAt: null, startedBy: null })
    expect(events.at(-1)).toEqual({ event: 'maintenance:update', payload: stopped })
    expect((await call(core, 'anon-client', 'app.bootstrap')).maintenance.active).toBe(false)
  })

  it('validiert die Eingabe und behält den Wartungsmodus über einen Neustart hinweg', async () => {
    const test = await fresh()
    const { core, db, platform } = test

    await expect(call(core, 'admin-client', 'maintenance.set', { active: 'ja' } as never)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'maintenance.set', { active: true, message: 'x'.repeat(301) })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'admin-client', 'maintenance.set', { active: true, extra: 1 } as never)).rejects.toMatchObject({
      code: 'VALIDATION'
    })

    const started = await call(core, 'admin-client', 'maintenance.set', { active: true })
    expect(started.active).toBe(true)
    expect(started.message).toBe('')

    // Wie nach einem Neustart: neuer AppCore auf derselben Datenbank.
    test.core.dispose()
    const restarted = new AppCore({ db, platform, appVersion: '1.0.0-test' })
    test.core = restarted
    expect((await call(restarted, 'anon-client', 'app.bootstrap')).maintenance).toEqual(started)
  })

  it('sperrt während der Wartung das Verbinden und gibt es danach wieder frei', async () => {
    const test = await fresh()
    const { core, platform } = test
    await registerMember(core)
    const server = await call(core, 'admin-client', 'servers.create', {
      name: 'Test Server',
      gameId: 'minecraft',
      host: '127.0.0.1',
      port: 25573,
      queryPort: 25573,
      description: '',
      gameMode: '',
      enabled: true
    })

    await call(core, 'admin-client', 'maintenance.set', { active: true, message: 'Update läuft.' })
    platform.calls.length = 0
    await expect(call(core, 'member-client', 'connect.server', { id: server.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(call(core, 'admin-client', 'connect.server', { id: server.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(platform.calls).toEqual([])
    expect(await call(core, 'admin-client', 'connections.recent')).toEqual([])

    await call(core, 'admin-client', 'maintenance.set', { active: false })
    const connect = await call(core, 'member-client', 'connect.server', { id: server.id })
    expect(connect.ok).toBe(true)
    expect(platform.calls.map((entry) => entry.type)).toEqual(['clipboard', 'openExternal'])
  })
})
