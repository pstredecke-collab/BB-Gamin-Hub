import { afterEach, describe, expect, it } from 'vitest'
import type { OwnServerInput, ServerInput } from '@shared/types'
import { AppCore } from '../src/main/core'
import { ADMIN_PASSWORD, MEMBER_PASSWORD, call, closeCore, createTestCore, registerMember, setupAdmin, type TestCore } from './helpers'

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
    name: 'Mitglieder-Server',
    gameId: 'minecraft',
    host: '127.0.0.1',
    port: 25700,
    queryPort: 25700,
    description: 'Unser eigener Server',
    gameMode: 'Survival',
    ...overrides
  }
}

function serverInput(overrides: Partial<ServerInput> = {}): ServerInput {
  return { ...ownInput(overrides), enabled: overrides.enabled ?? true }
}

describe('Server von Mitgliedern', () => {
  it('erlaubt allen angemeldeten Mitgliedern eigene Server im Tab „Server von Mitgliedern“', async () => {
    const { core, events } = await fresh()
    const member = await registerMember(core)

    await expect(call(core, 'anon-client', 'servers.createOwn', ownInput())).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    // Offizielle Server bleiben Administratoren vorbehalten.
    await expect(call(core, 'member-client', 'servers.create', serverInput())).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const created = await call(
      core,
      'member-client',
      'servers.createOwn',
      ownInput({ name: '  Unser Survival  ', host: 'Play.Example.COM', gameMode: '  Survival  ' })
    )
    expect(created).toMatchObject({
      name: 'Unser Survival',
      gameId: 'minecraft',
      host: 'play.example.com',
      port: 25700,
      queryPort: 25700,
      description: 'Unser eigener Server',
      gameMode: 'Survival',
      enabled: true,
      favorite: false,
      ownerId: member.id,
      ownerName: 'Mitglied Beere',
      ownerUsername: 'mitglied',
      reviewStatus: 'pending'
    })
    expect(events.filter((entry) => entry.event === 'servers:changed').at(-1)).toEqual({
      event: 'servers:changed',
      payload: { id: created.id, action: 'created' }
    })

    // Mitglieder-Einträge erscheinen erst nach der Freigabe durch einen Administrator.
    const approved = await call(core, 'admin-client', 'servers.approve', { id: created.id })
    expect(approved).toMatchObject({ id: created.id, reviewStatus: 'approved', ownerUsername: 'mitglied' })
    await expect(call(core, 'member-client', 'servers.approve', { id: created.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Offizielle Server haben keinen Mitglieder-Besitzer.
    const official = await call(
      core,
      'admin-client',
      'servers.create',
      serverInput({ name: 'Offiziell', host: '127.0.0.1', port: 25701, queryPort: 25701 })
    )
    expect(official).toMatchObject({ enabled: true, ownerId: null, ownerName: null, ownerUsername: null })

    // Auch Admins können im Mitglieder-Tab einen eigenen Server eintragen.
    const adminOwn = await call(
      core,
      'admin-client',
      'servers.createOwn',
      ownInput({ name: 'Admin-Server', host: '127.0.0.1', port: 25702, queryPort: 25702 })
    )
    expect(adminOwn).toMatchObject({ ownerId: 1, ownerName: 'Admin Beere', ownerUsername: 'admin', reviewStatus: 'approved' })

    // Alle Mitglieder sehen die Server inklusive Besitzerkennung.
    const list = await call(core, 'member-client', 'servers.list')
    expect(list.find((entry) => entry.id === created.id)).toMatchObject({ ownerUsername: 'mitglied', ownerId: member.id })
    expect(list.find((entry) => entry.id === official.id)).toMatchObject({ ownerId: null, ownerUsername: null })
    expect(list.find((entry) => entry.id === adminOwn.id)).toMatchObject({ ownerUsername: 'admin' })
  })

  it('prüft Eingaben, Spiele und doppelte Adressen', async () => {
    const { core } = await fresh()
    await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    await expect(call(core, 'member-client', 'servers.createOwn', ownInput({ name: 'A' }))).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'member-client', 'servers.createOwn', ownInput({ host: 'https://evil.example' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'servers.createOwn', ownInput({ host: 'böser host' }))).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'servers.createOwn', ownInput({ port: 70000 }))).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'member-client', 'servers.createOwn', ownInput({ queryPort: 0 }))).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'member-client', 'servers.createOwn', { ...ownInput(), enabled: true } as never)
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'member-client', 'servers.createOwn', { ...ownInput(), extra: 'x' } as never)).rejects.toMatchObject({
      code: 'VALIDATION'
    })

    // Deaktivierte Spiele sind gesperrt.
    await call(core, 'admin-client', 'games.update', { id: 'rust', input: { enabled: false } })
    await expect(
      call(core, 'member-client', 'servers.createOwn', ownInput({ gameId: 'rust', port: 28015, queryPort: 28016 }))
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await call(core, 'admin-client', 'games.update', { id: 'rust', input: { enabled: true } })

    await call(core, 'member-client', 'servers.createOwn', ownInput({ name: 'Erster', port: 25731, queryPort: 25731 }))
    await expect(
      call(core, 'member2-client', 'servers.createOwn', ownInput({ name: 'Doppelt', port: 25731, queryPort: 25731 }))
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    // Auch offizielle Server blockieren dieselbe Adresse.
    await call(core, 'admin-client', 'servers.create', serverInput({ name: 'Offiziell', port: 25732, queryPort: 25732 }))
    await expect(
      call(core, 'member-client', 'servers.createOwn', ownInput({ name: 'Doppelt offiziell', port: 25732, queryPort: 25732 }))
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    expect(await call(core, 'admin-client', 'servers.list')).toHaveLength(2)
  })

  it('beschränkt Bearbeiten und Löschen auf Eigentümer und Administratoren', async () => {
    const { core, events } = await fresh()
    const member = await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    const official = await call(
      core,
      'admin-client',
      'servers.create',
      serverInput({ name: 'Offiziell', port: 25741, queryPort: 25741 })
    )
    const own = await call(core, 'member-client', 'servers.createOwn', ownInput({ name: 'Mein Server', port: 25742, queryPort: 25742 }))

    // Offizielle Server und fremde Einträge sind geschützt.
    await expect(
      call(core, 'member-client', 'servers.update', {
        id: official.id,
        input: serverInput({ name: 'Geändert', port: 25741, queryPort: 25741 })
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'member-client', 'servers.delete', { id: official.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      call(core, 'member2-client', 'servers.update', {
        id: own.id,
        input: serverInput({ name: 'Fremd', port: 25742, queryPort: 25742 })
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'member2-client', 'servers.delete', { id: own.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Der Eigentümer darf ändern, „enabled“ bleibt aber unter Kontrolle der Administration.
    const updated = await call(core, 'member-client', 'servers.update', {
      id: own.id,
      input: serverInput({ name: 'Mein Server neu', port: 25742, queryPort: 25742, description: 'Neue Beschreibung', enabled: false })
    })
    expect(updated).toMatchObject({
      name: 'Mein Server neu',
      description: 'Neue Beschreibung',
      enabled: true,
      ownerId: member.id,
      ownerUsername: 'mitglied',
      reviewStatus: 'pending'
    })
    expect(events.filter((entry) => entry.event === 'servers:changed').at(-1)).toEqual({
      event: 'servers:changed',
      payload: { id: own.id, action: 'updated' }
    })

    const disabled = await call(core, 'admin-client', 'servers.update', {
      id: own.id,
      input: serverInput({ name: 'Mein Server neu', port: 25742, queryPort: 25742, description: 'Neue Beschreibung', enabled: false })
    })
    expect(disabled).toMatchObject({ enabled: false, reviewStatus: 'pending' })
    const stillDisabled = await call(core, 'member-client', 'servers.update', {
      id: own.id,
      input: serverInput({ name: 'Mein Server neu 2', port: 25742, queryPort: 25742, enabled: true })
    })
    expect(stillDisabled).toMatchObject({ name: 'Mein Server neu 2', enabled: false, ownerId: member.id, reviewStatus: 'pending' })
    await expect(call(core, 'member-client', 'connect.server', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    const approvedAfterEdit = await call(core, 'admin-client', 'servers.approve', { id: own.id })
    expect(approvedAfterEdit).toMatchObject({ enabled: false, reviewStatus: 'approved' })
    const refused = await call(core, 'member-client', 'connect.server', { id: own.id })
    expect(refused.ok).toBe(false)

    // Admins dürfen Mitglieder-Server bearbeiten; die Besitzerkennung bleibt erhalten.
    const adminEdited = await call(core, 'admin-client', 'servers.update', {
      id: own.id,
      input: serverInput({ name: 'Von Admin geändert', port: 25742, queryPort: 25742, enabled: true })
    })
    expect(adminEdited).toMatchObject({ enabled: true, ownerId: member.id, ownerUsername: 'mitglied' })

    // Eigene Server darf das Mitglied löschen, fremde nicht.
    const other = await call(core, 'member2-client', 'servers.createOwn', ownInput({ name: 'Server Zwei', port: 25743, queryPort: 25743 }))
    await expect(call(core, 'member-client', 'servers.delete', { id: other.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await call(core, 'member2-client', 'servers.delete', { id: other.id })
    expect(events.filter((entry) => entry.event === 'servers:changed').at(-1)).toEqual({
      event: 'servers:changed',
      payload: { id: other.id, action: 'deleted' }
    })
    expect((await call(core, 'admin-client', 'servers.list')).some((entry) => entry.id === other.id)).toBe(false)
    await expect(call(core, 'member2-client', 'servers.delete', { id: other.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(call(core, 'member2-client', 'servers.update', { id: 99999, input: serverInput() })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })

    // Admin darf auch fremde Mitglieder-Server löschen.
    await call(core, 'admin-client', 'servers.delete', { id: own.id })
    expect((await call(core, 'member-client', 'servers.list')).some((entry) => entry.id === own.id)).toBe(false)
  })

  it('integriert Mitglieder-Server in Favoriten, Verbindung, Vorschläge und Neustart', async () => {
    const test = await fresh()
    const { core, db, platform } = test
    const member = await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    const own = await call(
      core,
      'member-client',
      'servers.createOwn',
      ownInput({ name: 'Mitglieder-Server', port: 25751, queryPort: 25751 })
    )
    expect(own.reviewStatus).toBe('pending')

    // Andere Mitglieder sehen einen Server in Prüfung noch nicht und können ihn nicht favorisieren.
    expect((await call(core, 'member2-client', 'servers.list')).some((entry) => entry.id === own.id)).toBe(false)
    await expect(call(core, 'member2-client', 'servers.setFavorite', { id: own.id, favorite: true })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    const approved = await call(core, 'admin-client', 'servers.approve', { id: own.id })
    expect(approved.reviewStatus).toBe('approved')
    expect((await call(core, 'member2-client', 'servers.list')).some((entry) => entry.id === own.id)).toBe(true)
    await expect(call(core, 'admin-client', 'servers.approve', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(call(core, 'admin-client', 'servers.reject', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })

    await call(core, 'admin-client', 'servers.setFavorite', { id: own.id, favorite: true })
    expect((await call(core, 'admin-client', 'servers.list')).find((entry) => entry.id === own.id)?.favorite).toBe(true)
    expect((await call(core, 'member-client', 'servers.list')).find((entry) => entry.id === own.id)?.favorite).toBe(false)

    // Mitglieder-Server lassen sich verbinden und blockieren dieselbe Adresse für Vorschläge.
    const connected = await call(core, 'member-client', 'connect.server', { id: own.id })
    expect(connected.ok).toBe(true)
    expect(connected.address).toBe('127.0.0.1:25751')
    expect(platform.clipboard.at(-1)).toBe('127.0.0.1:25751')
    await expect(
      call(core, 'member2-client', 'proposals.create', ownInput({ name: 'Doppelter Vorschlag', port: 25751, queryPort: 25751 }))
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    // Nach dem Löschen ist die Adresse für einen Vorschlag wieder frei.
    await call(core, 'member-client', 'servers.delete', { id: own.id })
    const proposal = await call(
      core,
      'member2-client',
      'proposals.create',
      ownInput({ name: 'Vorschlag nach Löschen', port: 25751, queryPort: 25751 })
    )
    expect(proposal.status).toBe('open')

    // Besitzerkennung und Rechte bleiben über einen Neustart erhalten.
    const persisted = await call(
      core,
      'member-client',
      'servers.createOwn',
      ownInput({ name: 'Bleibt bestehen', port: 25752, queryPort: 25752 })
    )
    test.core.dispose()
    const restarted = new AppCore({ db, platform, appVersion: '1.0.0-test' })
    test.core = restarted
    await call(restarted, 'admin-client', 'auth.login', { username: 'admin', password: ADMIN_PASSWORD })
    await call(restarted, 'member-client', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })
    await call(restarted, 'member2-client', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })

    const afterRestart = await call(restarted, 'member-client', 'servers.list')
    expect(afterRestart.find((entry) => entry.id === persisted.id)).toMatchObject({
      ownerId: member.id,
      ownerUsername: 'mitglied',
      ownerName: 'Mitglied Beere'
    })
    await expect(call(restarted, 'member2-client', 'servers.delete', { id: persisted.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(restarted, 'member-client', 'servers.delete', { id: persisted.id })).resolves.toEqual({ ok: true })
    expect((await call(restarted, 'member2-client', 'servers.list')).some((entry) => entry.id === persisted.id)).toBe(false)
  })
})
