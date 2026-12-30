import { z } from 'zod'
import { GAME_IDS, POST_TYPES, type UserPreferences, type UserPublic } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { setSetting, getSetting } from '../db/schema'
import { AppError } from '../errors'
import { normalizeHost } from '../utils/network'
import {
  announcementInputSchema,
  globalSettingsUpdateSchema,
  newsInputSchema,
  parseInput,
  serverInputSchema
} from '../validation'
import type { AnnouncementService } from './announcementService'
import type { GameService } from './gameService'
import type { NewsService } from './newsService'
import type { ServerService } from './serverService'
import type { SettingsService } from './settingsService'
import type { AuthService } from './authService'
import { parsePreferences } from './authService'

export const EXPORT_FORMAT = 'beerenbande-gaming-hub-export'
export const EXPORT_VERSION = 1
export const MAX_IMPORT_BYTES = 40 * 1024 * 1024

const portSchema = z.number().int().min(1).max(65535)
const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Ungültiges Datum.')
const absolutePath = z
  .string()
  .max(500)
  .refine((value) => {
    if (value.includes('\0') || value.split(/[\\/]+/).includes('..')) return false
    return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value) || value.startsWith('/')
  }, 'Ungültiger Startprogramm-Pfad.')

const fullExportSchema = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    version: z.literal(EXPORT_VERSION),
    scope: z.literal('full'),
    exportedAt: z.string(),
    appVersion: z.string().max(40).optional(),
    data: z
      .object({
        games: z
          .array(
            z
              .object({
                id: z.enum(GAME_IDS),
                enabled: z.boolean(),
                description: z.string().min(10).max(700),
                defaultPort: portSchema,
                defaultQueryPort: portSchema,
                launchPath: absolutePath.nullable()
              })
              .strict()
          )
          .max(50),
        servers: z
          .array(
            z
              .object({
                gameId: z.enum(GAME_IDS),
                name: z.string(),
                host: z.string(),
                port: portSchema,
                queryPort: portSchema,
                description: z.string(),
                gameMode: z.string(),
                enabled: z.boolean()
              })
              .strict()
          )
          .max(5000),
        news: z
          .array(
            z
              .object({
                type: z.enum(POST_TYPES),
                title: z.string(),
                summary: z.string(),
                body: z.string(),
                imageUrl: z.string().nullable(),
                eventStart: z.string().nullable(),
                eventEnd: z.string().nullable(),
                location: z.string().nullable(),
                pinned: z.boolean(),
                published: z.boolean(),
                authorName: z.string().max(80),
                createdAt: isoDate,
                updatedAt: isoDate
              })
              .strict()
          )
          .max(5000),
        announcements: z
          .array(
            z
              .object({
                title: z.string(),
                message: z.string(),
                level: z.enum(['info', 'warning', 'maintenance', 'update']),
                active: z.boolean(),
                expiresAt: z.string().nullable(),
                createdAt: isoDate,
                updatedAt: isoDate
              })
              .strict()
          )
          .max(1000),
        settings: z.object({ discordUrl: z.string().max(300) }).strict()
      })
      .strict()
  })
  .strict()

export interface ExportBundle {
  fileName: string
  json: string
  scope: 'full' | 'personal'
  summary: string
}

export interface ImportSummary {
  serversAdded: number
  serversSkipped: number
  newsAdded: number
  newsSkipped: number
  announcementsAdded: number
  announcementsSkipped: number
  gamesUpdated: number
  settingsUpdated: boolean
  summary: string
}

export class DataTransferService {
  constructor(
    private readonly db: AppDatabase,
    private readonly appVersion: string,
    private readonly auth: AuthService,
    private readonly games: GameService,
    private readonly servers: ServerService,
    private readonly news: NewsService,
    private readonly announcements: AnnouncementService,
    private readonly settings: SettingsService
  ) {}

