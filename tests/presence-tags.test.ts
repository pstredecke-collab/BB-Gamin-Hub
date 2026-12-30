import { describe, expect, it } from 'vitest'
import type { ServerRecord } from '@shared/types'
import { PresenceService } from '../src/main/services/presenceService'
import { ADMIN_PASSWORD, MEMBER_PASSWORD, call, closeCore, createTestCore, registerMember, setupAdmin } from './helpers'

describe('Server-Tags und Empfehlungen', () => {
  it('speichert Tags, behält sie beim Bearbeiten ohne Tags und validiert die Eingabe', async () => {
    const test = await createTestCore()
    try {
      await setupAdmin(test.core)
      const created = await call(test.core, 'admin-client', 'servers.create', {
        name: 'Tag-Server',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25565,
        queryPort: 25565,
        description: '',
        gameMode: '',
        enabled: true,
        tags: ['whitelist', 'deutsch', 'deutsch']
      })
      expect(created.tags).toEqual(['deutsch', 'whitelist'])
      expect(created.recommendCount).toBe(0)
      expect(created.hasRecommended).toBe(false)

      // Updating without tags keeps the existing tags.
      const renamed = await call(test.core, 'admin-client', 'servers.update', {
        id: created.id,
        input: {
          name: 'Tag-Server neu',
          gameId: 'minecraft',
          host: '127.0.0.1',
          port: 25565,
          queryPort: 25565,
          description: '',
          gameMode: '',
          enabled: true
        }
      })
      expect(renamed.tags).toEqual(['deutsch', 'whitelist'])

      const replaced = await call(test.core, 'admin-client', 'servers.update', {
        id: created.id,
        input: {
          name: 'Tag-Server neu',
          gameId: 'minecraft',
          host: '127.0.0.1',
          port: 25565,
          queryPort: 25565,
          description: '',
          gameMode: '',
          enabled: true,
          tags: ['pvp']
        }
      })
      expect(replaced.tags).toEqual(['pvp'])

      await expect(
        call(test.core, 'admin-client', 'servers.create', {
          name: 'Zu viele Tags',
          gameId: 'minecraft',
          host: '127.0.0.1',
          port: 25570,
          queryPort: 25570,
          description: '',
          gameMode: '',
          enabled: true,
          tags: ['deutsch', 'roleplay', 'pvp', 'vanilla', 'events']
        })
      ).rejects.toMatchObject({ code: 'VALIDATION' })

      await expect(
        call(test.core, 'admin-client', 'servers.create', {
          name: 'Unbekannter Tag',
          gameId: 'minecraft',
          host: '127.0.0.1',
          port: 25571,
          queryPort: 25571,
          description: '',
          gameMode: '',
          enabled: true,
          tags: ['unbekannt' as never]
        })
      ).rejects.toMatchObject({ code: 'VALIDATION' })
    } finally {
      await closeCore(test)
    }
  })

  it('zählt eine Empfehlung pro Konto, sperrt eigene und deaktivierte Server', async () => {
    const test = await createTestCore()
    try {
      const admin = await setupAdmin(test.core)
      await registerMember(test.core, 'member-client', 'mitglied')
      const official = await call(test.core, 'admin-client', 'servers.create', {
        name: 'Offiziell',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25565,
        queryPort: 25565,
        description: '',
        gameMode: '',
        enabled: true,
        tags: ['deutsch']
      })
      const memberServer = await call(test.core, 'member-client', 'servers.createOwn', {
        name: 'Eigener',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25566,
        queryPort: 25566,
        description: '',
        gameMode: '',
        tags: ['events']
      })
      expect(memberServer.ownerId).not.toBe(admin.id)
      expect(memberServer.reviewStatus).toBe('pending')
      await call(test.core, 'admin-client', 'servers.approve', { id: memberServer.id })

      await call(test.core, 'member-client', 'servers.setRecommendation', { id: official.id, recommended: true })
      const seenByMember = (await call(test.core, 'member-client', 'servers.list')).find((server) => server.id === official.id)!
      expect(seenByMember.recommendCount).toBe(1)
      expect(seenByMember.hasRecommended).toBe(true)
      const seenByAdmin = (await call(test.core, 'admin-client', 'servers.list')).find((server) => server.id === official.id)!
      expect(seenByAdmin.recommendCount).toBe(1)
      expect(seenByAdmin.hasRecommended).toBe(false)
      expect(test.events.some((entry) => entry.event === 'servers:changed' && (entry.payload as { action: string }).action === 'recommended')).toBe(true)

      // One recommendation per account, even if sent repeatedly.
      await call(test.core, 'member-client', 'servers.setRecommendation', { id: official.id, recommended: true })
      expect((await call(test.core, 'member-client', 'servers.list')).find((server) => server.id === official.id)?.recommendCount).toBe(1)

      await expect(
        call(test.core, 'member-client', 'servers.setRecommendation', { id: memberServer.id, recommended: true })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })

      await call(test.core, 'admin-client', 'servers.setRecommendation', { id: memberServer.id, recommended: true })
      expect((await call(test.core, 'member-client', 'servers.list')).find((server) => server.id === memberServer.id)?.recommendCount).toBe(1)

      await call(test.core, 'member-client', 'servers.setRecommendation', { id: official.id, recommended: false })
      expect((await call(test.core, 'admin-client', 'servers.list')).find((server) => server.id === official.id)?.recommendCount).toBe(0)

      const disabled = await call(test.core, 'admin-client', 'servers.create', {
        name: 'Inaktiv',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25567,
        queryPort: 25567,
        description: '',
        gameMode: '',
        enabled: false
      })
      await expect(
        call(test.core, 'member-client', 'servers.setRecommendation', { id: disabled.id, recommended: true })
      ).rejects.toMatchObject({ code: 'VALIDATION' })

      await expect(
        call(test.core, 'anonymous', 'servers.setRecommendation', { id: official.id, recommended: true })
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    } finally {
      await closeCore(test)
    }
  })
})

