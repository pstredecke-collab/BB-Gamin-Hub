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
    name: 'Whitelist-Server',
    gameId: 'minecraft',
    host: '127.0.0.1',
    port: 25820,
    queryPort: 25820,
    description: 'Server mit Zugriffsregeln',
    gameMode: 'Survival',
    ...overrides
  }
}

describe('Serverzugriff (Whitelist, Passwortschutz, Anfragen)', () => {
  it('lässt nur Eigentümer und Admins die Zugriffsart setzen und zeigt Adresse samt Hinweis', async () => {
    const test = await fresh()
    const { core, events, platform } = test
    const member = await registerMember(core)
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')

    const created = await call(core, 'member-client', 'servers.createOwn', ownInput())
    expect(created).toMatchObject({
      accessMode: 'open',
      accessNote: '',
      viewerAccess: null,
      pendingAccessCount: 0,
      reviewStatus: 'pending'
    })

    // In Prüfung darf der Zugang noch nicht gesetzt werden – auch nicht vom Eigentümer.
    await expect(
      call(core, 'member-client', 'servers.setAccess', { id: created.id, mode: 'whitelist' })
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    await call(core, 'admin-client', 'servers.approve', { id: created.id })

    // Nur Eigentümer oder Admin; Gäste und andere Mitglieder nicht.
    await expect(
      call(core, 'member2-client', 'servers.setAccess', { id: created.id, mode: 'whitelist' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      call(core, 'anon-client', 'servers.setAccess', { id: created.id, mode: 'whitelist' })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })

    const updated = await call(core, 'member-client', 'servers.setAccess', {
      id: created.id,
      mode: 'whitelist',
      note: '  Bitte zuerst die Regeln lesen  '
    })
    expect(updated).toMatchObject({
      id: created.id,
      accessMode: 'whitelist',
      accessNote: 'Bitte zuerst die Regeln lesen',
      reviewStatus: 'approved',
      ownerId: member.id
    })
    expect(events.filter((entry) => entry.event === 'servers:access').at(-1)).toEqual({
      event: 'servers:access',
      payload: { serverId: created.id }
    })

    // Validierung.
    await expect(
      call(core, 'member-client', 'servers.setAccess', { id: created.id, mode: 'geheim' as never })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'member-client', 'servers.setAccess', { id: created.id, mode: 'password', note: 'x'.repeat(161) })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Andere Mitglieder sehen Zugriffsart, Hinweis und Adresse (IP), aber keinen Zugriff.
    const forMember2 = (await call(core, 'member2-client', 'servers.list')).find((entry) => entry.id === created.id)
    expect(forMember2).toMatchObject({
      accessMode: 'whitelist',
      accessNote: 'Bitte zuerst die Regeln lesen',
      host: '127.0.0.1',
      port: 25820,
      viewerAccess: null
    })

    // Offizieller Server (ohne Eigentümer): nur Admins verwalten den Zugang.
    const official = await call(core, 'admin-client', 'servers.create', {
      ...ownInput({ name: 'Offizieller Passwort-Server', port: 25821, queryPort: 25821 }),
      enabled: true
    })
    expect(official).toMatchObject({ accessMode: 'open', accessNote: '', viewerAccess: null, pendingAccessCount: 0 })
    await expect(
      call(core, 'member-client', 'servers.setAccess', { id: official.id, mode: 'password' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const officialPassword = await call(core, 'admin-client', 'servers.setAccess', {
      id: official.id,
      mode: 'password',
      note: 'Passwort gibt es nach Annahme'
    })
    expect(officialPassword).toMatchObject({
      accessMode: 'password',
      accessNote: 'Passwort gibt es nach Annahme',
      pendingAccessCount: 0
    })
    const officialForMember = (await call(core, 'member-client', 'servers.list')).find((entry) => entry.id === official.id)
    expect(officialForMember).toMatchObject({ accessMode: 'password', host: '127.0.0.1', port: 25821, viewerAccess: null })

    // Bleibt nach einem Neustart erhalten.
    test.core.dispose()
    const restarted = new AppCore({ db: test.db, platform, appVersion: '1.0.0-test' })
    test.core = restarted
    await call(restarted, 'member2-client', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })
    const persisted = await call(restarted, 'member2-client', 'servers.list')
    expect(persisted.find((entry) => entry.id === created.id)).toMatchObject({
      accessMode: 'whitelist',
      accessNote: 'Bitte zuerst die Regeln lesen'
    })
    expect(persisted.find((entry) => entry.id === official.id)).toMatchObject({
      accessMode: 'password',
      accessNote: 'Passwort gibt es nach Annahme'
    })
  })

  it('wickelt Anfragen mit Grund, Status, Annehmen, Ablehnen, Zurückziehen und Entzug ab', async () => {
    const test = await fresh()
    const { core, events, platform } = test
    const member = await registerMember(core)
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')

    const own = await call(core, 'member-client', 'servers.createOwn', ownInput())
    await call(core, 'admin-client', 'servers.approve', { id: own.id })
    await call(core, 'member-client', 'servers.setAccess', {
      id: own.id,
      mode: 'whitelist',
      note: 'Bitte kurz vorstellen'
    })
    const official = await call(core, 'admin-client', 'servers.create', {
      ...ownInput({ name: 'Offizieller Whitelist-Server', port: 25822, queryPort: 25822 }),
      enabled: true
    })
    await call(core, 'admin-client', 'servers.setAccess', { id: official.id, mode: 'password' })

    // Offene Server brauchen keine Anfrage; eigene Server und Admins auch nicht.
    const openServer = await call(core, 'admin-client', 'servers.create', {
      ...ownInput({ name: 'Offener Server', port: 25823, queryPort: 25823 }),
      enabled: true
    })
    await expect(call(core, 'member2-client', 'servers.requestAccess', { id: openServer.id })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    await expect(call(core, 'member-client', 'servers.requestAccess', { id: own.id })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    await expect(call(core, 'admin-client', 'servers.requestAccess', { id: official.id })).rejects.toMatchObject({
      code: 'CONFLICT'
    })

    // Begründung ist optional, wird aber getrimmt und begrenzt.
    await expect(
      call(core, 'member2-client', 'servers.requestAccess', { id: own.id, reason: 'x'.repeat(301) })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'anon-client', 'servers.requestAccess', { id: own.id, reason: 'Hallo' })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })

    platform.calls.length = 0
    // Vor der Anfrage: Verbindung gesperrt, Adresse und Hinweis bleiben sichtbar.
    const blockedBefore = (await call(core, 'member2-client', 'servers.list')).find((entry) => entry.id === own.id)
    expect(blockedBefore).toMatchObject({ host: '127.0.0.1', port: 25820, accessMode: 'whitelist', viewerAccess: null })
    await expect(call(core, 'member2-client', 'connect.server', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(platform.calls).toEqual([])

    // Eigentümer und Admin dürfen ihren Server immer verbinden (Bypass).
    expect((await call(core, 'member-client', 'connect.server', { id: own.id })).ok).toBe(true)
    expect((await call(core, 'admin-client', 'connect.server', { id: own.id })).ok).toBe(true)

    const eventsBeforeRequest = events.length
    const request = await call(core, 'member2-client', 'servers.requestAccess', {
      id: own.id,
      reason: '  Ich spiele regelmäßig mit euch.  '
    })
    expect(request).toMatchObject({
      serverId: own.id,
      userId: member2.id,
      username: 'mitglied2',
      displayName: 'Mitglied Beere',
      requesterRole: 'member',
      requesterIsOwner: false,
      reason: 'Ich spiele regelmäßig mit euch.',
      status: 'pending',
      decidedAt: null,
      decidedByName: null
    })
    expect(
      events.slice(eventsBeforeRequest).some((entry) => entry.event === 'servers:access' && (entry.payload as { serverId: number }).serverId === own.id)
    ).toBe(true)

    // Während die Anfrage läuft: keine zweite Anfrage, kein Verbinden, Status sichtbar.
    await expect(call(core, 'member2-client', 'servers.requestAccess', { id: own.id })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    await expect(call(core, 'member2-client', 'connect.server', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    forMember2(await call(core, 'member2-client', 'servers.list'), own.id, {
      status: 'pending',
      reason: 'Ich spiele regelmäßig mit euch.'
    })
    const listForOwner = await call(core, 'member-client', 'servers.list')
    expect(listForOwner.find((entry) => entry.id === own.id)?.pendingAccessCount).toBe(1)
    expect(listForOwner.find((entry) => entry.id === own.id)?.viewerAccess).toBeNull()

    // Nur Eigentümer und Admins sehen und bearbeiten Anfragen.
    await expect(call(core, 'member2-client', 'servers.accessRequests', { serverId: own.id })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'member-client', 'servers.accessRequests', { serverId: official.id })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    const requestsForOwner = await call(core, 'member-client', 'servers.accessRequests', { serverId: own.id })
    expect(requestsForOwner).toHaveLength(1)
    expect(requestsForOwner[0]).toMatchObject({ id: request.id, reason: 'Ich spiele regelmäßig mit euch.', status: 'pending' })
    expect(await call(core, 'admin-client', 'servers.accessRequests', { serverId: own.id })).toHaveLength(1)

    await expect(
      call(core, 'member2-client', 'servers.decideAccess', { id: request.id, decision: 'accepted' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      call(core, 'member-client', 'servers.revokeAccess', { id: request.id })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(
      call(core, 'member-client', 'servers.decideAccess', { id: request.id, decision: 'vielleicht' as never })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Annehmen: Spieler sieht Status, Verbindung ist erlaubt.
    const accepted = await call(core, 'member-client', 'servers.decideAccess', { id: request.id, decision: 'accepted' })
    expect(accepted).toMatchObject({ id: request.id, status: 'accepted', decidedByName: 'Mitglied Beere' })
    expect(accepted.decidedAt).toBeTruthy()
    await expect(
      call(core, 'member-client', 'servers.decideAccess', { id: request.id, decision: 'rejected' })
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    const listAfterAccept = await call(core, 'member2-client', 'servers.list')
    const ownAfterAccept = listAfterAccept.find((entry) => entry.id === own.id)
    expect(ownAfterAccept?.viewerAccess).toMatchObject({ status: 'accepted', reason: 'Ich spiele regelmäßig mit euch.' })
    expect((await call(core, 'member-client', 'servers.list')).find((entry) => entry.id === own.id)?.pendingAccessCount).toBe(0)
    platform.calls.length = 0
    expect((await call(core, 'member2-client', 'connect.server', { id: own.id })).ok).toBe(true)

    // Zugriff entziehen: Status wird abgelehnt, Verbindung wieder gesperrt.
    const revoked = await call(core, 'member-client', 'servers.revokeAccess', { id: request.id })
    expect(revoked).toMatchObject({ id: request.id, status: 'rejected', decidedByName: 'Mitglied Beere' })
    const afterRevoke = (await call(core, 'member2-client', 'servers.list')).find((entry) => entry.id === own.id)
    expect(afterRevoke?.viewerAccess?.status).toBe('rejected')
    platform.calls.length = 0
    await expect(call(core, 'member2-client', 'connect.server', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(platform.calls).toEqual([])

    // Erneut anfragen nach Ablehnung, diesmal ablehnen lassen.
    const retry = await call(core, 'member2-client', 'servers.requestAccess', {
      id: own.id,
      reason: 'Zweiter Versuch'
    })
    expect(retry).toMatchObject({ id: request.id, status: 'pending', reason: 'Zweiter Versuch', decidedAt: null, decidedByName: null })
    const rejected = await call(core, 'admin-client', 'servers.decideAccess', { id: retry.id, decision: 'rejected' })
    expect(rejected).toMatchObject({ status: 'rejected', decidedByName: 'Admin Beere' })
    forMember2(await call(core, 'member2-client', 'servers.list'), own.id, { status: 'rejected', reason: 'Zweiter Versuch' })

    // Dritte Anfrage zurückziehen: Status verschwindet, erneute Anfrage möglich.
    const third = await call(core, 'member2-client', 'servers.requestAccess', { id: own.id, reason: 'Dritter Versuch' })
    expect(third.status).toBe('pending')
    await expect(call(core, 'member2-client', 'servers.cancelAccessRequest', { serverId: own.id })).resolves.toEqual({ ok: true })
    forMember2(await call(core, 'member2-client', 'servers.list'), own.id, null)
    await expect(call(core, 'member2-client', 'servers.cancelAccessRequest', { serverId: own.id })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(call(core, 'member2-client', 'connect.server', { id: own.id })).rejects.toMatchObject({ code: 'CONFLICT' })
    const fourth = await call(core, 'member2-client', 'servers.requestAccess', { id: own.id })
    expect(fourth).toMatchObject({ status: 'pending', reason: '' })

    // Offizieller passwortgeschützter Server: Admins bearbeiten die Anfragen.
    const officialRequest = await call(core, 'member2-client', 'servers.requestAccess', {
      id: official.id,
      reason: 'Passwort bitte'
    })
    await expect(
      call(core, 'member-client', 'servers.accessRequests', { serverId: official.id })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await call(core, 'admin-client', 'servers.accessRequests', { serverId: official.id })).toHaveLength(1)
    await call(core, 'admin-client', 'servers.decideAccess', { id: officialRequest.id, decision: 'accepted' })
    const officialForMember2 = (await call(core, 'member2-client', 'servers.list')).find((entry) => entry.id === official.id)
    expect(officialForMember2?.viewerAccess?.status).toBe('accepted')

    // Umschalten auf Offen: jeder darf verbinden, Anfragen sind nicht mehr nötig.
    await call(core, 'admin-client', 'servers.setAccess', { id: official.id, mode: 'open', note: '' })
    await expect(call(core, 'member2-client', 'servers.requestAccess', { id: official.id })).rejects.toMatchObject({
      code: 'CONFLICT'
    })

    // Server löschen entfernt auch die Anfragen.
    await call(core, 'admin-client', 'servers.delete', { id: official.id })
    const remaining = test.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM server_access_requests WHERE server_id = ?', [
      official.id
    ])
    expect(Number(remaining?.count ?? -1)).toBe(0)

    // Anfragen und Status bleiben nach einem Neustart erhalten.
    test.core.dispose()
    const restarted = new AppCore({ db: test.db, platform, appVersion: '1.0.0-test' })
    test.core = restarted
    await call(restarted, 'member2-client', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })
    const persisted = (await call(restarted, 'member2-client', 'servers.list')).find((entry) => entry.id === own.id)
    expect(persisted?.viewerAccess).toMatchObject({ status: 'pending', reason: '' })
    expect(member2.id).toBeGreaterThan(member.id)
  })
})

function forMember2(servers: Array<{ id: number; viewerAccess: unknown }>, serverId: number, expected: Record<string, unknown> | null): void {
  const entry = servers.find((server) => server.id === serverId)
  if (expected === null) expect(entry?.viewerAccess).toBeNull()
  else expect(entry?.viewerAccess).toMatchObject(expected)
}
