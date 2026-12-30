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

describe('Community-Chat', () => {
  it('erlaubt allen angemeldeten Mitgliedern das Lesen und Schreiben', async () => {
    const { core, events } = await fresh()
    await registerMember(core)

    await expect(call(core, 'anon-client', 'chat.list')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'anon-client', 'chat.send', { body: 'Hallo' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })

    const fromAdmin = await call(core, 'admin-client', 'chat.send', { body: '  Hallo zusammen!  ' })
    expect(fromAdmin.body).toBe('Hallo zusammen!')
    expect(fromAdmin.authorName).toBe('Admin Beere')
    expect(fromAdmin.authorUsername).toBe('admin')
    expect(fromAdmin.authorRole).toBe('admin')
    expect(fromAdmin.authorAvatar).toBeNull()

    const fromMember = await call(core, 'member-client', 'chat.send', { body: 'Hi Admin' })
    expect(fromMember.authorRole).toBe('member')
    expect(fromMember.authorName).toBe('Mitglied Beere')

    const chatEvents = events.filter((entry) => entry.event === 'chat:message')
    expect(chatEvents).toHaveLength(2)
    expect(chatEvents.at(-1)).toEqual({ event: 'chat:message', payload: fromMember })

    const adminView = await call(core, 'admin-client', 'chat.list')
    expect(adminView.messages.map((message) => message.body)).toEqual(['Hallo zusammen!', 'Hi Admin'])
    expect(adminView.hasMore).toBe(false)
    const memberView = await call(core, 'member-client', 'chat.list')
    expect(memberView.messages).toHaveLength(2)
  })

  it('validiert Nachrichten und liefert ältere Nachrichten seitenweise', async () => {
    const { core } = await fresh()
    for (let index = 1; index <= 5; index += 1) {
      await call(core, 'admin-client', 'chat.send', { body: `Nachricht ${index}` })
    }

    await expect(call(core, 'admin-client', 'chat.send', { body: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'admin-client', 'chat.send', { body: 'x'.repeat(1001) })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'admin-client', 'chat.send', { body: 'Hallo', extra: true } as never)).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    await expect(call(core, 'admin-client', 'chat.list', { limit: 101 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'admin-client', 'chat.list', { beforeId: 0 })).rejects.toMatchObject({ code: 'VALIDATION' })

    const latest = await call(core, 'admin-client', 'chat.list', { limit: 2 })
    expect(latest.messages.map((message) => message.body)).toEqual(['Nachricht 4', 'Nachricht 5'])
    expect(latest.hasMore).toBe(true)

    const older = await call(core, 'admin-client', 'chat.list', { beforeId: latest.messages[0].id, limit: 2 })
    expect(older.messages.map((message) => message.body)).toEqual(['Nachricht 2', 'Nachricht 3'])
    expect(older.hasMore).toBe(true)

    const oldest = await call(core, 'admin-client', 'chat.list', { beforeId: older.messages[0].id, limit: 2 })
    expect(oldest.messages.map((message) => message.body)).toEqual(['Nachricht 1'])
    expect(oldest.hasMore).toBe(false)

    // Genau volle Seite ohne weitere Nachrichten: kein weiterer Nachschub.
    const exact = await call(core, 'admin-client', 'chat.list', { limit: 5 })
    expect(exact.messages).toHaveLength(5)
    expect(exact.hasMore).toBe(false)
  })

  it('löscht nur eigene Nachrichten – Administratoren dürfen jede löschen', async () => {
    const { core, events } = await fresh()
    await registerMember(core)
    const memberMessage = await call(core, 'member-client', 'chat.send', { body: 'Meine Nachricht' })
    const adminMessage = await call(core, 'admin-client', 'chat.send', { body: 'Admin-Nachricht' })

    await expect(call(core, 'member-client', 'chat.delete', { id: adminMessage.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(call(core, 'anon-client', 'chat.delete', { id: memberMessage.id })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'admin-client', 'chat.delete', { id: 99999 })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    await call(core, 'member-client', 'chat.delete', { id: memberMessage.id })
    expect(events.at(-1)).toEqual({ event: 'chat:delete', payload: { id: memberMessage.id } })
    expect((await call(core, 'member-client', 'chat.list')).messages.map((message) => message.id)).toEqual([adminMessage.id])
    await expect(call(core, 'member-client', 'chat.delete', { id: memberMessage.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const secondMessage = await call(core, 'member-client', 'chat.send', { body: 'Noch eine' })
    await call(core, 'admin-client', 'chat.delete', { id: secondMessage.id })
    expect((await call(core, 'admin-client', 'chat.list')).messages.map((message) => message.id)).toEqual([adminMessage.id])
  })

  it('zeigt aktualisierten Anzeigenamen und Avatar und sperrt deaktivierte Konten aus', async () => {
    const { core } = await fresh()
    const member = await registerMember(core)
    const message = await call(core, 'member-client', 'chat.send', { body: 'Hallo' })

    const avatar = 'data:image/png;base64,AAAA'
    await call(core, 'member-client', 'auth.updateProfile', { displayName: 'Neue Beere', avatar })
    const view = await call(core, 'admin-client', 'chat.list')
    expect(view.messages[0]).toMatchObject({ id: message.id, authorName: 'Neue Beere', authorAvatar: avatar })

    await call(core, 'admin-client', 'users.update', { id: member.id, disabled: true })
    await expect(call(core, 'member-client', 'chat.send', { body: 'Noch da?' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    // Die vorhandene Nachricht bleibt für die Allgemeinheit lesbar.
    expect((await call(core, 'admin-client', 'chat.list')).messages.some((entry) => entry.id === message.id)).toBe(true)
  })
})
