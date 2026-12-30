import { afterEach, describe, expect, it } from 'vitest'
import { ADMIN_PASSWORD, MEMBER_PASSWORD, call, closeCore, createTestCore, registerMember, setupAdmin, type TestCore } from './helpers'

const cores: TestCore[] = []
async function fresh(): Promise<TestCore> {
  const test = await createTestCore()
  cores.push(test)
  return test
}

afterEach(async () => {
  while (cores.length > 0) {
    const test = cores.pop()
    if (test) await closeCore(test)
  }
})

describe('Authentifizierung und Rollen (RBAC)', () => {
  it('richtet den ersten Administrator ein und speichert keine Klartext-Passwörter', async () => {
    const { core, db } = await fresh()

    const before = await call(core, 'first-client', 'app.bootstrap')
    expect(before.hasUsers).toBe(false)
    expect(before.session).toBeNull()

    const session = await call(core, 'first-client', 'auth.setupAdmin', {
      username: 'Admin',
      displayName: 'Admin Beere',
      password: ADMIN_PASSWORD
    })
    expect(session.user.role).toBe('admin')
    expect(session.user.isOwner).toBe(true)
    expect(session.user.username).toBe('admin')

    const after = await call(core, 'first-client', 'app.bootstrap')
    expect(after.hasUsers).toBe(true)
    expect(after.session?.user.id).toBe(session.user.id)
    expect((await call(core, 'other-client', 'app.bootstrap')).session).toBeNull()

    await expect(
      call(core, 'second-admin-client', 'auth.setupAdmin', {
        username: 'chef',
        displayName: 'Zweiter Chef',
        password: 'NochEinPasswort2026'
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    const row = db.get<{ password_hash: string; password_salt: string }>(
      "SELECT password_hash, password_salt FROM users WHERE username = 'admin'"
    )
    expect(row).toBeDefined()
    expect(row!.password_hash).toMatch(/^[0-9a-f]{128}$/)
    expect(row!.password_salt).toMatch(/^[0-9a-f]{32}$/)
    expect(row!.password_hash).not.toContain(ADMIN_PASSWORD)
    expect(row!.password_hash).not.toBe(ADMIN_PASSWORD)
  })

  it('erzwingt Rollen im Kern: Mitglieder erhalten auf Admin-Aktionen FORBIDDEN', async () => {
    const { core } = await fresh()
    await setupAdmin(core)

    const registered = await call(core, 'member-client', 'auth.register', {
      username: 'mitglied',
      displayName: 'Mitglied Beere',
      password: MEMBER_PASSWORD
    })
    expect(registered.user.role).toBe('member')

    await expect(
      call(core, 'dup-client', 'auth.register', { username: 'MITGLIED', displayName: 'Doppelt', password: MEMBER_PASSWORD })
    ).rejects.toMatchObject({ code: 'CONFLICT' })

    await expect(call(core, 'ghost', 'servers.list')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })

    const forbiddenAttempts: Array<Promise<unknown>> = [
      call(core, 'member-client', 'users.list'),
      call(core, 'member-client', 'users.create', { username: 'neu', displayName: 'Neu', password: MEMBER_PASSWORD, role: 'member' }),
      call(core, 'member-client', 'games.update', { id: 'rust', input: { enabled: false } }),
      call(core, 'member-client', 'news.list', { includeDrafts: true }),
      call(core, 'member-client', 'announcements.list', { includeInactive: true }),
      call(core, 'member-client', 'settings.updateGlobal', { discordUrl: 'https://discord.gg/beerenbande' }),
      call(core, 'member-client', 'announcements.create', {
        title: 'Test',
        message: 'Nur Admins dürfen das.',
        level: 'info',
        active: true,
        expiresAt: null
      })
    ]
    for (const attempt of forbiddenAttempts) {
      await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }

    const allowed = await call(core, 'member-client', 'servers.list')
    expect(allowed).toEqual([])
  })

  it('sperrt nach zu vielen Fehlversuchen und prüft Anmeldungen', async () => {
    const { core } = await fresh()
    await setupAdmin(core)

    await expect(call(core, 'x', 'auth.login', { username: 'niemand', password: 'Falsch123' })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    })

    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(call(core, 'x', 'auth.login', { username: 'admin', password: 'FalschesPasswort1' })).rejects.toMatchObject({
        code: 'UNAUTHENTICATED'
      })
    }
    await expect(call(core, 'x', 'auth.login', { username: 'admin', password: ADMIN_PASSWORD })).rejects.toMatchObject({
      code: 'RATE_LIMITED'
    })
  })

  it('schützt den letzten Admin, beendet Sitzungen und unterstützt Passwort-Reset', async () => {
    const { core } = await fresh()
    const admin = await setupAdmin(core)
    const member = await registerMember(core, 'member-client', 'mitglied')

    await call(core, 'admin-client', 'users.create', {
      username: 'admin2',
      displayName: 'Admin Zwei',
      password: 'ZweiterAdmin2026',
      role: 'admin'
    })
    const admin2Session = await call(core, 'admin2-client', 'auth.login', { username: 'admin2', password: 'ZweiterAdmin2026' })
    expect(admin2Session.user.role).toBe('admin')
    expect(admin2Session.user.isOwner).toBe(false)

    // Der Inhaber (erstes Konto) ist vor Herabstufung und Deaktivierung geschützt – auch durch andere Admins.
    await expect(call(core, 'admin2-client', 'users.update', { id: admin.id, role: 'member' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(call(core, 'admin2-client', 'users.update', { id: admin.id, disabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })

    await call(core, 'admin-client', 'users.create', {
      username: 'mitglied2',
      displayName: 'Mitglied Zwei',
      password: 'MitgliedZwei2026',
      role: 'member'
    })
    const member2Session = await call(core, 'member2-client', 'auth.login', { username: 'mitglied2', password: 'MitgliedZwei2026' })

    // Eigenes Konto nicht deaktivieren oder herabstufen, solange man der letzte Admin ist.
    await expect(call(core, 'admin-client', 'users.update', { id: admin.id, disabled: true })).rejects.toMatchObject({ code: 'CONFLICT' })

    // Admin2 deaktiviert das erste Mitglied: dessen Sitzung endet sofort.
    const disabled = await call(core, 'admin2-client', 'users.update', { id: member.id, disabled: true })
    expect(disabled.disabled).toBe(true)
    await expect(call(core, 'member-client', 'servers.list')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'x', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Reaktivieren über Admin, Anmeldung wieder möglich.
    await call(core, 'admin-client', 'users.update', { id: member.id, disabled: false })
    const reactivated = await call(core, 'member-client', 'auth.login', { username: 'mitglied', password: MEMBER_PASSWORD })
    expect(reactivated.user.id).toBe(member.id)

    // Passwort-Reset durch Admin2 beendet die Sitzung von Mitglied2.
    await call(core, 'admin2-client', 'users.resetPassword', { id: member2Session.user.id, newPassword: 'NeuesPasswort2026' })
    await expect(call(core, 'member2-client', 'auth.me')).resolves.toBeNull()
    await expect(call(core, 'y', 'auth.login', { username: 'mitglied2', password: 'MitgliedZwei2026' })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    })
    await call(core, 'member2-client', 'auth.login', { username: 'mitglied2', password: 'NeuesPasswort2026' })

    // Eigenes Passwort ändern.
    await expect(
      call(core, 'member2-client', 'auth.changePassword', { currentPassword: 'Falsch123456', newPassword: 'AnderesPasswort2026' })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await call(core, 'member2-client', 'auth.changePassword', { currentPassword: 'NeuesPasswort2026', newPassword: 'AnderesPasswort2026' })
    await expect(call(core, 'z', 'auth.login', { username: 'mitglied2', password: 'NeuesPasswort2026' })).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    })
    await call(core, 'z', 'auth.login', { username: 'mitglied2', password: 'AnderesPasswort2026' })

    // Admin2 deaktivieren (durch Admin 1) ist erlaubt; danach ist Admin 1 der letzte aktive Admin.
    await call(core, 'admin-client', 'users.update', { id: admin2Session.user.id, disabled: true })
    await expect(call(core, 'admin2-client', 'users.list')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
    await expect(call(core, 'admin-client', 'users.update', { id: admin.id, role: 'member' })).rejects.toMatchObject({ code: 'CONFLICT' })

    const users = await call(core, 'admin-client', 'users.list')
    expect(users).toHaveLength(4)
    expect(users.find((user) => user.id === admin.id)).toMatchObject({ role: 'admin', isOwner: true, disabled: false })
    expect(users.find((user) => user.id === admin2Session.user.id)?.disabled).toBe(true)
  })

  it('aktualisiert Profil und Einstellungen mit Validierung', async () => {
    const { core } = await fresh()
    await setupAdmin(core)

    const updated = await call(core, 'admin-client', 'auth.updateProfile', {
      displayName: 'Neuer Name',
      preferences: { theme: 'violet', startView: 'servers', refreshIntervalSec: 30 }
    })
    expect(updated.user.displayName).toBe('Neuer Name')
    expect(updated.preferences.theme).toBe('violet')
    expect(updated.preferences.startView).toBe('servers')
    expect(updated.preferences.refreshIntervalSec).toBe(30)

    await expect(call(core, 'admin-client', 'auth.updateProfile', { displayName: 'X' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      call(core, 'admin-client', 'auth.updateProfile', { preferences: { refreshIntervalSec: 5 } })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(call(core, 'admin-client', 'unbekannte.aktion' as never)).rejects.toMatchObject({ code: 'VALIDATION' })

    const after = await call(core, 'admin-client', 'app.bootstrap')
    expect(after.session?.preferences.theme).toBe('violet')
  })
})
