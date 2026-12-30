import { afterEach, describe, expect, it } from 'vitest'
import type { OwnServerInput } from '@shared/types'
import { AppCore } from '../src/main/core'
import { MEMBER_PASSWORD, call, closeCore, createTestCore, registerMember, setupAdmin, type TestCore } from './helpers'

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

function ownInput(overrides: Partial<OwnServerInput> = {}): OwnServerInput {
  return {
    name: 'Status-Server',
    gameId: 'minecraft',
    host: '127.0.0.1',
    port: 25810,
    queryPort: 25810,
    description: 'Server mit Status',
    gameMode: 'Survival',
    ...overrides
  }
}

describe('Serverstatus (Wartung, Aufbau, Testphase …)', () => {
  it('lässt Eigentümer und Admins den Status setzen, ohne die Freigabe zurückzusetzen', async () => {
    const test = await fresh()
    const { core, events } = test
    const member = await registerMember(core)
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')
    const own = await call(core, 'member-client', 'servers.createOwn', ownInput())
    expect(own).toMatchObject({ reviewStatus: 'pending', condition: 'normal', conditionNote: '' })

    // In Prüfung darf der Status noch nicht gesetzt werden – auch nicht vom Admin.
    await expect(call(core, 'member-client', 'servers.setStatus', { id: own.id, condition: 'maintenance' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    await expect(call(core, 'admin-client', 'servers.setStatus', { id: own.id, condition: 'maintenance' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })

    await call(core, 'admin-client', 'servers.approve', { id: own.id })
    const official = await call(core, 'admin-client', 'servers.create', {
      ...ownInput({ name: 'Offizieller Server', port: 25811, queryPort: 25811 }),
      enabled: true
    })

    // Nur der Eigentümer (oder ein Admin) darf den Status seines Servers ändern.
    await expect(call(core, 'member2-client', 'servers.setStatus', { id: own.id, condition: 'beta' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'member-client', 'servers.setStatus', { id: official.id, condition: 'beta' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'anon-client', 'servers.setStatus', { id: own.id, condition: 'beta' })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    })

    const updated = await call(core, 'member-client', 'servers.setStatus', {
      id: own.id,
      condition: 'maintenance',
      note: '  Neue Map ab Freitag  '
    })
    expect(updated).toMatchObject({
      id: own.id,
      condition: 'maintenance',
      conditionNote: 'Neue Map ab Freitag',
      reviewStatus: 'approved',
      ownerId: member.id,
      enabled: true
    })
    expect(events.filter((entry) => entry.event === 'servers:changed').at(-1)).toEqual({
      event: 'servers:changed',
      payload: { id: own.id, action: 'status' }
    })

    // Andere Mitglieder sehen den Status, dürfen aber nichts ändern; die Freigabe bleibt bestehen.
    const visibleForMember2 = (await call(core, 'member2-client', 'servers.list')).find((entry) => entry.id === own.id)
    expect(visibleForMember2).toMatchObject({
      condition: 'maintenance',
      conditionNote: 'Neue Map ab Freitag',
      reviewStatus: 'approved'
    })

    // Admins dürfen den Status jedes Servers setzen (auch eigener/offizieller Server).
    const adminSet = await call(core, 'admin-client', 'servers.setStatus', {
      id: own.id,
      condition: 'building',
      note: 'Umbau läuft'
    })
    expect(adminSet).toMatchObject({ condition: 'building', conditionNote: 'Umbau läuft', reviewStatus: 'approved' })
    const officialSet = await call(core, 'admin-client', 'servers.setStatus', { id: official.id, condition: 'beta' })
    expect(officialSet).toMatchObject({ condition: 'beta', conditionNote: '' })

    // Validierung.
    await expect(
      call(core, 'member-client', 'servers.setStatus', { id: own.id, condition: 'wartung' as never })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'member-client', 'servers.setStatus', { id: own.id, condition: 'maintenance', note: 'x'.repeat(101) })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'member-client', 'servers.setStatus', { id: 99999, condition: 'maintenance' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })

    // Bleibt nach einem Neustart erhalten.
    test.core.dispose()
    const restarted = new AppCore({ db: test.db, platform: test.platform, appVersion: '1.0.0-test' })
    test.core = restarted
    await call(restarted, 'member-client', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })
    await call(restarted, 'member2-client', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })
    const persisted = (await call(restarted, 'member2-client', 'servers.list')).find((entry) => entry.id === own.id)
    expect(persisted).toMatchObject({ condition: 'building', conditionNote: 'Umbau läuft', reviewStatus: 'approved' })
    expect(member.id).toBeLessThan(member2.id)
  })

  it('sperrt Verbindungen bei Wartung, Aufbau, Voll und Pausiert – Testphase bleibt verbunden', async () => {
    const { core } = await fresh()
    await registerMember(core)
    const own = await call(core, 'member-client', 'servers.createOwn', ownInput())
    await call(core, 'admin-client', 'servers.approve', { id: own.id })

    const initial = await call(core, 'member-client', 'connect.server', { id: own.id })
    expect(initial.ok).toBe(true)

    for (const condition of ['maintenance', 'building', 'full', 'paused'] as const) {
      await call(core, 'member-client', 'servers.setStatus', { id: own.id, condition })
      await expect(call(core, 'member-client', 'connect.server', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    }

    const beta = await call(core, 'member-client', 'servers.setStatus', {
      id: own.id,
      condition: 'beta',
      note: 'Testwochenende'
    })
    expect(beta).toMatchObject({ condition: 'beta', conditionNote: 'Testwochenende' })
    const betaConnect = await call(core, 'member-client', 'connect.server', { id: own.id })
    expect(betaConnect.ok).toBe(true)

    const normal = await call(core, 'member-client', 'servers.setStatus', { id: own.id, condition: 'normal', note: '' })
    expect(normal).toMatchObject({ condition: 'normal', conditionNote: '' })
    expect((await call(core, 'member-client', 'connect.server', { id: own.id })).ok).toBe(true)
  })
})
