import type { AnnouncementInput, AnnouncementLevel, LauncherAnnouncement } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'

interface AnnouncementRow {
  id: number
  title: string
  message: string
  level: AnnouncementLevel
  active: number
  expires_at: string | null
  created_at: string
  updated_at: string
}

function toRecord(row: AnnouncementRow): LauncherAnnouncement {
  return {
    id: Number(row.id),
    title: row.title,
    message: row.message,
    level: row.level,
    active: Boolean(row.active),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class AnnouncementService {
  constructor(private readonly db: AppDatabase) {}

  listActive(now = new Date().toISOString()): LauncherAnnouncement[] {
    const rows = this.db.all<AnnouncementRow>(
      `SELECT * FROM announcements
       WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY created_at DESC, id DESC`,
      [now]
    )
    return rows.map(toRecord)
  }

  listAll(): LauncherAnnouncement[] {
    return this.db.all<AnnouncementRow>('SELECT * FROM announcements ORDER BY created_at DESC, id DESC').map(toRecord)
  }

  private getRow(id: number): AnnouncementRow {
    const row = this.db.get<AnnouncementRow>('SELECT * FROM announcements WHERE id = ?', [id])
    if (!row) throw new AppError('NOT_FOUND', 'Launcher-Ankündigung wurde nicht gefunden.')
    return row
  }

  create(input: AnnouncementInput): LauncherAnnouncement {
    const now = new Date().toISOString()
    let id: number
    this.db.write(() => {
      const result = this.db.run(
        `INSERT INTO announcements (title, message, level, active, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [input.title.trim(), input.message.trim(), input.level, input.active ? 1 : 0, input.expiresAt, now, now]
      )
      id = result.lastInsertRowid
    })
    return toRecord(this.getRow(id!))
  }

  update(id: number, input: AnnouncementInput): LauncherAnnouncement {
    this.getRow(id)
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `UPDATE announcements SET title = ?, message = ?, level = ?, active = ?, expires_at = ?, updated_at = ? WHERE id = ?`,
        [input.title.trim(), input.message.trim(), input.level, input.active ? 1 : 0, input.expiresAt, now, id]
      )
    })
    return toRecord(this.getRow(id))
  }

  delete(id: number): void {
    this.getRow(id)
    this.db.write(() => {
      this.db.run('DELETE FROM announcements WHERE id = ?', [id])
    })
  }
}
