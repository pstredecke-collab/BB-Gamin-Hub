import { afterEach, describe, expect, it } from 'vitest'
import type { OwnServerInput, ProposalInput } from '@shared/types'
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
    name: 'Mitglieder-Server',
    gameId: 'minecraft',
    host: '127.0.0.1',
    port: 25901,
    queryPort: 25901,
    description: 'Server für Moderations-Tests',
    gameMode: 'Survival',
    ...overrides
  }
}

function proposalInput(overrides: Partial<ProposalInput> = {}): ProposalInput {
  return {
    name: 'Vorschlag',
    gameId: 'minecraft',
    host: '127.0.0.1',
    port: 25902,
    queryPort: 25902,
    description: 'Vorschlag für Moderations-Tests',
    gameMode: 'Survival',
    ...overrides
  }
}

async function createModerator(core: AppCore, username = 'moderator', displayName = 'Moderator Beere'): Promise<{ id: number }> {
  const created = await call(core, 'admin-client', 'users.create', {
    username,
    displayName,
    password: MEMBER_PASSWORD,
    role: 'moderator'
  })
  return { id: created.id }
}

describe('Chat-Moderation (Moderatoren, Timeouts, Chat-Bann)', () => {
  it('gibt Moderatoren Chat-Rechte, aber keine Admin-Rechte', async () => {
    const { core, events } = await fresh()
    await registerMember(core)
    const mod = await createModerator(core)
    await expect(
      call(core, 'admin-client', 'users.create', {
        username: 'fakeowner',
        displayName: 'Falscher Inhaber',
        password: MEMBER_PASSWORD,
        role: 'owner' as never
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    await call(core, 'mod-client', 'auth.login', { username: 'moderator', password: MEMBER_PASSWORD })
    expect((await call(core, 'mod-client', 'auth.me'))?.user).toMatchObject({ id: mod.id, role: 'moderator', isOwner: false })

    const modMessage = await call(core, 'mod-client', 'chat.send', { body: 'Hinweis der Moderation' })
    expect(modMessage.authorRole).toBe('moderator')
    const memberMessage = await call(core, 'member-client', 'chat.send', { body: 'Regelbruch' })
    const adminMessage = await call(core, 'admin-client', 'chat.send', { body: 'Admin-Hinweis' })

    // Normale Mitglieder löschen nur eigene Nachrichten; Moderatoren und Admins jede.
    await expect(call(core, 'member-client', 'chat.delete', { id: modMessage.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await call(core, 'mod-client', 'chat.delete', { id: memberMessage.id })
    await call(core, 'mod-client', 'chat.delete', { id: adminMessage.id })
    expect(events.filter((entry) => entry.event === 'chat:delete').map((entry) => entry.payload)).toEqual([
      { id: memberMessage.id },
      { id: adminMessage.id }
    ])
    expect((await call(core, 'member-client', 'chat.list')).messages.map((message) => message.id)).toEqual([modMessage.id])

    // Moderatoren haben keinen Zugriff auf den Adminbereich.
    await expect(call(core, 'mod-client', 'users.list')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'mod-client', 'maintenance.set', { active: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Server von Spielern annehmen und Vorschläge aufnehmen bleibt Administratoren vorbehalten.
    const own = await call(core, 'member-client', 'servers.createOwn', ownInput())
    await expect(call(core, 'mod-client', 'servers.approve', { id: own.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'mod-client', 'servers.reject', { id: own.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const proposal = await call(core, 'member-client', 'proposals.create', proposalInput())
    await expect(call(core, 'mod-client', 'proposals.accept', { id: proposal.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const approved = await call(core, 'admin-client', 'servers.approve', { id: own.id })
    expect(approved.reviewStatus).toBe('approved')
    const accepted = await call(core, 'admin-client', 'proposals.accept', { id: proposal.id })
    expect(accepted.proposal.status).toBe('accepted')
  })

  it('lässt Moderatoren Mitglieder stummschalten, Timeouts aufheben und beachtet die Rangordnung', async () => {
    const test = await fresh()
    const { core, events } = test
    const member = await registerMember(core)
    const mod = await createModerator(core)
    await call(core, 'mod-client', 'auth.login', { username: 'moderator', password: MEMBER_PASSWORD })
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')
    const admin2 = await call(core, 'admin-client', 'users.create', {
      username: 'admin2',
      displayName: 'Admin Zwei',
      password: MEMBER_PASSWORD,
      role: 'admin'
    })
    await call(core, 'admin2-client', 'auth.login', { username: 'admin2', password: MEMBER_PASSWORD })

    await call(core, 'member-client', 'chat.send', { body: 'Vorher' })

    const beforeMs = Date.now()
    const state = await call(core, 'mod-client', 'chat.timeout', {
      userId: member.id,
      durationMinutes: 15,
      reason: '  Beleidigung  '
    })
    expect(state).toMatchObject({
      userId: member.id,
      username: 'mitglied',
      banned: false,
      timeoutReason: 'Beleidigung',
      timeoutByName: 'Moderator Beere'
    })
    const untilMs = Date.parse(state.timeoutUntil ?? '')
    expect(untilMs).toBeGreaterThanOrEqual(beforeMs + 15 * 60_000 - 1000)
    expect(untilMs).toBeLessThanOrEqual(Date.now() + 15 * 60_000 + 1000)
    expect(events.filter((entry) => entry.event === 'chat:moderation').at(-1)).toEqual({
      event: 'chat:moderation',
      payload: { userId: member.id }
    })

    // Der Timeout sperrt nur das Schreiben im Chat – Lesen und private Nachrichten bleiben möglich.
    await expect(call(core, 'member-client', 'chat.send', { body: 'Während Timeout' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('stummgeschaltet')
    })
    expect((await call(core, 'member-client', 'chat.list')).messages.length).toBeGreaterThan(0)
    await call(core, 'member-client', 'dm.send', { recipientId: member2.id, body: 'DM trotz Timeout' })

    const modView = await call(core, 'mod-client', 'chat.moderation')
    expect(modView.members.find((entry) => entry.userId === member.id)).toMatchObject({
      timeoutReason: 'Beleidigung',
      banned: false
    })
    expect(modView.me).toMatchObject({ userId: mod.id, timeoutUntil: null, banned: false })
    const memberView = await call(core, 'member2-client', 'chat.moderation')
    expect(memberView.me).toMatchObject({ userId: member2.id, timeoutUntil: null, banned: false })
    expect(memberView.members).toEqual([])

    // Rangordnung: Moderatoren nur Mitglieder; Admins auch Moderatoren, aber nicht Inhaber/Admins.
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: mod.id, durationMinutes: 5 })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: admin2.id, durationMinutes: 5 })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: 1, durationMinutes: 5 })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'mod-client', 'chat.ban', { userId: member.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'member-client', 'chat.clearTimeout', { userId: member.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: 99999, durationMinutes: 5 })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 0 })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 43201 })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 1.5 })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(
      call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 5, reason: 'x'.repeat(121) })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Moderator hebt den Timeout auf.
    const cleared = await call(core, 'mod-client', 'chat.clearTimeout', { userId: member.id })
    expect(cleared).toMatchObject({ userId: member.id, timeoutUntil: null, timeoutReason: '', banned: false })
    expect((await call(core, 'member-client', 'chat.send', { body: 'Wieder frei' })).body).toBe('Wieder frei')

    // Admin kann Moderatoren stummschalten und wieder freigeben; Inhaber bleibt geschützt.
    const modTimedOut = await call(core, 'admin2-client', 'chat.timeout', {
      userId: mod.id,
      durationMinutes: 5,
      reason: 'Kurzpause'
    })
    expect(modTimedOut).toMatchObject({ userId: mod.id, timeoutReason: 'Kurzpause', timeoutByName: 'Admin Zwei' })
    await expect(call(core, 'mod-client', 'chat.send', { body: 'Ich bin stumm' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'admin2-client', 'chat.timeout', { userId: 1, durationMinutes: 5 })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'admin2-client', 'chat.ban', { userId: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await call(core, 'admin2-client', 'chat.clearTimeout', { userId: mod.id })
    expect((await call(core, 'mod-client', 'chat.send', { body: 'Moderator wieder da' })).body).toBe('Moderator wieder da')
    expect(admin2.id).toBeGreaterThan(0)

    // Abgelaufene Timeouts enden automatisch.
    await call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 5, reason: 'Läuft ab' })
    test.db.write(() => {
      test.db.run('UPDATE users SET chat_timeout_until = ? WHERE id = ?', [new Date(Date.now() - 60_000).toISOString(), member.id])
    })
    const expired = await call(core, 'member-client', 'chat.moderation')
    expect(expired.me.timeoutUntil).toBeNull()
    expect(expired.me.timeoutReason).toBe('')
    expect((await call(core, 'member-client', 'chat.send', { body: 'Nach Ablauf' })).body).toBe('Nach Ablauf')
  })

  it('erlaubt Administratoren Chat-Banns und das Aufheben, Moderatoren nicht', async () => {
    const { core, events } = await fresh()
    const member = await registerMember(core)
    const mod = await createModerator(core)
    await call(core, 'mod-client', 'auth.login', { username: 'moderator', password: MEMBER_PASSWORD })
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')
    await call(core, 'member-client', 'chat.send', { body: 'Hallo' })

    await expect(call(core, 'mod-client', 'chat.ban', { userId: member.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'mod-client', 'chat.unban', { userId: member.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Ein aktiver Timeout wird durch den Bann abgelöst.
    await call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 60, reason: 'Alt' })
    const banned = await call(core, 'admin-client', 'chat.ban', { userId: member.id, reason: '  Spam  ' })
    expect(banned).toMatchObject({
      userId: member.id,
      banned: true,
      banReason: 'Spam',
      bannedByName: 'Admin Beere',
      timeoutUntil: null,
      timeoutReason: ''
    })
    expect(events.filter((entry) => entry.event === 'chat:moderation').at(-1)).toEqual({
      event: 'chat:moderation',
      payload: { userId: member.id }
    })

    await expect(call(core, 'member-client', 'chat.send', { body: 'Trotz Bann' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('gebannt')
    })
    // Der Chat-Bann betrifft nur den Chat: Lesen und private Nachrichten bleiben möglich.
    expect((await call(core, 'member-client', 'chat.list')).messages.length).toBeGreaterThanOrEqual(1)
    await call(core, 'member-client', 'dm.send', { recipientId: member2.id, body: 'DM trotz Bann' })
    const me = await call(core, 'member-client', 'chat.moderation')
    expect(me.me).toMatchObject({ banned: true, banReason: 'Spam', bannedByName: 'Admin Beere', timeoutUntil: null })
    const modView = await call(core, 'mod-client', 'chat.moderation')
    expect(modView.members.find((entry) => entry.userId === member.id)).toMatchObject({ banned: true, banReason: 'Spam' })

    // Während eines Banns ist kein zusätzlicher Timeout möglich; Moderatoren können nicht entbannen.
    await expect(call(core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 5 })).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    await expect(call(core, 'mod-client', 'chat.unban', { userId: member.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    const unbanned = await call(core, 'admin-client', 'chat.unban', { userId: member.id })
    expect(unbanned).toMatchObject({ banned: false, banReason: '', bannedByName: null, timeoutUntil: null })
    expect((await call(core, 'member-client', 'chat.send', { body: 'Wieder da' })).body).toBe('Wieder da')

    // Admins dürfen Moderatoren bannen; ein gebannter Moderator kann weiterhin nicht entbannen.
    const modBanned = await call(core, 'admin-client', 'chat.ban', { userId: mod.id, reason: 'Machtmissbrauch' })
    expect(modBanned).toMatchObject({ userId: mod.id, banned: true, banReason: 'Machtmissbrauch' })
    await expect(call(core, 'mod-client', 'chat.send', { body: 'Ich bin gebannt' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'mod-client', 'chat.unban', { userId: member.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await call(core, 'admin-client', 'chat.unban', { userId: mod.id })
    expect((await call(core, 'mod-client', 'chat.send', { body: 'Moderator wieder da' })).body).toBe('Moderator wieder da')

    // Admin-Konto (nicht Inhaber) kann nicht von einem anderen Admin gebannt werden.
    const admin2 = await call(core, 'admin-client', 'users.create', {
      username: 'admin2',
      displayName: 'Admin Zwei',
      password: MEMBER_PASSWORD,
      role: 'admin'
    })
    await call(core, 'admin2-client', 'auth.login', { username: 'admin2', password: MEMBER_PASSWORD })
    await expect(call(core, 'admin2-client', 'chat.ban', { userId: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'admin2-client', 'chat.ban', { userId: admin2.id })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('speichert Moderator-Rolle und Timeouts über einen Neustart und schützt den Inhaber', async () => {
    const test = await fresh()
    const member = await registerMember(test.core)
    const mod = await createModerator(test.core)

    // Rolle ändern: Mitglied → Moderator → Mitglied; der Inhaber bleibt Administrator.
    expect((await call(test.core, 'admin-client', 'users.update', { id: member.id, role: 'moderator' })).role).toBe('moderator')
    expect((await call(test.core, 'admin-client', 'users.update', { id: member.id, role: 'member' })).role).toBe('member')
    await expect(call(test.core, 'admin-client', 'users.update', { id: 1, role: 'moderator' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })

    await call(test.core, 'mod-client', 'auth.login', { username: 'moderator', password: MEMBER_PASSWORD })
    await call(test.core, 'mod-client', 'chat.timeout', { userId: member.id, durationMinutes: 60, reason: 'Test' })

    test.core.dispose()
    const restarted = new AppCore({ db: test.db, platform: test.platform, appVersion: '1.0.0-test' })
    test.core = restarted

    await call(restarted, 'mod-client', 'auth.login', { username: 'moderator', password: MEMBER_PASSWORD })
    await call(restarted, 'member-client', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })
    expect((await call(restarted, 'mod-client', 'auth.me'))?.user).toMatchObject({
      id: mod.id,
      role: 'moderator',
      isOwner: false
    })
    await expect(call(restarted, 'member-client', 'chat.send', { body: 'Nach Neustart' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    const state = await call(restarted, 'member-client', 'chat.moderation')
    expect(state.me).toMatchObject({ timeoutReason: 'Test', timeoutByName: 'Moderator Beere', banned: false })
    expect(state.me.timeoutUntil).not.toBeNull()

    await call(restarted, 'mod-client', 'chat.clearTimeout', { userId: member.id })
    expect((await call(restarted, 'member-client', 'chat.send', { body: 'Nach Neustart' })).body).toBe('Nach Neustart')
  })
})
