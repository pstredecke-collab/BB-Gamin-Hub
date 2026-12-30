import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'
import {
  normalizeUsername,
  type ChangePasswordInput,
  type LoginInput,
  type SetupAdminInput,
  type UpdateProfileInput,
  type UserCreateInput,
  type UserUpdateInput
} from '../validation'
import {
  DEFAULT_PREFERENCES,
  normalizeRole,
  type Role,
  type SessionInfo,
  type UserAdminView,
  type UserPreferences,
  type UserPublic
} from '@shared/types'

interface UserRow {
  id: number
  username: string
  display_name: string
  password_hash: string
  password_salt: string
  role: Role
  is_owner: number
  avatar: string | null
  preferences: string
  disabled: number
  created_at: string
  updated_at: string
}

const SCRYPT_KEYLEN = 64
const SCRYPT_OPTIONS: { N: number; r: number; p: number; maxmem: number } = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const MAX_FAILED_LOGINS = 5
const LOCK_DURATION_MS = 60_000
const DUMMY_SALT = '000102030405060708090a0b0c0d0e0f'

function deriveKey(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), Buffer.from(saltHex, 'hex'), SCRYPT_KEYLEN, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16).toString('hex')
  const key = await deriveKey(password, salt)
  return { hash: key.toString('hex'), salt }
}

async function verifyPassword(password: string, hashHex: string, saltHex: string): Promise<boolean> {
  try {
    const expected = Buffer.from(hashHex, 'hex')
    if (expected.length !== SCRYPT_KEYLEN) return false
    const derived = await deriveKey(password, saltHex)
    return timingSafeEqual(expected, derived)
  } catch {
    return false
  }
}

