import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { Role, VoiceParticipant, VoiceRoom, VoiceSignalData } from '@shared/types'
import { normalizeRole } from '@shared/types'
import { VOICE_ROOM_MAX_PARTICIPANTS, VOICE_ROOM_PASSWORD_MIN } from '@shared/voice'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'

interface VoiceRoomRow {
  id: number
  name: string
  owner_id: number | null
  owner_name: string
  owner_username?: string | null
  is_public: number
  password_hash: string | null
  password_salt: string | null
  max_participants: number
  created_at: string
  updated_at: string
}

interface VoiceUserRow {
  id: number
  username: string
  display_name: string
  avatar: string | null
  role: Role
  is_owner: number
}

interface VoiceMember {
  userId: number
  clientId: string
  muted: boolean
  joinedAt: string
}

interface VoiceClientEntry {
  userId: number
  roomId: number
  lastSeen: number
}

export interface VoiceRoomInput {
  name: string
  isPublic: boolean
  password?: string
}

export interface VoiceUserRef {
  id: number
  displayName: string
}

const DEFAULT_STALE_MS = 90_000

function hashPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 32).toString('hex')
  return { hash, salt }
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  try {
    const expected = Buffer.from(hash, 'hex')
    const actual = scryptSync(password, salt, expected.length)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

/**
 * Voice chat rooms ("Sprachchat"): public or password-protected rooms where every member
 * can create their own room. Passwords are stored as salted scrypt hashes and are never
 * returned by the API. Live room membership is kept in memory; WebRTC audio flows directly
 * between participants, the service only relays signaling messages.
 */
export class VoiceService {
  private readonly members = new Map<number, Map<number, VoiceMember>>()
  private readonly clients = new Map<string, VoiceClientEntry>()
  private readonly now: () => number
  private readonly staleMs: number

  constructor(
    private readonly db: AppDatabase,
    options: { now?: () => number; staleMs?: number } = {}
  ) {
    this.now = options.now ?? (() => Date.now())
    this.staleMs = options.staleMs ?? DEFAULT_STALE_MS
  }

  private rowById(id: number): VoiceRoomRow | undefined {
    return this.db.get<VoiceRoomRow>(
      `SELECT r.*, u.username AS owner_username
       FROM voice_rooms r LEFT JOIN users u ON u.id = r.owner_id
       WHERE r.id = ?`,
      [id]
    )
  }

  private allRows(): VoiceRoomRow[] {
    return this.db.all<VoiceRoomRow>(
      `SELECT r.*, u.username AS owner_username
       FROM voice_rooms r LEFT JOIN users u ON u.id = r.owner_id
       ORDER BY r.created_at ASC, r.id ASC`
    )
  }

  private userById(id: number): VoiceUserRow | undefined {
    return this.db.get<VoiceUserRow>(
      'SELECT id, username, display_name, avatar, role, is_owner FROM users WHERE id = ?',
      [id]
    )
  }

  private assertCanManage(user: { id: number; role: Role }, row: VoiceRoomRow): void {
    if (user.role === 'admin') return
    if (row.owner_id !== null && Number(row.owner_id) === user.id) return
    throw new AppError('FORBIDDEN', 'Nur der Ersteller des Sprachchats oder ein Administrator darf ihn verwalten.')
  }

  private participantsFor(roomId: number): VoiceParticipant[] {
    const roomMembers = this.members.get(roomId)
    if (!roomMembers || roomMembers.size === 0) return []
    const participants: VoiceParticipant[] = []
    for (const member of roomMembers.values()) {
      const user = this.userById(member.userId)
      if (!user) continue
      participants.push({
        userId: Number(user.id),
        username: user.username,
        displayName: user.display_name,
        avatar: user.avatar ?? null,
        role: normalizeRole(user.role),
        isOwner: Boolean(user.is_owner),
        muted: Boolean(member.muted),
        joinedAt: member.joinedAt
      })
    }
    return participants.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.userId - b.userId)
  }

  private toRoom(row: VoiceRoomRow): VoiceRoom {
    return {
      id: Number(row.id),
      name: row.name,
      ownerId: row.owner_id === null || row.owner_id === undefined ? null : Number(row.owner_id),
      ownerName: row.owner_name,
      ownerUsername: row.owner_username ?? null,
      isPublic: Boolean(row.is_public),
      hasPassword: Boolean(row.password_hash),
      maxParticipants: Number(row.max_participants),
      participants: this.participantsFor(Number(row.id)),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  private resolvePassword(isPublic: boolean, password: string | undefined, hasExisting: boolean): { hash: string; salt: string } | null | undefined {
    if (isPublic) return null
    if (password !== undefined && password !== '') {
      if (password.length < VOICE_ROOM_PASSWORD_MIN) {
        throw new AppError('VALIDATION', `Das Passwort muss mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen lang sein.`)
      }
      return hashPassword(password)
    }
    if (hasExisting) return undefined
    throw new AppError('VALIDATION', `Passwortgeschützte Sprachchats brauchen ein Passwort (mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen).`)
  }

  list(): VoiceRoom[] {
    return this.allRows().map((row) => this.toRoom(row))
  }

  create(user: VoiceUserRef, input: VoiceRoomInput): VoiceRoom {
    const name = input.name.trim()
    const isPublic = Boolean(input.isPublic)
    const credentials = this.resolvePassword(isPublic, input.password, false)
    const now = new Date().toISOString()
    let id: number
    this.db.write(() => {
      const result = this.db.run(
        `INSERT INTO voice_rooms
          (name, owner_id, owner_name, is_public, password_hash, password_salt, max_participants, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          name,
          user.id,
          user.displayName,
          isPublic ? 1 : 0,
          credentials?.hash ?? null,
          credentials?.salt ?? null,
          VOICE_ROOM_MAX_PARTICIPANTS,
          now,
          now
        ]
      )
      id = Number(result.lastInsertRowid)
    })
    return this.toRoom(this.rowById(id!)!)
  }

  update(user: { id: number; role: Role }, id: number, input: VoiceRoomInput): VoiceRoom {
    const row = this.rowById(id)
    if (!row) throw new AppError('NOT_FOUND', 'Sprachchat wurde nicht gefunden.')
    this.assertCanManage(user, row)
    const isPublic = Boolean(input.isPublic)
    const credentials = this.resolvePassword(isPublic, input.password, Boolean(row.password_hash))
    const now = new Date().toISOString()
    const nextHash = credentials === undefined ? row.password_hash : credentials?.hash ?? null
    const nextSalt = credentials === undefined ? row.password_salt : credentials?.salt ?? null
    this.db.write(() => {
      this.db.run(
        `UPDATE voice_rooms
         SET name = ?, is_public = ?, password_hash = ?, password_salt = ?, updated_at = ?
         WHERE id = ?`,
        [input.name.trim(), isPublic ? 1 : 0, nextHash, nextSalt, now, id]
      )
    })
    return this.toRoom(this.rowById(id)!)
  }

  delete(user: { id: number; role: Role }, id: number): void {
    const row = this.rowById(id)
    if (!row) throw new AppError('NOT_FOUND', 'Sprachchat wurde nicht gefunden.')
    this.assertCanManage(user, row)
    const roomMembers = this.members.get(id)
    if (roomMembers) {
      for (const member of roomMembers.values()) {
        const client = this.clients.get(member.clientId)
        if (client && client.roomId === id) this.clients.delete(member.clientId)
      }
      this.members.delete(id)
    }
    this.db.write(() => {
      this.db.run('DELETE FROM voice_rooms WHERE id = ?', [id])
    })
  }

  /** Removes members whose client stopped sending heartbeats. Returns affected room ids. */
  pruneStale(now = this.now()): number[] {
    const affected = new Set<number>()
    for (const [clientId, entry] of [...this.clients]) {
      if (now - entry.lastSeen <= this.staleMs) continue
      this.clients.delete(clientId)
      const roomMembers = this.members.get(entry.roomId)
      if (roomMembers) {
        const member = roomMembers.get(entry.userId)
        if (member && member.clientId === clientId) roomMembers.delete(entry.userId)
        if (roomMembers.size === 0) this.members.delete(entry.roomId)
      }
      affected.add(entry.roomId)
    }
    return [...affected]
  }

  touch(clientId: string): void {
    const entry = this.clients.get(clientId)
    if (entry) entry.lastSeen = this.now()
  }

  private removeClientEntry(clientId: string): number | null {
    const entry = this.clients.get(clientId)
    if (!entry) return null
    this.clients.delete(clientId)
    const roomMembers = this.members.get(entry.roomId)
    if (roomMembers) {
      const member = roomMembers.get(entry.userId)
      if (member && member.clientId === clientId) roomMembers.delete(entry.userId)
      if (roomMembers.size === 0) this.members.delete(entry.roomId)
    }
    return entry.roomId
  }

  join(clientId: string, user: { id: number; role: Role }, id: number, password?: string): VoiceRoom {
    this.pruneStale()
    const row = this.rowById(id)
    if (!row) throw new AppError('NOT_FOUND', 'Sprachchat wurde nicht gefunden.')
    const now = this.now()

    // Joining from a second client of the same account moves the membership to this client.
    const current = this.clients.get(clientId)
    if (current && current.roomId === id) {
      current.lastSeen = now
      const existingMembers = this.members.get(id)
      const existing = existingMembers?.get(user.id)
      if (existing && existing.clientId === clientId) return this.toRoom(row)
    }
    if (current) this.removeClientEntry(clientId)

    const roomMembers = this.members.get(id) ?? new Map<number, VoiceMember>()
    const previous = roomMembers.get(user.id)
    if (previous) {
      // Same account joined from another client: remove the old client binding.
      const oldClient = this.clients.get(previous.clientId)
      if (oldClient && oldClient.roomId === id) this.clients.delete(previous.clientId)
      roomMembers.delete(user.id)
    }
    if (roomMembers.size >= Number(row.max_participants)) {
      throw new AppError('CONFLICT', `Der Sprachchat ist voll (maximal ${Number(row.max_participants)} Teilnehmer).`)
    }

    if (!row.is_public) {
      if (!password) {
        throw new AppError('VALIDATION', 'Dieser Sprachchat ist passwortgeschützt. Bitte gib das Passwort ein.')
      }
      if (!row.password_hash || !row.password_salt || !verifyPassword(password, row.password_hash, row.password_salt)) {
        throw new AppError('FORBIDDEN', 'Das Passwort für diesen Sprachchat ist falsch.')
      }
    }

    roomMembers.set(user.id, {
      userId: user.id,
      clientId,
      muted: false,
      joinedAt: new Date(now).toISOString()
    })
    this.members.set(id, roomMembers)
    this.clients.set(clientId, { userId: user.id, roomId: id, lastSeen: now })
    return this.toRoom(row)
  }

  leave(clientId: string): number | null {
    return this.removeClientEntry(clientId)
  }

  currentRoomId(clientId: string): number | null {
    return this.clients.get(clientId)?.roomId ?? null
  }

  setMuted(clientId: string, muted: boolean): number {
    const entry = this.clients.get(clientId)
    if (!entry) throw new AppError('CONFLICT', 'Du bist in keinem Sprachchat.')
    const member = this.members.get(entry.roomId)?.get(entry.userId)
    if (!member || member.clientId !== clientId) throw new AppError('CONFLICT', 'Du bist in keinem Sprachchat.')
    member.muted = Boolean(muted)
    entry.lastSeen = this.now()
    return entry.roomId
  }

  signal(clientId: string, toUserId: number, _data: VoiceSignalData): { roomId: number; fromUserId: number } {
    const entry = this.clients.get(clientId)
    if (!entry) throw new AppError('CONFLICT', 'Du bist in keinem Sprachchat.')
    if (toUserId === entry.userId) throw new AppError('VALIDATION', 'Du kannst keine Signale an dich selbst senden.')
    const recipient = this.members.get(entry.roomId)?.get(toUserId)
    if (!recipient) throw new AppError('CONFLICT', 'Das Mitglied ist nicht im selben Sprachchat.')
    entry.lastSeen = this.now()
    return { roomId: entry.roomId, fromUserId: entry.userId }
  }
}