  buildExport(actor: UserPublic): ExportBundle {
    const now = new Date()
    const stamp = now.toISOString().slice(0, 10)
    if (actor.role === 'admin') {
      const payload = {
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        scope: 'full' as const,
        exportedAt: now.toISOString(),
        appVersion: this.appVersion,
        data: {
          games: this.games.list().map((game) => ({
            id: game.id,
            enabled: game.enabled,
            description: game.description,
            defaultPort: game.defaultPort,
            defaultQueryPort: game.defaultQueryPort,
            launchPath: game.launchPath
          })),
          servers: this.servers.listAllRows().map((row) => ({
            gameId: row.game_id,
            name: row.name,
            host: row.host,
            port: Number(row.port),
            queryPort: Number(row.query_port),
            description: row.description,
            gameMode: row.game_mode,
            enabled: Boolean(row.enabled)
          })),
          news: this.news.list(true).map((post) => ({
            type: post.type,
            title: post.title,
            summary: post.summary,
            body: post.body,
            imageUrl: post.imageUrl,
            eventStart: post.eventStart,
            eventEnd: post.eventEnd,
            location: post.location,
            pinned: post.pinned,
            published: post.published,
            authorName: post.authorName,
            createdAt: post.createdAt,
            updatedAt: post.updatedAt
          })),
          announcements: this.announcements.listAll().map((item) => ({
            title: item.title,
            message: item.message,
            level: item.level,
            active: item.active,
            expiresAt: item.expiresAt,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt
          })),
          settings: { discordUrl: this.settings.getGlobal().discordUrl }
        }
      }
      const serverCount = payload.data.servers.length
      const newsCount = payload.data.news.length
      const announcementCount = payload.data.announcements.length
      return {
        fileName: `beerenbande-backup-${stamp}.json`,
        json: JSON.stringify(payload, null, 2),
        scope: 'full',
        summary: `${serverCount} Server, ${newsCount} Beiträge und ${announcementCount} Ankündigungen exportiert. Benutzerkonten und Passwörter sind nicht enthalten.`
      }
    }

    const session = this.auth.getSessionInfo(actor.id)
    const recent = this.servers.recentConnections(actor.id, 50).map((entry) => ({
      serverName: entry.serverName,
      gameId: entry.gameId,
      host: entry.host,
      port: entry.port,
      connectedAt: entry.connectedAt,
      success: entry.success,
      message: entry.message
    }))
    const favorites = this.servers.favoriteAddresses(actor.id)
    const payload = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      scope: 'personal' as const,
      exportedAt: now.toISOString(),
      appVersion: this.appVersion,
      data: {
        profile: {
          username: actor.username,
          displayName: actor.displayName,
          preferences: session.preferences satisfies UserPreferences
        },
        favorites,
        recentConnections: recent
      }
    }
    return {
      fileName: `beerenbande-profil-${actor.username}-${stamp}.json`,
      json: JSON.stringify(payload, null, 2),
      scope: 'personal',
      summary: `${favorites.length} Favoriten und ${recent.length} letzte Verbindungen exportiert.`
    }
  }

  importJson(json: string): ImportSummary {
    if (Buffer.byteLength(json, 'utf8') > MAX_IMPORT_BYTES) {
      throw new AppError('VALIDATION', 'Die Importdatei ist zu groß (maximal 40 MB).')
    }
    let raw: unknown
    try {
      raw = JSON.parse(json)
    } catch {
      throw new AppError('VALIDATION', 'Die Datei enthält kein gültiges JSON.')
    }
    if (raw && typeof raw === 'object') {
      const record = raw as Record<string, unknown>
      if (record.format !== EXPORT_FORMAT) {
        throw new AppError('VALIDATION', 'Die Datei ist kein BEERENBANDE-Export.')
      }
      if (record.scope === 'personal') {
        throw new AppError(
          'VALIDATION',
          'Persönliche Exporte enthalten nur eigene Profildaten und können nicht als Community-Backup importiert werden.'
        )
      }
      if (typeof record.version === 'number' && record.version > EXPORT_VERSION) {
        throw new AppError('VALIDATION', 'Dieser Export stammt aus einer neueren Launcher-Version und wird nicht unterstützt.')
      }
    }
    const parsed = fullExportSchema.safeParse(raw)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
      throw new AppError('VALIDATION', `Importdatei ist ungültig. ${path}${issue?.message ?? ''}`.trim())
    }
    const bundle = parsed.data.data

    // Validate all entries before writing anything.
    const games = this.games.list()
    for (const game of bundle.games) {
      if (!games.some((entry) => entry.id === game.id)) {
        throw new AppError('VALIDATION', `Unbekanntes Spiel im Import: ${game.id}`)
      }
    }
    const settingsInput = parseInput(globalSettingsUpdateSchema, bundle.settings)
    const serverInputs = bundle.servers.map((entry, index) => {
      const input = parseInput(serverInputSchema, entry)
      try {
        return { ...input, host: normalizeHost(input.host), index }
      } catch {
        throw new AppError('VALIDATION', `Server #${index + 1}: Ungültige Serveradresse.`)
      }
    })
    const newsInputs = bundle.news.map((entry, index) => {
      try {
        const input = parseInput(newsInputSchema, {
          type: entry.type,
          title: entry.title,
          summary: entry.summary,
          body: entry.body,
          imageUrl: entry.imageUrl,
          eventStart: entry.eventStart,
          eventEnd: entry.eventEnd,
          location: entry.location,
          pinned: entry.pinned,
          published: entry.published
        })
        return {
          input,
          authorName: entry.authorName.trim().slice(0, 80) || 'Import',
          createdAt: new Date(entry.createdAt).toISOString(),
          updatedAt: new Date(entry.updatedAt).toISOString()
        }
      } catch (error) {
        const message = error instanceof AppError ? error.message : 'Ungültiger Beitrag.'
        throw new AppError('VALIDATION', `Beitrag #${index + 1}: ${message}`)
      }
    })
    const announcementInputs = bundle.announcements.map((entry, index) => {
      try {
        const input = parseInput(announcementInputSchema, {
          title: entry.title,
          message: entry.message,
          level: entry.level,
          active: entry.active,
          expiresAt: entry.expiresAt
        })
        return {
          input,
          createdAt: new Date(entry.createdAt).toISOString(),
          updatedAt: new Date(entry.updatedAt).toISOString()
        }
      } catch (error) {
        const message = error instanceof AppError ? error.message : 'Ungültige Ankündigung.'
        throw new AppError('VALIDATION', `Ankündigung #${index + 1}: ${message}`)
      }
    })

    const now = new Date().toISOString()
    const summary: ImportSummary = {
      serversAdded: 0,
      serversSkipped: 0,
      newsAdded: 0,
      newsSkipped: 0,
      announcementsAdded: 0,
      announcementsSkipped: 0,
      gamesUpdated: 0,
      settingsUpdated: false,
      summary: ''
    }

    this.db.write(() => {
      for (const game of bundle.games) {
        this.db.run(
          `UPDATE games SET enabled = ?, description = ?, default_port = ?, default_query_port = ?, launch_path = ?, updated_at = ? WHERE id = ?`,
          [game.enabled ? 1 : 0, game.description, game.defaultPort, game.defaultQueryPort, game.launchPath, now, game.id]
        )
        summary.gamesUpdated += 1
      }

      for (const server of serverInputs) {
        const duplicate = this.db.get<{ id: number }>(
          'SELECT id FROM servers WHERE game_id = ? AND host = ? AND port = ?',
          [server.gameId, server.host, server.port]
        )
        if (duplicate) {
          summary.serversSkipped += 1
          continue
        }
        this.db.run(
          `INSERT INTO servers (game_id, name, host, port, query_port, description, game_mode, enabled, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          [
            server.gameId,
            server.name,
            server.host,
            server.port,
            server.queryPort,
            server.description,
            server.gameMode,
            server.enabled ? 1 : 0,
            now,
            now
          ]
        )
        summary.serversAdded += 1
      }

      for (const post of newsInputs) {
        const duplicate = this.db.get<{ id: number }>(
          'SELECT id FROM news_posts WHERE type = ? AND title = ? AND created_at = ?',
          [post.input.type, post.input.title, post.createdAt]
        )
        if (duplicate) {
          summary.newsSkipped += 1
          continue
        }
        this.db.run(
          `INSERT INTO news_posts
            (type, title, summary, body, image_url, event_start, event_end, location, pinned, published, author_id, author_name, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
          [
            post.input.type,
            post.input.title,
            post.input.summary,
            post.input.body,
            post.input.imageUrl,
            post.input.eventStart,
            post.input.eventEnd,
            post.input.location,
            post.input.pinned ? 1 : 0,
            post.input.published ? 1 : 0,
            post.authorName,
            post.createdAt,
            post.updatedAt
          ]
        )
        summary.newsAdded += 1
      }

      for (const item of announcementInputs) {
        const duplicate = this.db.get<{ id: number }>(
          'SELECT id FROM announcements WHERE title = ? AND message = ? AND created_at = ?',
          [item.input.title, item.input.message, item.createdAt]
        )
        if (duplicate) {
          summary.announcementsSkipped += 1
          continue
        }
        this.db.run(
          `INSERT INTO announcements (title, message, level, active, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            item.input.title,
            item.input.message,
            item.input.level,
            item.input.active ? 1 : 0,
            item.input.expiresAt,
            item.createdAt,
            item.updatedAt
          ]
        )
        summary.announcementsAdded += 1
      }

      const currentDiscord = getSetting(this.db, 'discordUrl') ?? ''
      if (currentDiscord !== settingsInput.discordUrl) {
        setSetting(this.db, 'discordUrl', settingsInput.discordUrl)
        summary.settingsUpdated = true
      }
    })

    const skippedTotal = summary.serversSkipped + summary.newsSkipped + summary.announcementsSkipped
    const count = (value: number, singular: string, plural: string): string => `${value} ${value === 1 ? singular : plural}`
    summary.summary =
      `${count(summary.serversAdded, 'Server', 'Server')}, ${count(summary.newsAdded, 'Beitrag', 'Beiträge')} und ${count(summary.announcementsAdded, 'Ankündigung', 'Ankündigungen')} importiert` +
      (skippedTotal > 0 ? `, ${count(skippedTotal, 'Duplikat', 'Duplikate')} übersprungen` : '') +
      `. ${summary.gamesUpdated} Spielkonfigurationen aktualisiert. Benutzerkonten bleiben unverändert.`
    return summary
  }
}

export { parsePreferences }
