import { afterEach, describe, expect, it } from 'vitest'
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

describe('Private Nachrichten', () => {
  it('erlaubt private Unterhaltungen nur zwischen Absender und Empfänger', async () => {
    const { core, events } = await fresh()
    const member = await registerMember(core)
    const member2 = await registerMember(core, 'member2-client', 'mitglied2')

    await expect(call(core, 'anon-client', 'dm.send', { recipientId: 1, body: 'Hallo' })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    })
    await expect(call(core, 'member-client', 'dm.send', { recipientId: member.id, body: 'Selbst' })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'dm.send', { recipientId: 99999, body: 'Niemand' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
    await expect(call(core, 'member-client', 'dm.send', { recipientId: 1, body: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'member-client', 'dm.send', { recipientId: 1, body: 'x'.repeat(1001) })).rejects.toMatchObject({
      code: 'VALIDATION'
    })

    const message = await call(core, 'member-client', 'dm.send', { recipientId: 1, body: '  Nur für dich  ' })
    expect(message).toMatchObject({
      senderId: member.id,
      recipientId: 1,
      body: 'Nur für dich',
      authorName: 'Mitglied Beere',
      authorUsername: 'mitglied',
      authorRole: 'member',
      authorIsOwner: false,
      readAt: null
    })
    expect(events.filter((entry) => entry.event === 'dm:message').at(-1)).toEqual({ event: 'dm:message', payload: message })

    const adminEntry = (await call(core, 'admin-client', 'dm.conversations')).find((entry) => entry.userId === member.id)
    expect(adminEntry).toMatchObject({ unreadCount: 1, lastMessage: 'Nur für dich', lastMessageFromMe: false, isOwner: false })
    const memberAdminEntry = (await call(core, 'member-client', 'dm.conversations')).find((entry) => entry.userId === 1)
    expect(memberAdminEntry).toMatchObject({ unreadCount: 0, isOwner: true })
    // Ein drittes Mitglied sieht die Unterhaltung nicht.
    expect((await call(core, 'member2-client', 'dm.conversations')).find((entry) => entry.userId === 1)?.lastMessage).toBeNull()

    expect((await call(core, 'admin-client', 'dm.list', { peerId: member.id })).messages.map((entry) => entry.body)).toEqual([
      'Nur für dich'
    ])
    expect((await call(core, 'member-client', 'dm.list', { peerId: 1 })).messages).toHaveLength(1)
    expect((await call(core, 'member2-client', 'dm.list', { peerId: 1 })).messages).toHaveLength(0)

    const read = await call(core, 'admin-client', 'dm.markRead', { peerId: member.id })
    expect(read.changed).toBe(1)
    expect(events.filter((entry) => entry.event === 'dm:read').at(-1)).toMatchObject({
      event: 'dm:read',
      payload: { readerId: 1, peerId: member.id }
    })
    expect((await call(core, 'admin-client', 'dm.conversations')).find((entry) => entry.userId === member.id)?.unreadCount).toBe(0)
    expect((await call(core, 'member-client', 'dm.list', { peerId: 1 })).messages[0]?.readAt).toBeTruthy()

    // Antwort in die andere Richtung.
    const reply = await call(core, 'admin-client', 'dm.send', { recipientId: member.id, body: 'Antwort' })
    expect(reply.readAt).toBeNull()
    expect(reply.authorIsOwner).toBe(true)
    expect((await call(core, 'member-client', 'dm.conversations')).find((entry) => entry.userId === 1)?.unreadCount).toBe(1)
    expect((await call(core, 'member2-client', 'dm.list', { peerId: member.id })).messages).toHaveLength(0)

    // Deaktivierte Konten sind nicht erreichbar.
    await call(core, 'admin-client', 'users.update', { id: member2.id, disabled: true })
    await expect(call(core, 'member-client', 'dm.send', { recipientId: member2.id, body: 'Hallo?' })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    })
  })
})