export function parsePreferences(json: string | null | undefined): UserPreferences {
  if (!json) return { ...DEFAULT_PREFERENCES }
  try {
    const raw = JSON.parse(json) as Partial<UserPreferences>
    const prefs: UserPreferences = { ...DEFAULT_PREFERENCES }
    if (raw.theme === 'crimson' || raw.theme === 'violet' || raw.theme === 'ember' || raw.theme === 'aurora') prefs.theme = raw.theme
    if (raw.startView === 'dashboard' || raw.startView === 'servers' || raw.startView === 'favorites' || raw.startView === 'news') prefs.startView = raw.startView
    if (typeof raw.minimizeToTray === 'boolean') prefs.minimizeToTray = raw.minimizeToTray
    if (typeof raw.autostart === 'boolean') prefs.autostart = raw.autostart
    if (typeof raw.startMinimized === 'boolean') prefs.startMinimized = raw.startMinimized
    if (typeof raw.refreshIntervalSec === 'number' && Number.isFinite(raw.refreshIntervalSec)) {
      prefs.refreshIntervalSec = Math.min(600, Math.max(15, Math.round(raw.refreshIntervalSec)))
    }
    if (typeof raw.glowEffects === 'boolean') prefs.glowEffects = raw.glowEffects
    if (typeof raw.animations === 'boolean') prefs.animations = raw.animations
    return prefs
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

function toPublic(row: UserRow): UserPublic {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    role: normalizeRole(row.role),
    isOwner: Boolean(row.is_owner),
    avatar: row.avatar,
    createdAt: row.created_at
  }
}

function toAdminView(row: UserRow): UserAdminView {
  return {
    ...toPublic(row),
    disabled: Boolean(row.disabled),
    updatedAt: row.updated_at
  }
}

interface LoginAttempt {
  failures: number
  lockedUntil: number
}

export class AuthService {
  private readonly attempts = new Map<string, LoginAttempt>()

  constructor(private readonly db: AppDatabase) {}

  hasUsers(): boolean {
    const row = this.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users')
    return Boolean(row && Number(row.count) > 0)
  }

  private rowById(id: number): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id])
  }

  private rowByUsername(username: string): UserRow | undefined {
    return this.db.get<UserRow>('SELECT * FROM users WHERE username = ? COLLATE NOCASE', [normalizeUsername(username)])
  }

  private sessionInfoFromRow(row: UserRow): SessionInfo {
    return { user: toPublic(row), preferences: parsePreferences(row.preferences) }
  }

  getSessionInfo(userId: number): SessionInfo {
    const row = this.rowById(userId)
    if (!row) throw new AppError('UNAUTHENTICATED', 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.')
    if (row.disabled) throw new AppError('UNAUTHENTICATED', 'Dieses Konto wurde deaktiviert.')
    return this.sessionInfoFromRow(row)
  }

  getUserPublic(userId: number): UserPublic | null {
    const row = this.rowById(userId)
    return row ? toPublic(row) : null
  }

  async setupAdmin(input: SetupAdminInput): Promise<SessionInfo> {
    if (this.hasUsers()) {
      throw new AppError('CONFLICT', 'Die Ersteinrichtung ist bereits abgeschlossen. Bitte melde dich an.')
    }
    const { hash, salt } = await hashPassword(input.password)
    const username = normalizeUsername(input.username)
    const now = new Date().toISOString()
    const id = this.db.write(() => {
      const count = this.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users')
      if (count && Number(count.count) > 0) {
        throw new AppError('CONFLICT', 'Die Ersteinrichtung ist bereits abgeschlossen. Bitte melde dich an.')
      }
      const result = this.db.run(
        `INSERT INTO users (username, display_name, password_hash, password_salt, role, is_owner, avatar, preferences, disabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'admin', 1, NULL, ?, 0, ?, ?)`,
        [username, input.displayName, hash, salt, JSON.stringify(DEFAULT_PREFERENCES), now, now]
      )
      return result.lastInsertRowid
    })
    const row = this.rowById(id)
    if (!row) throw new AppError('INTERNAL', 'Administrator-Konto konnte nicht geladen werden.')
    return this.sessionInfoFromRow(row)
  }

  async register(input: SetupAdminInput): Promise<SessionInfo> {
    if (!this.hasUsers()) {
      throw new AppError('CONFLICT', 'Bitte schließe zuerst die Ersteinrichtung für das Admin-Konto ab.')
    }
    const { hash, salt } = await hashPassword(input.password)
    const username = normalizeUsername(input.username)
    const now = new Date().toISOString()
    let id: number
    try {
      id = this.db.write(() => {
        const exists = this.db.get<{ id: number }>('SELECT id FROM users WHERE username = ? COLLATE NOCASE', [username])
        if (exists) throw new AppError('CONFLICT', 'Dieser Benutzername ist bereits vergeben.')
        const result = this.db.run(
          `INSERT INTO users (username, display_name, password_hash, password_salt, role, avatar, preferences, disabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'member', NULL, ?, 0, ?, ?)`,
          [username, input.displayName, hash, salt, JSON.stringify(DEFAULT_PREFERENCES), now, now]
        )
        return result.lastInsertRowid
      })
    } catch (error) {
      if (error instanceof AppError) throw error
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new AppError('CONFLICT', 'Dieser Benutzername ist bereits vergeben.')
      }
      throw error
    }
    const row = this.rowById(id)
    if (!row) throw new AppError('INTERNAL', 'Konto konnte nicht geladen werden.')
    return this.sessionInfoFromRow(row)
  }

  async login(input: LoginInput): Promise<SessionInfo> {
    const username = normalizeUsername(input.username)
    const attempt = this.attempts.get(username)
    const nowMs = Date.now()
    if (attempt && attempt.lockedUntil > nowMs) {
      const seconds = Math.ceil((attempt.lockedUntil - nowMs) / 1000)
      throw new AppError('RATE_LIMITED', `Zu viele Fehlversuche. Bitte warte ${seconds} Sekunden und versuche es erneut.`)
    }

    const row = this.rowByUsername(username)
    if (!row) {
      // Perform a comparable scrypt calculation so timing does not reveal whether the user exists.
      await deriveKey(input.password, DUMMY_SALT).catch(() => undefined)
      this.recordFailure(username)
      throw new AppError('UNAUTHENTICATED', 'Benutzername oder Passwort ist falsch.')
    }

    const valid = await verifyPassword(input.password, row.password_hash, row.password_salt)
    if (!valid) {
      this.recordFailure(username)
      throw new AppError('UNAUTHENTICATED', 'Benutzername oder Passwort ist falsch.')
    }
    this.attempts.delete(username)
    if (row.disabled) {
      throw new AppError('FORBIDDEN', 'Dieses Konto ist deaktiviert. Bitte wende dich an einen Administrator.')
    }
    return this.sessionInfoFromRow(row)
  }

  private recordFailure(username: string): void {
    const previous = this.attempts.get(username)
    const failures = (previous?.failures ?? 0) + 1
    if (failures >= MAX_FAILED_LOGINS) {
      this.attempts.set(username, { failures: 0, lockedUntil: Date.now() + LOCK_DURATION_MS })
    } else {
      this.attempts.set(username, { failures, lockedUntil: 0 })
    }
  }

  updateProfile(userId: number, input: UpdateProfileInput): SessionInfo {
    const row = this.rowById(userId)
    if (!row) throw new AppError('UNAUTHENTICATED', 'Dein Konto wurde nicht gefunden.')
    const displayName = input.displayName ?? row.display_name
    const avatar = input.avatar === undefined ? row.avatar : input.avatar
    const currentPrefs = parsePreferences(row.preferences)
    const preferences: UserPreferences = { ...currentPrefs, ...(input.preferences ?? {}) }
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        'UPDATE users SET display_name = ?, avatar = ?, preferences = ?, updated_at = ? WHERE id = ?',
        [displayName, avatar, JSON.stringify(preferences), now, userId]
      )
    })
    const updated = this.rowById(userId)
    if (!updated) throw new AppError('INTERNAL', 'Profil konnte nicht gespeichert werden.')
    return this.sessionInfoFromRow(updated)
  }

  async changePassword(userId: number, input: ChangePasswordInput): Promise<void> {
    const row = this.rowById(userId)
    if (!row) throw new AppError('UNAUTHENTICATED', 'Dein Konto wurde nicht gefunden.')
    const valid = await verifyPassword(input.currentPassword, row.password_hash, row.password_salt)
    if (!valid) throw new AppError('VALIDATION', 'Das aktuelle Passwort ist falsch.')
    if (input.currentPassword === input.newPassword) {
      throw new AppError('VALIDATION', 'Das neue Passwort muss sich vom aktuellen Passwort unterscheiden.')
    }
    const { hash, salt } = await hashPassword(input.newPassword)
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?', [hash, salt, now, userId])
    })
  }

  listUsers(): UserAdminView[] {
    const rows = this.db.all<UserRow>('SELECT * FROM users ORDER BY created_at ASC, id ASC')
    return rows.map(toAdminView)
  }

  async createUser(input: UserCreateInput): Promise<UserAdminView> {
    const { hash, salt } = await hashPassword(input.password)
    const username = normalizeUsername(input.username)
    const now = new Date().toISOString()
    let id: number
    try {
      id = this.db.write(() => {
        const exists = this.db.get<{ id: number }>('SELECT id FROM users WHERE username = ? COLLATE NOCASE', [username])
        if (exists) throw new AppError('CONFLICT', 'Dieser Benutzername ist bereits vergeben.')
        const result = this.db.run(
          `INSERT INTO users (username, display_name, password_hash, password_salt, role, avatar, preferences, disabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?, 0, ?, ?)`,
          [username, input.displayName, hash, salt, input.role, JSON.stringify(DEFAULT_PREFERENCES), now, now]
        )
        return result.lastInsertRowid
      })
    } catch (error) {
      if (error instanceof AppError) throw error
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        throw new AppError('CONFLICT', 'Dieser Benutzername ist bereits vergeben.')
      }
      throw error
    }
    const row = this.rowById(id)
    if (!row) throw new AppError('INTERNAL', 'Benutzer konnte nicht geladen werden.')
    return toAdminView(row)
  }

  updateUser(actorId: number, input: UserUpdateInput): UserAdminView {
    const target = this.rowById(input.id)
    if (!target) throw new AppError('NOT_FOUND', 'Benutzer wurde nicht gefunden.')
    const nextRole: Role = input.role ?? target.role
    const nextDisabled = input.disabled ?? Boolean(target.disabled)
    if (input.id === actorId && nextDisabled) {
      throw new AppError('CONFLICT', 'Du kannst dein eigenes Konto nicht deaktivieren.')
    }
    // The first account is the owner and creator of the app; its admin rights stay protected.
    if (Boolean(target.is_owner) && (nextRole !== 'admin' || (nextDisabled && !target.disabled))) {
      throw new AppError('CONFLICT', 'Der Inhaber-Account (Ersteller der App) kann weder herabgestuft noch deaktiviert werden.')
    }
    const wasActiveAdmin = target.role === 'admin' && !target.disabled
    const staysActiveAdmin = nextRole === 'admin' && !nextDisabled
    if (wasActiveAdmin && !staysActiveAdmin) {
      const row = this.db.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?",
        [input.id]
      )
      if (!row || Number(row.count) === 0) {
        throw new AppError('CONFLICT', 'Mindestens ein aktiver Administrator muss bestehen bleiben.')
      }
    }
    const displayName = input.displayName ?? target.display_name
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run('UPDATE users SET display_name = ?, role = ?, disabled = ?, updated_at = ? WHERE id = ?', [
        displayName,
        nextRole,
        nextDisabled ? 1 : 0,
        now,
        input.id
      ])
      // Disabled users lose every shortcut action; favorites and history stay on the account.
    })
    const updated = this.rowById(input.id)
    if (!updated) throw new AppError('INTERNAL', 'Benutzer konnte nicht gespeichert werden.')
    return toAdminView(updated)
  }

  async resetPassword(userId: number, newPassword: string): Promise<void> {
    const target = this.rowById(userId)
    if (!target) throw new AppError('NOT_FOUND', 'Benutzer wurde nicht gefunden.')
    const { hash, salt } = await hashPassword(newPassword)
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?', [hash, salt, now, userId])
    })
  }
}

