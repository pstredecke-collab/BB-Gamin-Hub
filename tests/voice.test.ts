import { afterEach, describe, expect, it } from 'vitest'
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

describe('Sprachchat (Räume, Passwortschutz, Teilnehmer, WebRTC-Signaling)', () => {
  it('erstellt öffentliche und passwortgeschützte Räume und lässt nur Ersteller/Admin verwalten', async () => {
    const test = await fresh()
    const { core, events } = test
    const member = await registerMember(core)
    await registerMember(core, 'member2-client', 'mitglied2')

    expect(await call(core, 'member-client', 'voice.list')).toEqual([])
    await expect(call(core, 'anon-client', 'voice.list')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'anon-client', 'voice.create', { name: 'Gastraum', isPublic: true })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    })

    const publicRoom = await call(core, 'member-client', 'voice.create', { name: '  Feierabendrunde  ', isPublic: true })
    expect(publicRoom).toMatchObject({
      name: 'Feierabendrunde',
      ownerId: member.id,
      ownerName: 'Mitglied Beere',
      ownerUsername: 'mitglied',
      isPublic: true,
      hasPassword: false,
      maxParticipants: 8,
      participants: []
    })
    expect(events.filter((entry) => entry.event === 'voice:rooms').at(-1)).toEqual({
      event: 'voice:rooms',
      payload: { roomId: publicRoom.id }
    })

    // Passwortregeln: geschützt braucht ein Passwort, öffentlich ignoriert eines.
    await expect(call(core, 'member-client', 'voice.create', { name: 'Geheim', isPublic: false })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(
      call(core, 'member-client', 'voice.create', { name: 'Geheim', isPublic: false, password: '123' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const publicWithPassword = await call(core, 'member-client', 'voice.create', {
      name: 'Offen trotz Eingabe',
      isPublic: true,
      password: 'wirdignoriert'
    })
    expect(publicWithPassword).toMatchObject({ isPublic: true, hasPassword: false })

    const privateRoom = await call(core, 'member-client', 'voice.create', {
      name: 'Geheime Runde',
      isPublic: false,
      password: 'geheim1'
    })
    expect(privateRoom).toMatchObject({ isPublic: false, hasPassword: true, ownerId: member.id })
    const serialized = JSON.stringify(privateRoom)
    expect(serialized).not.toContain('geheim1')
    expect(serialized).not.toContain('password_hash')
    const stored = test.db.get<{ password_hash: string | null; password_salt: string | null }>(
      'SELECT password_hash, password_salt FROM voice_rooms WHERE id = ?',
      [privateRoom.id]
    )
    expect(stored?.password_hash).toBeTruthy()
    expect(stored?.password_hash).not.toBe('geheim1')
    expect(stored?.password_salt).toBeTruthy()

    // Validierung von Name und Eingaben.
    await expect(call(core, 'member-client', 'voice.create', { name: 'x', isPublic: true })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'voice.create', { name: 'x'.repeat(41), isPublic: true })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(
      call(core, 'member-client', 'voice.create', { name: 'Gültiger Name', isPublic: true, extra: 1 } as never)
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'member-client', 'voice.update', { id: privateRoom.id, name: 'Neu', isPublic: false, password: '12' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Nur Ersteller oder Admins dürfen bearbeiten/löschen.
    await expect(
      call(core, 'member2-client', 'voice.update', { id: privateRoom.id, name: 'Gekapert', isPublic: true })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'member2-client', 'voice.delete', { id: privateRoom.id })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(core, 'member-client', 'voice.update', { id: 99999, name: 'Weg', isPublic: true })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })

    // Ersteller: umbenennen, öffentlich machen entfernt das Passwort, wieder schließen braucht ein Passwort.
    const renamed = await call(core, 'member-client', 'voice.update', {
      id: privateRoom.id,
      name: 'Geheime Runde 2',
      isPublic: false,
      password: ''
    })
    expect(renamed).toMatchObject({ name: 'Geheime Runde 2', isPublic: false, hasPassword: true })
    const madePublic = await call(core, 'member-client', 'voice.update', {
      id: privateRoom.id,
      name: 'Geheime Runde 2',
      isPublic: true
    })
    expect(madePublic).toMatchObject({ isPublic: true, hasPassword: false })
    await expect(
      call(core, 'member-client', 'voice.update', { id: privateRoom.id, name: 'Geheime Runde 2', isPublic: false })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const lockedAgain = await call(core, 'member-client', 'voice.update', {
      id: privateRoom.id,
      name: 'Geheime Runde 2',
      isPublic: false,
      password: 'neuespass'
    })
    expect(lockedAgain).toMatchObject({ isPublic: false, hasPassword: true })

    // Admins dürfen jeden Raum verwalten.
    const adminEdit = await call(core, 'admin-client', 'voice.update', {
      id: publicRoom.id,
      name: 'Feierabendrunde (Admin)',
      isPublic: true
    })
    expect(adminEdit.name).toBe('Feierabendrunde (Admin)')
    await call(core, 'admin-client', 'voice.delete', { id: publicWithPassword.id })
    expect((await call(core, 'member-client', 'voice.list')).some((room) => room.id === publicWithPassword.id)).toBe(false)
  })

  it('regelt Beitritt, Passwortprüfung, Teilnehmer, Stummschalten, Signale, Verlassen und Löschen', async () => {
    const test = await fresh()
    const { core, events } = test
    const member = await registerMember(core)
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')
    const member3 = await registerMember(core, 'member3-client', 'mitglied3')

    const room = await call(core, 'member-client', 'voice.create', {
      name: 'Passwortrunde',
      isPublic: false,
      password: 'geheim1'
    })
    const openRoom = await call(core, 'member-client', 'voice.create', { name: 'Offene Runde', isPublic: true })

    // Falsches oder fehlendes Passwort.
    await expect(call(core, 'member2-client', 'voice.join', { id: room.id })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'member2-client', 'voice.join', { id: room.id, password: 'falsch' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    expect(await call(core, 'member-client', 'voice.list')).toMatchObject([
      { id: room.id, participants: [] },
      { id: openRoom.id, participants: [] }
    ])

    // Beitritt mit richtigem Passwort; öffentlicher Raum ohne Passwort.
    const joinedMember2 = await call(core, 'member2-client', 'voice.join', { id: room.id, password: 'geheim1' })
    expect(joinedMember2.participants).toHaveLength(1)
    expect(joinedMember2.participants[0]).toMatchObject({ userId: member2.id, username: 'mitglied2', muted: false })
    await expect(call(core, 'member3-client', 'voice.join', { id: openRoom.id })).resolves.toMatchObject({
      id: openRoom.id,
      participants: [{ userId: member3.id, username: 'mitglied3' }]
    })

    const ownerJoin = await call(core, 'member-client', 'voice.join', { id: room.id, password: 'geheim1' })
    const ids = ownerJoin.participants.map((participant) => participant.userId).sort((a, b) => a - b)
    expect(ids).toEqual([member.id, member2.id].sort((a, b) => a - b))
    expect(ownerJoin.participants.find((participant) => participant.userId === member.id)).toMatchObject({
      role: 'member',
      isOwner: false,
      muted: false
    })

    // Event wird beim Beitritt ausgelöst und die Liste zeigt beide Teilnehmer.
    expect(events.filter((entry) => entry.event === 'voice:rooms').at(-1)).toEqual({
      event: 'voice:rooms',
      payload: { roomId: room.id }
    })
    const listed = await call(core, 'member3-client', 'voice.list')
    expect(listed.find((entry) => entry.id === room.id)?.participants).toHaveLength(2)

    // Dasselbe Konto von einem zweiten Client: Mitgliedschaft wandert, keine Doppelung.
    await call(core, 'member2-client-2', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })
    await call(core, 'member2-client-2', 'voice.join', { id: room.id, password: 'geheim1' })
    const moved = await call(core, 'member2-client-2', 'voice.list')
    expect(moved.find((entry) => entry.id === room.id)?.participants).toHaveLength(2)
    // Der alte Client ist nicht mehr im Raum und kann nicht mehr stummschalten/signalisieren.
    await expect(call(core, 'member2-client', 'voice.setMuted', { muted: true })).rejects.toMatchObject({ code: 'CONFLICT' })

    // Stummschalten wird für alle sichtbar.
    await call(core, 'member2-client-2', 'voice.setMuted', { muted: true })
    const mutedList = await call(core, 'member-client', 'voice.list')
    expect(mutedList.find((entry) => entry.id === room.id)?.participants.find((p) => p.userId === member2.id)?.muted).toBe(true)

    // WebRTC-Signaling nur zwischen Mitgliedern desselben Raums.
    await expect(
      call(core, 'member3-client', 'voice.signal', {
        toUserId: member.id,
        data: { type: 'offer', sdp: 'v=0' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(
      call(core, 'member2-client-2', 'voice.signal', {
        toUserId: member3.id,
        data: { type: 'offer', sdp: 'v=0' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(
      call(core, 'member2-client-2', 'voice.signal', {
        toUserId: member.id,
        data: { type: 'offer', sdp: 'x'.repeat(60_001) }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'member2-client-2', 'voice.signal', {
        toUserId: member.id,
        data: { type: 'unbekannt' } as never
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'member2-client-2', 'voice.signal', {
        toUserId: member2.id,
        data: { type: 'offer', sdp: 'v=0' }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    const eventsBeforeSignal = events.length
    await expect(
      call(core, 'member2-client-2', 'voice.signal', {
        toUserId: member.id,
        data: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' }
      })
    ).resolves.toEqual({ ok: true })
    const signalEvent = events.slice(eventsBeforeSignal).find((entry) => entry.event === 'voice:signal')
    expect(signalEvent).toEqual({
      event: 'voice:signal',
      payload: {
        fromUserId: member2.id,
        toUserId: member.id,
        roomId: room.id,
        data: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' }
      }
    })
    await expect(
      call(core, 'member2-client-2', 'voice.signal', {
        toUserId: member.id,
        data: { type: 'candidate', candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 } }
      })
    ).resolves.toEqual({ ok: true })
    await call(core, 'member2-client-2', 'voice.signal', { toUserId: member.id, data: { type: 'bye' } })

    // Kapazität: dritter Teilnehmer wird abgelehnt, wenn der Raum voll ist.
    test.db.write(() => {
      test.db.run('UPDATE voice_rooms SET max_participants = 2 WHERE id = ?', [room.id])
    })
    await expect(call(core, 'member3-client', 'voice.join', { id: room.id, password: 'geheim1' })).rejects.toMatchObject({
      code: 'CONFLICT'
    })

    // Verlassen aktualisiert die Teilnehmerliste; erneutes Verlassen ist unschädlich.
    await expect(call(core, 'member2-client-2', 'voice.leave')).resolves.toEqual({ ok: true })
    expect((await call(core, 'member-client', 'voice.list')).find((entry) => entry.id === room.id)?.participants.map((p) => p.userId)).toEqual([
      member.id
    ])
    await expect(call(core, 'member2-client-2', 'voice.leave')).resolves.toEqual({ ok: true })

    // Passwort ändern: altes Passwort gilt nicht mehr, leeres Feld behält das bestehende.
    await call(core, 'member-client', 'voice.update', { id: room.id, name: room.name, isPublic: false, password: 'neuespass' })
    await expect(call(core, 'member2-client', 'voice.join', { id: room.id, password: 'geheim1' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await call(core, 'member-client', 'voice.update', { id: room.id, name: room.name, isPublic: false })
    await expect(call(core, 'member2-client', 'voice.join', { id: room.id, password: 'neuespass' })).resolves.toMatchObject({
      id: room.id
    })

    // Abmelden entfernt den Client aus dem Sprachchat.
    await call(core, 'member2-client', 'auth.logout')
    const afterLogout = await call(core, 'member-client', 'voice.list')
    expect(afterLogout.find((entry) => entry.id === room.id)?.participants.map((p) => p.userId)).toEqual([member.id])

    // Leere Räume bleiben bestehen; Löschen durch den Ersteller entfernt sie dauerhaft.
    await call(core, 'member-client', 'voice.leave')
    expect((await call(core, 'member-client', 'voice.list')).find((entry) => entry.id === room.id)?.participants).toEqual([])
    const eventsBeforeDelete = events.length
    await expect(call(core, 'member-client', 'voice.delete', { id: room.id })).resolves.toEqual({ ok: true })
    expect(
      events.slice(eventsBeforeDelete).some((entry) => entry.event === 'voice:rooms' && (entry.payload as { roomId: number }).roomId === room.id)
    ).toBe(true)
    await call(core, 'member2-client', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })
    await expect(call(core, 'member2-client', 'voice.join', { id: room.id, password: 'neuespass' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    expect((await call(core, 'member-client', 'voice.list')).map((entry) => entry.id)).not.toContain(room.id)

    // Ein Admin kann den Raum eines anderen Mitglieds löschen.
    const otherRoom = await call(core, 'member2-client', 'voice.create', { name: 'Mitgliedsraum', isPublic: true })
    await call(core, 'admin-client', 'voice.delete', { id: otherRoom.id })
    expect((await call(core, 'member2-client', 'voice.list')).some((entry) => entry.id === otherRoom.id)).toBe(false)
  })

  it('speichert Räume und Passwort-Hashes über Neustarts hinweg, Mitgliedschaften sind flüchtig', async () => {
    const test = await fresh()
    const { core, platform } = test
    const member = await registerMember(core)
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')
    const room = await call(core, 'member-client', 'voice.create', {
      name: 'Dauerhafte Runde',
      isPublic: false,
      password: 'geheim1'
    })
    await call(core, 'member2-client', 'voice.join', { id: room.id, password: 'geheim1' })
    expect((await call(core, 'member-client', 'voice.list'))[0]?.participants).toHaveLength(1)

    test.core.dispose()
    const restarted = new AppCore({ db: test.db, platform, appVersion: '1.0.0-test' })
    test.core = restarted
    await call(restarted, 'member-client', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })
    const rooms = await call(restarted, 'member-client', 'voice.list')
    expect(rooms).toHaveLength(1)
    expect(rooms[0]).toMatchObject({
      id: room.id,
      name: 'Dauerhafte Runde',
      isPublic: false,
      hasPassword: true,
      ownerId: member.id,
      participants: []
    })
    await expect(call(restarted, 'member-client', 'voice.join', { id: room.id, password: 'falsch' })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    })
    await expect(call(restarted, 'member-client', 'voice.join', { id: room.id, password: 'geheim1' })).resolves.toMatchObject({
      id: room.id,
      participants: [{ userId: member.id }]
    })
    await call(restarted, 'member2-client', 'auth.login', { username: 'mitglied2', password: MEMBER_PASSWORD })
    await expect(call(restarted, 'member2-client', 'voice.join', { id: room.id, password: 'geheim1' })).resolves.toMatchObject({
      id: room.id
    })
    expect(member2.id).toBeGreaterThan(member.id)
    const version = test.db.get<{ user_version: number }>('PRAGMA user_version')
    expect(Number(version?.user_version)).toBe(10)
  })
})