describe('Anwesenheit', () => {
  it('meldet Clients nach Ablauf des Heartbeats offline und begrenzt Aktivität', async () => {
    const test = await createTestCore()
    try {
      const admin = await setupAdmin(test.core)
      const server = await call(test.core, 'admin-client', 'servers.create', {
        name: 'Präsenz-Server',
        gameId: 'minecraft',
        host: '127.0.0.1',
        port: 25565,
        queryPort: 25565,
        description: '',
        gameMode: '',
        enabled: true
      })
      let now = 1_000_000
      const presence = new PresenceService(test.db, { now: () => now, offlineMs: 1000, activityMaxAgeMs: 5000 })
      let notifications = 0
      presence.setListener(() => {
        notifications += 1
      })

      presence.heartbeat('client-a', { id: admin.id })
      expect(presence.list().map((entry) => entry.userId)).toEqual([admin.id])
      expect(notifications).toBe(1)

      // Fresh heartbeat keeps the client online without emitting again.
      now += 500
      presence.heartbeat('client-a', { id: admin.id })
      expect(notifications).toBe(1)

      presence.setActivity(admin.id, server as ServerRecord)
      expect(presence.list()[0].activity).toMatchObject({ serverId: server.id, serverName: 'Präsenz-Server' })
      expect(notifications).toBe(2)

      now += 1100
      expect(presence.list()).toEqual([])
      presence.heartbeat('client-a', { id: admin.id })
      expect(notifications).toBe(3)

      now += 5100
      presence.heartbeat('client-a', { id: admin.id })
      expect(presence.list()[0].activity).toBeNull()
      expect(notifications).toBe(4)

      presence.removeClient('client-a')
      expect(presence.list()).toEqual([])
      expect(notifications).toBe(5)

      // Logout removed the saved activity and LFG state.
      presence.heartbeat('client-a', { id: admin.id })
      expect(presence.list()[0]).toMatchObject({ activity: null, lookingForGroup: false })
      presence.dispose()
    } finally {
      await closeCore(test)
    }
  })

  it('löscht Anwesenheit bei Abmeldung und Deaktivierung von Konten', async () => {
    const test = await createTestCore()
    try {
      const admin = await setupAdmin(test.core)
      const member = await registerMember(test.core, 'member-client', 'mitglied')
      let list = await call(test.core, 'admin-client', 'presence.list')
      expect(list.map((entry) => entry.userId).sort()).toEqual([admin.id, member.id].sort())

      await call(test.core, 'member-client', 'presence.setLookingForGroup', { enabled: true })
      expect((await call(test.core, 'admin-client', 'presence.list')).find((entry) => entry.userId === member.id)?.lookingForGroup).toBe(true)

      await call(test.core, 'admin-client', 'users.update', { id: member.id, disabled: true })
      list = await call(test.core, 'admin-client', 'presence.list')
      expect(list.map((entry) => entry.userId)).toEqual([admin.id])
    } finally {
      await closeCore(test)
    }
  })
})
