import { generateVAPIDKeys, sendNotification } from 'web-push'
import type { ChatMessage, DirectMessage, ServerAccessRequest, ServerRecord } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { getSetting, setSetting } from '../db/schema'

const VAPID_SUBJECT = 'https://community.beerenbande.eu'

export interface PushPayload {
  title: string
  body: string
  url: string
  tag?: string
}

interface SubscriptionRow {
  id: number
  user_id: number
  endpoint: string
  p256dh: string
  auth: string
}

function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim()
  return single.length > max ? `${single.slice(0, max - 1)}…` : single
}

/**
 * Web-Push for the installable web app (phones and browsers). Subscriptions are
 * stored per member; the VAPID key pair is generated once and kept in app_settings.
 * Delivery is best-effort and never blocks chat or moderation actions.
 */
export class PushService {
  readonly publicKey: string
  private readonly privateKey: string

  constructor(private readonly db: AppDatabase) {
    let publicKey = getSetting(db, 'vapidPublicKey') ?? ''
    let privateKey = getSetting(db, 'vapidPrivateKey') ?? ''
    if (!publicKey || !privateKey) {
      const keys = generateVAPIDKeys()
      publicKey = keys.publicKey
      privateKey = keys.privateKey
      db.write(() => {
        setSetting(db, 'vapidPublicKey', publicKey)
        setSetting(db, 'vapidPrivateKey', privateKey)
      })
    }
    this.publicKey = publicKey
    this.privateKey = privateKey
  }

  subscribe(userId: number, input: { endpoint: string; keys: { p256dh: string; auth: string } }): void {
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           user_id = excluded.user_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           updated_at = excluded.updated_at`,
        [userId, input.endpoint, input.keys.p256dh, input.keys.auth, now, now]
      )
    })
  }

  unsubscribe(userId: number, endpoint: string): void {
    this.db.write(() => {
      this.db.run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', [userId, endpoint])
    })
  }

  private subscriptionsForUsers(userIds: number[]): SubscriptionRow[] {
    const unique = [...new Set(userIds)]
    if (unique.length === 0) return []
    const placeholders = unique.map(() => '?').join(', ')
    return this.db.all<SubscriptionRow>(
      `SELECT p.id, p.user_id, p.endpoint, p.p256dh, p.auth
       FROM push_subscriptions p JOIN users u ON u.id = p.user_id
       WHERE p.user_id IN (${placeholders}) AND u.disabled = 0`,
      unique
    )
  }

  private activeUserIds(exceptUserId?: number | null): number[] {
    const rows = this.db.all<{ id: number }>('SELECT id FROM users WHERE disabled = 0')
    return rows.map((row) => Number(row.id)).filter((id) => id !== exceptUserId)
  }

  private adminUserIds(exceptUserId?: number | null): number[] {
    const rows = this.db.all<{ id: number }>("SELECT id FROM users WHERE disabled = 0 AND role = 'admin'")
    return rows.map((row) => Number(row.id)).filter((id) => id !== exceptUserId)
  }

  async sendToUserIds(userIds: number[], payload: PushPayload): Promise<void> {
    const subscriptions = this.subscriptionsForUsers(userIds)
    if (subscriptions.length === 0) return
    const body = JSON.stringify(payload)
    await Promise.allSettled(
      subscriptions.map(async (subscription) => {
        try {
          await sendNotification(
            { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
            body,
            {
              vapidDetails: { subject: VAPID_SUBJECT, publicKey: this.publicKey, privateKey: this.privateKey },
              TTL: 3600,
              urgency: 'normal',
              timeout: 8000
            }
          )
        } catch (error) {
          const statusCode = (error as { statusCode?: number }).statusCode
          if (statusCode === 404 || statusCode === 410) {
            // The browser dropped this subscription; remove it.
            console.warn(`[push] Abo entfernt (${statusCode}):`, error instanceof Error ? error.message : String(error))
            this.db.write(() => {
              this.db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', [subscription.endpoint])
            })
          } else {
            console.warn(
              `[push] Zustellung fehlgeschlagen (${statusCode ?? 'Netzwerk'}):`,
              error instanceof Error ? error.message : String(error)
            )
          }
        }
      })
    )
  }

  notifyChat(message: ChatMessage): void {
    void this.sendToUserIds(this.activeUserIds(message.userId), {
      title: `${message.authorName} im Community-Chat`,
      body: truncate(message.body, 180),
      url: '/#/chat',
      tag: 'community-chat'
    })
  }

  notifyDirectMessage(message: DirectMessage): void {
    void this.sendToUserIds([message.recipientId], {
      title: `${message.authorName} schreibt dir`,
      body: truncate(message.body, 180),
      url: `/#/messages?to=${message.senderId}`,
      tag: `dm-${message.senderId}`
    })
  }

  notifyAdminsNewServer(server: ServerRecord, ownerUsername: string | null): void {
    void this.sendToUserIds(this.adminUserIds(server.ownerId), {
      title: 'Neuer Server wartet auf Prüfung',
      body: `${server.name}${ownerUsername ? ` · von @${ownerUsername}` : ''}`,
      url: '/#/admin?tab=servers',
      tag: 'server-review'
    })
  }

  notifyServerReview(ownerId: number, server: ServerRecord, approved: boolean): void {
    void this.sendToUserIds([ownerId], {
      title: approved ? 'Server freigegeben' : 'Server nicht freigegeben',
      body: approved
        ? `„${server.name}“ ist jetzt im Serverbrowser sichtbar.`
        : `„${server.name}“ wurde von einem Administrator abgelehnt.`,
      url: '/#/member-servers',
      tag: `server-review-${server.id}`
    })
  }

  notifyAccessRequest(server: ServerRecord, request: ServerAccessRequest): void {
    const recipients = server.ownerId !== null ? [server.ownerId] : this.adminUserIds(null)
    void this.sendToUserIds(recipients, {
      title: 'Neue Zugriffsanfrage',
      body: `${request.displayName} (@${request.username}) möchte auf „${server.name}“${request.reason ? `: ${truncate(request.reason, 120)}` : ''}`,
      url: server.ownerId !== null ? '/#/member-servers' : '/#/servers',
      tag: `server-access-${server.id}`
    })
  }

  notifyAccessDecision(
    userId: number,
    server: { id: number; name: string },
    kind: 'accepted' | 'rejected' | 'revoked'
  ): void {
    const title = kind === 'accepted' ? 'Anfrage angenommen' : kind === 'rejected' ? 'Anfrage abgelehnt' : 'Zugriff entzogen'
    const body =
      kind === 'accepted'
        ? `Deine Anfrage für „${server.name}“ wurde angenommen. Du kannst jetzt verbinden.`
        : kind === 'rejected'
          ? `Deine Anfrage für „${server.name}“ wurde abgelehnt. Du kannst eine neue Anfrage stellen.`
          : `Dein Zugriff auf „${server.name}“ wurde entzogen.`
    void this.sendToUserIds([userId], {
      title,
      body,
      url: '/#/servers',
      tag: `server-access-${server.id}`
    })
  }

  sendTest(userId: number): Promise<void> {
    return this.sendToUserIds([userId], {
      title: 'Benachrichtigungen sind aktiv',
      body: 'Du bekommst jetzt Hinweise bei neuen Nachrichten und Server-Prüfungen.',
      url: '/#/messages',
      tag: 'welcome'
    })
  }
}
