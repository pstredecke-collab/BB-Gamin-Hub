import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  CircleAlert,
  Lock,
  MessagesSquare,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Trash2,
  Users
} from 'lucide-react'
import type { ChatMessage, ChatModerationState } from '@shared/types'
import { canTimeoutChatUser, formatSanctionTime, isChatModerator } from '@shared/chatModeration'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage, onEvent } from '@/lib/api'
import { cn, formatDateTime, formatTime } from '@/lib/format'
import { Avatar, Badge, EmptyState, Spinner, SpinnerBlock } from '@/components/ui'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ChatModerationModal } from '@/components/ChatModerationModal'

const PAGE_SIZE = 50
const MAX_LENGTH = 1000
const COUNTER_THRESHOLD = 850
const STICK_THRESHOLD_PX = 140
const TEXTAREA_MAX_HEIGHT_PX = 148

function dayKey(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function dayLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const sameDay = (a: Date, b: Date): boolean =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(date, today)) return 'Heute'
  if (sameDay(date, yesterday)) return 'Gestern'
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric'
  }).format(date)
}

function sortMessages(messages: ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) => a.id - b.id)
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(current.map((message) => message.id))
  return sortMessages([...current, ...incoming.filter((message) => !seen.has(message.id))])
}

export function ChatPage(): React.JSX.Element {
  const { session, toast } = useApp()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [unseen, setUnseen] = useState(0)
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [moderation, setModeration] = useState<ChatModerationState | null>(null)
  const [moderationOpen, setModerationOpen] = useState(false)
  const [moderationTargetId, setModerationTargetId] = useState<number | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const listRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const stickRef = useRef(true)
  const prependRef = useRef(false)
  const previousHeightRef = useRef<number | null>(null)
  const loadingOlderRef = useRef(false)
  const currentUserId = session?.user.id ?? null
  const currentUserIdRef = useRef<number | null>(currentUserId)

  const actorRole = session?.user.role ?? 'member'
  const canModerate = isChatModerator(actorRole)

  useEffect(() => {
    currentUserIdRef.current = currentUserId
  }, [currentUserId])

  const loadInitial = useCallback(async (): Promise<void> => {
    setLoading(true)
    setLoadError(null)
    try {
      const page = await api('chat.list', { limit: PAGE_SIZE })
      stickRef.current = true
      prependRef.current = false
      previousHeightRef.current = null
      setMessages((previous) => mergeMessages(page.messages, previous))
      setHasMore(page.hasMore)
      setUnseen(0)
    } catch (error) {
      setLoadError(getErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadInitial()
  }, [loadInitial])

  const loadModeration = useCallback(async (): Promise<void> => {
    try {
      setModeration(await api('chat.moderation'))
    } catch {
      // Moderation status is best-effort; chat errors are shown by the initial load.
    }
  }, [])

  useEffect(() => {
    if (!session) {
      setModeration(null)
      return
    }
    void loadModeration()
  }, [session?.user.id, loadModeration])

  // Live updates pushed from the main process / dev API.
  useEffect(() => {
    const offMessage = onEvent('chat:message', (message) => {
      setMessages((previous) => (previous.some((entry) => entry.id === message.id) ? previous : mergeMessages(previous, [message])))
      if (!stickRef.current && message.userId !== currentUserIdRef.current) {
        setUnseen((count) => count + 1)
      }
    })
    const offDelete = onEvent('chat:delete', ({ id }) => {
      setMessages((previous) => previous.filter((entry) => entry.id !== id))
      setDeleteTarget((target) => (target?.id === id ? null : target))
    })
    const offModeration = onEvent('chat:moderation', () => {
      void loadModeration()
    })
    return () => {
      offMessage()
      offDelete()
      offModeration()
    }
  }, [loadModeration])

  // Re-render when an active timeout expires so the composer unlocks automatically.
  useEffect(() => {
    if (!moderation?.me.timeoutUntil) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [moderation?.me.timeoutUntil])

  const membersById = useMemo(
    () => new Map((moderation?.members ?? []).map((entry) => [entry.userId, entry])),
    [moderation]
  )

  const meState = moderation?.me ?? null
  const meBanned = Boolean(meState?.banned)
  const meTimeoutUntil =
    meState?.timeoutUntil && Date.parse(meState.timeoutUntil) > nowMs ? meState.timeoutUntil : null
  const chatBlocked = meBanned || meTimeoutUntil !== null
  const activeSanctionCount =
    session && canModerate
      ? (moderation?.members ?? []).filter(
          (entry) =>
            entry.userId !== session.user.id &&
            canTimeoutChatUser(session.user, entry) &&
            (entry.banned || (entry.timeoutUntil !== null && Date.parse(entry.timeoutUntil) > nowMs))
        ).length
      : 0

  // Keep the newest message in view unless the user scrolled up or older messages were prepended.
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    if (prependRef.current) {
      prependRef.current = false
      if (previousHeightRef.current !== null) {
        el.scrollTop = el.scrollHeight - previousHeightRef.current
      }
      previousHeightRef.current = null
      return
    }
    if (stickRef.current) el.scrollTop = el.scrollHeight
  }, [messages, loading])

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT_PX)}px`
    el.style.overflowY = el.scrollHeight > TEXTAREA_MAX_HEIGHT_PX ? 'auto' : 'hidden'
  }, [draft])

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto'): void => {
    const el = listRef.current
    stickRef.current = true
    setUnseen(0)
    if (behavior === 'smooth') el?.scrollTo({ top: el.scrollHeight, behavior })
    else if (el) el.scrollTop = el.scrollHeight
  }, [])

  const handleScroll = (): void => {
    const el = listRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX
    stickRef.current = nearBottom
    if (nearBottom) setUnseen(0)
  }

  const loadOlder = useCallback(async (): Promise<void> => {
    if (loadingOlderRef.current || !hasMore || messages.length === 0) return
    loadingOlderRef.current = true
    setLoadingOlder(true)
    const el = listRef.current
    previousHeightRef.current = el ? el.scrollHeight : null
    try {
      const page = await api('chat.list', { beforeId: messages[0].id, limit: PAGE_SIZE })
      if (page.messages.length === 0) {
        previousHeightRef.current = null
        setHasMore(false)
        return
      }
      prependRef.current = true
      stickRef.current = false
      setMessages((previous) => mergeMessages(page.messages, previous))
      setHasMore(page.hasMore)
    } catch (error) {
      previousHeightRef.current = null
      toast.error('Ältere Nachrichten konnten nicht geladen werden', getErrorMessage(error))
    } finally {
      loadingOlderRef.current = false
      setLoadingOlder(false)
    }
  }, [hasMore, messages, toast])

  const sendMessage = useCallback(async (): Promise<void> => {
    const body = draft.trim()
    if (!body || sending || chatBlocked) return
    if (body.length > MAX_LENGTH) {
      toast.error('Nachricht zu lang', `Eine Nachricht darf höchstens ${MAX_LENGTH} Zeichen lang sein.`)
      return
    }
    setSending(true)
    try {
      const message = await api('chat.send', { body })
      stickRef.current = true
      setMessages((previous) => (previous.some((entry) => entry.id === message.id) ? previous : mergeMessages(previous, [message])))
      setDraft('')
      setUnseen(0)
      requestAnimationFrame(() => {
        const el = listRef.current
        if (el) el.scrollTop = el.scrollHeight
        textareaRef.current?.focus()
      })
    } catch (error) {
      toast.error('Nachricht nicht gesendet', getErrorMessage(error))
      void loadModeration()
    } finally {
      setSending(false)
    }
  }, [chatBlocked, draft, loadModeration, sending, toast])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void sendMessage()
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await api('chat.delete', { id: deleteTarget.id })
      setMessages((previous) => previous.filter((entry) => entry.id !== deleteTarget.id))
      setDeleteTarget(null)
      toast.success('Nachricht gelöscht')
    } catch (error) {
      toast.error('Nachricht konnte nicht gelöscht werden', getErrorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  const openModeration = useCallback(
    (userId: number | null): void => {
      setModerationTargetId(userId)
      setModerationOpen(true)
      void loadModeration()
    },
    [loadModeration]
  )

  const closeModeration = useCallback((): void => {
    setModerationOpen(false)
    setModerationTargetId(null)
  }, [])

  if (!session) return <></>

  return (
    <div className="chat-page">
      <section className="chat-panel panel" aria-label="Community-Chat">
        <header className="chat-head">
          <div className="chat-head__title">
            <span className="chat-head__icon">
              <MessagesSquare size={20} />
            </span>
            <div>
              <h2>Allgemeiner Chat</h2>
              <p>Alle Mitglieder schreiben in einem gemeinsamen Raum.</p>
            </div>
          </div>
          <div className="chat-head__meta">
            {canModerate && (
              <button
                type="button"
                className="btn btn--ghost btn--small chat-mod-trigger"
                onClick={() => openModeration(null)}
                title="Chat moderieren: Timeouts und Banns verwalten"
              >
                <Shield size={15} aria-hidden="true" /> Moderation
                {activeSanctionCount > 0 && <span className="chat-mod-count">{activeSanctionCount}</span>}
              </button>
            )}
            <span className="chat-head__note">
              <Users size={14} /> Für alle Mitglieder sichtbar
            </span>
          </div>
        </header>

        <div className="chat-stream">
          <div className="chat-body" ref={listRef} onScroll={handleScroll} role="log" aria-label="Chatverlauf">
            {loading ? (
              <SpinnerBlock label="Chat wird geladen …" />
            ) : loadError && messages.length === 0 ? (
              <EmptyState
                icon={CircleAlert}
                title="Chat konnte nicht geladen werden"
                text={loadError}
                action={
                  <button type="button" className="btn btn--ghost" onClick={() => void loadInitial()}>
                    <RefreshCw size={15} /> Erneut versuchen
                  </button>
                }
              />
            ) : messages.length === 0 ? (
              <EmptyState
                icon={MessagesSquare}
                title="Noch keine Nachrichten"
                text="Hier ist noch nichts los. Schreib die erste Nachricht an die Community!"
              />
            ) : (
              <>
                {hasMore && (
                  <div className="chat-older">
                    <button type="button" className="btn btn--ghost btn--small" onClick={() => void loadOlder()} disabled={loadingOlder}>
                      {loadingOlder ? <Spinner size={14} /> : <ArrowDown size={14} className="chat-older__icon" />}
                      {loadingOlder ? 'Wird geladen …' : 'Ältere Nachrichten laden'}
                    </button>
                  </div>
                )}
                {messages.map((message, index) => {
                  const previous = index > 0 ? messages[index - 1] : null
                  const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt)
                  const own = message.userId !== null && message.userId === session.user.id
                  const canDelete = own || canModerate
                  const targetState = canModerate && message.userId !== null ? membersById.get(message.userId) : undefined
                  const targetTimeoutActive = Boolean(targetState?.timeoutUntil && Date.parse(targetState.timeoutUntil) > nowMs)
                  const canOpenModeration =
                    canModerate &&
                    !own &&
                    message.userId !== null &&
                    Boolean(targetState) &&
                    canTimeoutChatUser(session.user, { role: message.authorRole, isOwner: message.authorIsOwner })
                  const deleteTitle = own
                    ? 'Eigene Nachricht löschen'
                    : session.user.role === 'admin'
                      ? 'Nachricht als Administrator löschen'
                      : 'Nachricht als Moderator löschen'
                  return (
                    <Fragment key={message.id}>
                      {newDay && (
                        <div className="chat-day">
                          <span>{dayLabel(message.createdAt)}</span>
                        </div>
                      )}
                      <article
                        className={cn(
                          'chat-msg',
                          own && 'is-own',
                          message.authorRole === 'admin' && 'is-admin',
                          message.authorRole === 'moderator' && 'is-moderator'
                        )}
                      >
                        <Avatar name={message.authorName} src={message.authorAvatar} size={36} />
                        <div className="chat-msg__content">
                          <header className="chat-msg__head">
                            <strong className="chat-msg__author">{message.authorName}</strong>
                            {message.authorIsOwner ? (
                              <Badge tone="violet">Inhaber</Badge>
                            ) : message.authorRole === 'admin' ? (
                              <Badge tone="violet">Admin</Badge>
                            ) : message.authorRole === 'moderator' ? (
                              <Badge tone="info">Moderator</Badge>
                            ) : null}
                            {!own && canModerate && targetState?.banned && (
                              <Badge tone="danger" dot>
                                Gebannt
                              </Badge>
                            )}
                            {!own && canModerate && !targetState?.banned && targetTimeoutActive && (
                              <Badge tone="warning" dot>
                                Stumm
                              </Badge>
                            )}
                            {own && <span className="chat-msg__self">Du</span>}
                            {message.authorUsername && <span className="chat-msg__username">@{message.authorUsername}</span>}
                            <time className="chat-msg__time" dateTime={message.createdAt} title={formatDateTime(message.createdAt)}>
                              {formatTime(message.createdAt)}
                            </time>
                            {(canOpenModeration || canDelete) && (
                              <div className="chat-msg__actions">
                                {canOpenModeration && message.userId !== null && (
                                  <button
                                    type="button"
                                    className="icon-btn chat-msg__mod"
                                    onClick={() => openModeration(message.userId)}
                                    title="Mitglied moderieren (Timeout / Bann)"
                                    aria-label="Mitglied moderieren"
                                  >
                                    <Shield size={14} />
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    className="icon-btn icon-btn--danger chat-msg__delete"
                                    onClick={() => setDeleteTarget(message)}
                                    title={deleteTitle}
                                    aria-label="Nachricht löschen"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            )}
                          </header>
                          <div className="chat-msg__bubble">
                            <p className="chat-msg__text">{message.body}</p>
                          </div>
                        </div>
                      </article>
                    </Fragment>
                  )
                })}
              </>
            )}
          </div>

          {unseen > 0 && (
            <button type="button" className="chat-jump" onClick={() => scrollToBottom('smooth')}>
              <ArrowDown size={14} />
              {unseen === 1 ? '1 neue Nachricht' : `${unseen} neue Nachrichten`}
            </button>
          )}
        </div>

        {chatBlocked && (
          <div className={`chat-sanction${meBanned ? ' is-banned' : ' is-timeout'}`} role="status">
            {meBanned ? <ShieldAlert size={17} aria-hidden="true" /> : <Lock size={17} aria-hidden="true" />}
            <div>
              <strong>
                {meBanned
                  ? 'Du bist aus dem Chat gebannt'
                  : `Du bist bis ${formatSanctionTime(meTimeoutUntil!)} stummgeschaltet`}
              </strong>
              <span>
                {meBanned
                  ? `${meState?.banReason ? `Grund: ${meState.banReason} · ` : ''}Nur Administratoren können den Bann aufheben.`
                  : `${meState?.timeoutReason ? `Grund: ${meState.timeoutReason} · ` : ''}Du kannst wieder schreiben, sobald der Timeout endet.`}
              </span>
            </div>
          </div>
        )}

        <footer className="chat-composer">
          <Avatar name={session.user.displayName} src={session.user.avatar} size={36} />
          <div className="chat-composer__field">
            <textarea
              ref={textareaRef}
              className="chat-composer__input"
              rows={1}
              value={draft}
              maxLength={MAX_LENGTH}
              disabled={chatBlocked}
              placeholder={
                meBanned
                  ? 'Du bist aus dem Chat gebannt …'
                  : meTimeoutUntil
                    ? 'Du bist vorübergehend stummgeschaltet …'
                    : 'Schreibe eine Nachricht an die Community …'
              }
              aria-label="Nachricht schreiben"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
            />
          </div>
          <button
            type="button"
            className="btn btn--primary chat-composer__send"
            onClick={() => void sendMessage()}
            disabled={sending || chatBlocked || draft.trim().length === 0}
            title={chatBlocked ? 'Du kannst gerade nicht schreiben' : 'Nachricht senden (Enter)'}
          >
            {sending ? <Spinner size={16} /> : <Send size={16} />}
            <span>Senden</span>
          </button>
        </footer>
        <div className="chat-composer__foot">
          <span>Enter sendet · Umschalt+Enter für eine neue Zeile</span>
          {draft.length >= COUNTER_THRESHOLD && (
            <span className={cn('chat-composer__limit', draft.length >= MAX_LENGTH && 'is-full')}>
              {draft.length} / {MAX_LENGTH}
            </span>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Nachricht löschen?"
        text={deleteTarget ? `Die Nachricht von ${deleteTarget.authorName} wird dauerhaft aus dem Chat entfernt.` : ''}
        confirmLabel="Endgültig löschen"
        tone="danger"
        loading={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
        onConfirm={() => void confirmDelete()}
      />

      {canModerate && (
        <ChatModerationModal
          open={moderationOpen}
          actor={session.user}
          members={moderation?.members ?? []}
          targetUserId={moderationTargetId}
          onSelectTarget={setModerationTargetId}
          onClose={closeModeration}
          onChanged={loadModeration}
        />
      )}
    </div>
  )
}
