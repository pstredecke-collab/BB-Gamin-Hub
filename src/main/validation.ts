import { z } from 'zod'
import { GAME_IDS, POST_TYPES, ROLES, type GameId } from '@shared/types'
import { SERVER_TAG_IDS, SERVER_TAG_LIMIT, normalizeServerTags } from '@shared/serverTags'
import { SERVER_CONDITIONS, SERVER_CONDITION_NOTE_MAX } from '@shared/serverConditions'
import { SERVER_ACCESS_MODES, SERVER_ACCESS_NOTE_MAX, SERVER_ACCESS_REASON_MAX } from '@shared/serverAccess'
import {
  VOICE_ROOM_NAME_MAX,
  VOICE_ROOM_NAME_MIN,
  VOICE_ROOM_PASSWORD_MAX,
  VOICE_ROOM_PASSWORD_MIN
} from '@shared/voice'
import { CHAT_SANCTION_REASON_MAX, CHAT_TIMEOUT_MAX_MINUTES } from '@shared/chatModeration'
import { AppError } from './errors'

const trimmed = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label} ist erforderlich.` })
    .trim()
    .min(min, `${label} muss mindestens ${min} Zeichen lang sein.`)
    .max(max, `${label} darf höchstens ${max} Zeichen lang sein.`)

const usernameSchema = z
  .string({ error: 'Benutzername ist erforderlich.' })
  .trim()
  .regex(/^[a-zA-Z0-9_.-]{3,24}$/, 'Benutzername: 3–24 Zeichen, nur Buchstaben, Zahlen, Punkt, Bindestrich und Unterstrich.')

const passwordSchema = z
  .string({ error: 'Passwort ist erforderlich.' })
  .min(8, 'Das Passwort muss mindestens 8 Zeichen lang sein.')
  .max(200, 'Das Passwort ist zu lang.')
  .refine((value) => /[A-Za-zÄÖÜäöüß]/.test(value) && /\d/.test(value), 'Das Passwort muss Buchstaben und mindestens eine Zahl enthalten.')

const loginPasswordSchema = z.string().min(1, 'Passwort ist erforderlich.').max(200, 'Das Passwort ist zu lang.')

const displayNameSchema = trimmed(2, 32, 'Anzeigename')

const portSchema = z
  .number({ error: 'Port ist erforderlich.' })
  .int('Port muss eine ganze Zahl sein.')
  .min(1, 'Port muss zwischen 1 und 65535 liegen.')
  .max(65535, 'Port muss zwischen 1 und 65535 liegen.')

const dateStringSchema = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Ungültiges Datum.')
  .transform((value) => new Date(value).toISOString())

const dataImageSchema = z
  .string()
  .max(3_000_000, 'Das Bild ist zu groß (maximal 2 MB).')
  .refine((value) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value), 'Nur PNG-, JPEG- oder WebP-Bilder werden unterstützt.')
  .refine((value) => {
    const base64 = value.slice(value.indexOf(',') + 1)
    return Math.floor((base64.length * 3) / 4) <= 2_000_000
  }, 'Das Bild ist zu groß (maximal 2 MB).')

const imageUrlSchema = z
  .string()
  .trim()
  .max(3_000_000, 'Die Bildangabe ist zu groß.')
  .refine((value) => {
    if (value.startsWith('data:')) return dataImageSchema.safeParse(value).success
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && !url.username && !url.password && value.length <= 2000
    } catch {
      return false
    }
  }, 'Bild: Bitte eine HTTPS-Adresse oder eine PNG-/JPEG-/WebP-Datei (max. 2 MB) verwenden.')
  .nullable()
  .optional()
  .transform((value) => (value && value.trim() ? value.trim() : null))

const isoOrNull = z
  .union([dateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((value) => (value ? value : null))

export const setupAdminSchema = z
  .object({
    username: usernameSchema,
    displayName: displayNameSchema,
    password: passwordSchema
  })
  .strict()

export const registerSchema = setupAdminSchema
export const loginSchema = z
  .object({
    username: z.string().trim().min(1, 'Benutzername ist erforderlich.').max(64),
    password: loginPasswordSchema
  })
  .strict()

const preferencesPatchSchema = z
  .object({
    theme: z.enum(['crimson', 'violet', 'ember', 'aurora']),
    startView: z.enum(['dashboard', 'servers', 'favorites', 'news']),
    minimizeToTray: z.boolean(),
    autostart: z.boolean(),
    startMinimized: z.boolean(),
    refreshIntervalSec: z.number().int().min(15).max(600),
    glowEffects: z.boolean(),
    animations: z.boolean()
  })
  .partial()
  .strict()

export const updateProfileSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    avatar: z
      .union([
        z
          .string()
          .max(3_000_000, 'Das Bild ist zu groß (maximal 2 MB).')
          .refine((value) => dataImageSchema.safeParse(value).success, 'Nur PNG-, JPEG- oder WebP-Bilder (max. 2 MB) werden unterstützt.'),
        z.null()
      ])
      .optional(),
    preferences: preferencesPatchSchema.optional()
  })
  .strict()

export const changePasswordSchema = z
  .object({
    currentPassword: loginPasswordSchema,
    newPassword: passwordSchema
  })
  .strict()

export const userCreateSchema = z
  .object({
    username: usernameSchema,
    displayName: displayNameSchema,
    password: passwordSchema,
    role: z.enum(ROLES)
  })
  .strict()

export const userUpdateSchema = z
  .object({
    id: z.number().int().positive(),
    displayName: displayNameSchema.optional(),
    role: z.enum(ROLES).optional(),
    disabled: z.boolean().optional()
  })
  .strict()

export const userResetPasswordSchema = z
  .object({
    id: z.number().int().positive(),
    newPassword: passwordSchema
  })
  .strict()

export const gameUpdateSchema = z
  .object({
    id: z.enum(GAME_IDS),
    input: z
      .object({
        description: trimmed(10, 700, 'Beschreibung').optional(),
        defaultPort: portSchema.optional(),
        defaultQueryPort: portSchema.optional(),
        launchPath: z
          .union([z.string().trim().max(500, 'Der Pfad ist zu lang.'), z.null()])
          .optional()
          .transform((value) => (value === '' ? null : value)),
        enabled: z.boolean().optional()
      })
      .strict()
  })
  .strict()

export const serverInputSchema = z
  .object({
    name: trimmed(2, 60, 'Servername'),
    gameId: z.enum(GAME_IDS, { error: 'Unbekanntes Spiel.' }),
    host: z.string().trim().min(1, 'Serveradresse ist erforderlich.').max(260, 'Serveradresse ist zu lang.'),
    port: portSchema,
    queryPort: portSchema,
    description: z.string().trim().max(1000, 'Beschreibung darf höchstens 1000 Zeichen lang sein.').default(''),
    gameMode: z.string().trim().max(48, 'Spielmodus darf höchstens 48 Zeichen lang sein.').default(''),
    enabled: z.boolean(),
    tags: z
      .array(z.enum(SERVER_TAG_IDS, { error: 'Unbekannter Server-Tag.' }), { error: 'Tags sind ungültig.' })
      .max(SERVER_TAG_LIMIT, `Höchstens ${SERVER_TAG_LIMIT} Tags pro Server.`)
      .transform(normalizeServerTags)
      .optional()
  })
  .strict()

export const serverUpdateSchema = z
  .object({
    id: z.number().int().positive(),
    input: serverInputSchema
  })
  .strict()

export const ownServerInputSchema = serverInputSchema.omit({ enabled: true })
export const proposalInputSchema = ownServerInputSchema

export const serverStatusSchema = z
  .object({
    id: z.number().int().positive(),
    condition: z.enum(SERVER_CONDITIONS, { error: 'Unbekannter Serverstatus.' }),
    note: z
      .string()
      .trim()
      .max(SERVER_CONDITION_NOTE_MAX, `Der Hinweis darf höchstens ${SERVER_CONDITION_NOTE_MAX} Zeichen lang sein.`)
      .optional()
      .default('')
  })
  .strict()

export const serverAccessSchema = z
  .object({
    id: z.number().int().positive(),
    mode: z.enum(SERVER_ACCESS_MODES, { error: 'Unbekannte Zugriffsart.' }),
    note: z
      .string()
      .trim()
      .max(SERVER_ACCESS_NOTE_MAX, `Der Hinweis darf höchstens ${SERVER_ACCESS_NOTE_MAX} Zeichen lang sein.`)
      .optional()
      .default('')
  })
  .strict()

export const accessRequestSchema = z
  .object({
    id: z.number().int().positive(),
    reason: z
      .string()
      .trim()
      .max(SERVER_ACCESS_REASON_MAX, `Die Begründung darf höchstens ${SERVER_ACCESS_REASON_MAX} Zeichen lang sein.`)
      .optional()
      .default('')
  })
  .strict()

export const accessDecisionSchema = z
  .object({
    id: z.number().int().positive(),
    decision: z.enum(['accepted', 'rejected'], { error: 'Entscheidung ist erforderlich.' })
  })
  .strict()

export const serverAccessRequestsSchema = z.object({ serverId: z.number().int().positive() }).strict()

const voiceNameSchema = z
  .string({ error: 'Name ist erforderlich.' })
  .trim()
  .min(VOICE_ROOM_NAME_MIN, `Der Name muss mindestens ${VOICE_ROOM_NAME_MIN} Zeichen lang sein.`)
  .max(VOICE_ROOM_NAME_MAX, `Der Name darf höchstens ${VOICE_ROOM_NAME_MAX} Zeichen lang sein.`)

const optionalVoicePasswordSchema = z
  .string()
  .max(VOICE_ROOM_PASSWORD_MAX, `Das Passwort darf höchstens ${VOICE_ROOM_PASSWORD_MAX} Zeichen lang sein.`)
  .refine(
    (value) => value === '' || value.length >= VOICE_ROOM_PASSWORD_MIN,
    `Das Passwort muss mindestens ${VOICE_ROOM_PASSWORD_MIN} Zeichen lang sein.`
  )
  .optional()

const voiceRoomFields = {
  name: voiceNameSchema,
  isPublic: z.boolean({ error: 'Bitte wähle öffentlich oder passwortgeschützt.' }),
  password: optionalVoicePasswordSchema
}

export const voiceRoomSchema = z.object(voiceRoomFields).strict()

export const voiceRoomUpdateSchema = z
  .object({ id: z.number().int().positive(), ...voiceRoomFields })
  .strict()

export const voiceJoinSchema = z
  .object({
    id: z.number().int().positive(),
    password: z.string().max(VOICE_ROOM_PASSWORD_MAX, 'Das Passwort ist zu lang.').optional()
  })
  .strict()

export const voiceMutedSchema = z.object({ muted: z.boolean({ error: 'Status ist erforderlich.' }) }).strict()

export const voiceSignalSchema = z
  .object({
    toUserId: z.number().int().positive(),
    data: z
      .object({
        type: z.enum(['offer', 'answer', 'candidate', 'bye'], { error: 'Unbekanntes Signal.' }),
        sdp: z.string().max(60_000, 'Signal ist zu groß.').optional(),
        candidate: z.unknown().optional()
      })
      .strict()
      .refine(
        (value) =>
          value.type === 'offer' || value.type === 'answer' ? typeof value.sdp === 'string' && value.sdp.length > 0 : true,
        'Signal ist unvollständig.'
      )
  })
  .strict()

export const proposalVoteSchema = z
  .object({ id: z.number().int().positive(), vote: z.boolean({ error: 'Stimme ist erforderlich.' }) })
  .strict()

export const idSchema = z.object({ id: z.number().int().positive() }).strict()

export const setFavoriteSchema = z
  .object({ id: z.number().int().positive(), favorite: z.boolean() })
  .strict()

export const setRecommendationSchema = z
  .object({ id: z.number().int().positive(), recommended: z.boolean({ error: 'Empfehlung ist erforderlich.' }) })
  .strict()

export const presenceActivitySchema = z
  .object({ serverId: z.number().int().positive().nullable() })
  .strict()

export const presenceLookingForGroupSchema = z
  .object({ enabled: z.boolean({ error: 'Status ist erforderlich.' }) })
  .strict()

export const connectionsLogSchema = z
  .object({
    serverId: z.number().int().positive(),
    success: z.boolean(),
    message: z.string().trim().max(500, 'Die Meldung darf höchstens 500 Zeichen lang sein.').optional().default('')
  })
  .strict()

export const dataImportBundleSchema = z
  .object({
    json: z
      .string({ error: 'Die Importdatei ist erforderlich.' })
      .min(2, 'Die Datei enthält kein gültiges JSON.')
      .max(50_000_000, 'Die Importdatei ist zu groß (maximal 40 MB).')
  })
  .strict()

export const communityUrlSchema = z
  .object({
    url: z.string({ error: 'Adresse ist erforderlich.' }).trim().min(1, 'Bitte gib die Adresse des Community-Dienstes an.').max(300, 'Die Adresse ist zu lang.')
  })
  .strict()

export const newsInputSchema = z
  .object({
    type: z.enum(POST_TYPES, { error: 'Unbekannter Beitragstyp.' }),
    title: trimmed(3, 120, 'Titel'),
    summary: z.string().trim().max(280, 'Kurztext darf höchstens 280 Zeichen lang sein.').default(''),
    body: trimmed(10, 12000, 'Beitragstext'),
    imageUrl: imageUrlSchema,
    eventStart: isoOrNull,
    eventEnd: isoOrNull,
    location: z
      .union([z.string().trim().max(100, 'Ort darf höchstens 100 Zeichen lang sein.'), z.null()])
      .optional()
      .transform((value) => (value ? value : null)),
    pinned: z.boolean(),
    published: z.boolean()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.type === 'event' && !value.eventStart) {
      ctx.addIssue({ code: 'custom', path: ['eventStart'], message: 'Für ein Event ist ein Startdatum erforderlich.' })
    }
    if (value.eventStart && value.eventEnd && Date.parse(value.eventEnd) < Date.parse(value.eventStart)) {
      ctx.addIssue({ code: 'custom', path: ['eventEnd'], message: 'Das Enddatum darf nicht vor dem Startdatum liegen.' })
    }
  })

export const newsUpdateSchema = z
  .object({
    id: z.number().int().positive(),
    input: newsInputSchema
  })
  .strict()

export const announcementInputSchema = z
  .object({
    title: trimmed(3, 100, 'Titel'),
    message: trimmed(3, 600, 'Nachricht'),
    level: z.enum(['info', 'warning', 'maintenance', 'update']),
    active: z.boolean(),
    expiresAt: isoOrNull
  })
  .strict()

export const announcementUpdateSchema = z
  .object({
    id: z.number().int().positive(),
    input: announcementInputSchema
  })
  .strict()

export const newsListSchema = z.object({ includeDrafts: z.boolean().optional() }).strict().optional()
export const announcementListSchema = z.object({ includeInactive: z.boolean().optional() }).strict().optional()

export const chatMessageInputSchema = z
  .object({
    body: z
      .string({ error: 'Nachricht ist erforderlich.' })
      .trim()
      .min(1, 'Nachricht darf nicht leer sein.')
      .max(1000, 'Nachricht darf höchstens 1000 Zeichen lang sein.')
  })
  .strict()

export const chatListSchema = z
  .object({
    beforeId: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).optional()
  })
  .strict()
  .optional()

const chatUserIdSchema = z.number({ error: 'Mitglied ist erforderlich.' }).int('Mitglied ist ungültig.').positive('Mitglied ist ungültig.')

const chatReasonSchema = z
  .string()
  .trim()
  .max(CHAT_SANCTION_REASON_MAX, `Grund darf höchstens ${CHAT_SANCTION_REASON_MAX} Zeichen lang sein.`)
  .optional()

export const chatTimeoutSchema = z
  .object({
    userId: chatUserIdSchema,
    durationMinutes: z
      .number({ error: 'Dauer ist erforderlich.' })
      .int('Dauer muss eine ganze Zahl sein.')
      .min(1, 'Dauer muss zwischen 1 Minute und 30 Tagen liegen.')
      .max(CHAT_TIMEOUT_MAX_MINUTES, 'Dauer muss zwischen 1 Minute und 30 Tagen liegen.'),
    reason: chatReasonSchema
  })
  .strict()

export const chatUserSchema = z.object({ userId: chatUserIdSchema }).strict()

export const chatBanSchema = z.object({ userId: chatUserIdSchema, reason: chatReasonSchema }).strict()

export const dmSendSchema = z
  .object({
    recipientId: z.number().int().positive({ error: 'Empfänger ist erforderlich.' }),
    body: z
      .string({ error: 'Nachricht ist erforderlich.' })
      .trim()
      .min(1, 'Nachricht darf nicht leer sein.')
      .max(1000, 'Nachricht darf höchstens 1000 Zeichen lang sein.')
  })
  .strict()

export const dmListSchema = z
  .object({
    peerId: z.number().int().positive({ error: 'Mitglied ist erforderlich.' }),
    beforeId: z.number().int().positive().optional(),
    limit: z.number().int().min(1).max(100).optional()
  })
  .strict()

export const dmPeerSchema = z.object({ peerId: z.number().int().positive({ error: 'Mitglied ist erforderlich.' }) }).strict()

export const pushSubscribeSchema = z
  .object({
    endpoint: z
      .string({ error: 'Push-Adresse ist erforderlich.' })
      .trim()
      .max(1000, 'Push-Adresse ist zu lang.')
      .refine((value) => {
        try {
          return new URL(value).protocol === 'https:'
        } catch {
          return false
        }
      }, 'Push-Adresse ist ungültig.'),
    keys: z
      .object({
        p256dh: z.string().trim().min(20, 'Push-Schlüssel ist ungültig.').max(300, 'Push-Schlüssel ist zu lang.'),
        auth: z.string().trim().min(8, 'Push-Schlüssel ist ungültig.').max(200, 'Push-Schlüssel ist zu lang.')
      })
      .strict()
  })
  .strict()

export const pushUnsubscribeSchema = z
  .object({
    endpoint: z.string().trim().min(1, 'Push-Adresse ist erforderlich.').max(1000, 'Push-Adresse ist zu lang.')
  })
  .strict()

export const maintenanceInputSchema = z
  .object({
    active: z.boolean({ error: 'Wartungsstatus ist erforderlich.' }),
    message: z
      .string()
      .trim()
      .max(300, 'Die Wartungsnachricht darf höchstens 300 Zeichen lang sein.')
      .optional()
      .default('')
  })
  .strict()

export const globalSettingsUpdateSchema = z
  .object({
    discordUrl: z
      .string()
      .trim()
      .max(300, 'Die Discord-Adresse ist zu lang.')
      .refine((value) => value === '' || isDiscordInviteUrl(value), 'Bitte eine gültige https://discord.gg/… oder https://discord.com/invite/… Adresse angeben.')
  })
  .strict()

function isDiscordInviteUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    if (host === 'discord.gg' || host === 'www.discord.gg') return /^\/[A-Za-z0-9-]+\/?$/.test(url.pathname)
    if (host === 'discord.com' || host === 'www.discord.com' || host === 'discordapp.com') {
      return /^\/invite\/[A-Za-z0-9-]+\/?$/.test(url.pathname)
    }
    return false
  } catch {
    return false
  }
}

export function parseInput<T>(schema: z.ZodType<T>, data: unknown, label = 'Eingabe'): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    const issue = result.error.issues[0]
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
    throw new AppError('VALIDATION', issue ? `${path}${issue.message}` : `${label} ist ungültig.`)
  }
  return result.data
}

export type SetupAdminInput = z.infer<typeof setupAdminSchema>
export type LoginInput = z.infer<typeof loginSchema>
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>
export type UserCreateInput = z.infer<typeof userCreateSchema>
export type UserUpdateInput = z.infer<typeof userUpdateSchema>
export type GameUpdateParsed = z.infer<typeof gameUpdateSchema>
export type ServerInputParsed = z.infer<typeof serverInputSchema>
export type NewsInputParsed = z.infer<typeof newsInputSchema>
export type AnnouncementInputParsed = z.infer<typeof announcementInputSchema>
export type ChatMessageInputParsed = z.infer<typeof chatMessageInputSchema>

export const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{3,24}$/
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase()
}

export function assertGameId(value: unknown): GameId {
  if (typeof value !== 'string' || !(GAME_IDS as readonly string[]).includes(value)) {
    throw new AppError('VALIDATION', 'Unbekanntes Spiel.')
  }
  return value as GameId
}
