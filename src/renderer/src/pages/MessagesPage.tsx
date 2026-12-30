import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowLeft, CircleAlert, Lock, Mail, RefreshCw, Search, Send, X } from 'lucide-react'
import type { DirectConversation, DirectMessage } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage, onEvent } from '@/lib/api'
import { cn, formatRelative, formatTime } from '@/lib/format'
import { Avatar, Badge, EmptyState, Spinner, SpinnerBlock } from '@/components/ui'

const PAGE_SIZE = 50
const MAX_LENGTH = 1000
const STICK_THRESHOLD_PX = 120
const TEXTAREA_MAX_HEIGHT_PX = 148

function sortMessages(messages: DirectMessage[]): DirectMessage[] {
  return [...messages].sort((a, b) => a.id - b.id)
}

function mergeMessages(current: DirectMessage[], incoming: DirectMessage[]): DirectMessage[] {
  const seen = new Set(current.map((message) => message.id))
  return sortMessages([...current, ...incoming.filter((message) => !seen.has(message.id))])
}

export function MessagesPage(): React.JSX.Element {
  const { session, toast, reloadDmUnread } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialPeer = Number(searchParams.get('to') ?? '')
  const [selectedId, setSelectedId] = useState<number | null>(Number.isInteger(initialPeer) && initialPeer > 0 ? initialPeer : null)
  const [search, setSearch] = useState('')
  const [conversations, setConversations] = useState<DirectConversation[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [messages, setMessages] = useState<DirectMessage[]>([])
  const [threadLoading, setThreadLoading] = useState(false)
  const [threadError, setThreadError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [unseen, setUnseen] = useState(0)

  const listRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const stickRef = useRef(true)
  const prependRef = useRef(false)
  const previousHeightRef = useRef<number | null>(null)
  const loadingOlderRef = useRef(false)
  const selectedIdRef = useRef<number | null>(selectedId)
  const currentUserId = session?.user.id ?? null

  useEffect(() => {
    selectedIdRef.current = selectedId
  }, [selectedId])

  // Deep links such as /#/messages?to=5 (e.g. from a push notification) open the conversation.
  useEffect(() => {
    const param = Number(searchParams.get('to') ?? '')
    if (Number.isInteger(param) && param > 0) setSelectedId(param)
  }, [searchParams])

  const loadConversations = useCallback(async (initial = false): Promise<void> => {
    if (initial) setListLoading(true)
    try {
      const next = await api('dm.conversations')
      setConversations(next)
      setListError(null)
    } catch (error) {
      if (initial) setListError(getErrorMessage(error))
    } finally {
      if (initial) setListLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadConversations(true)
  }, [loadConversations])

  const markRead = useCallback(
    async (peerId: number): Promise<void> => {
      try {
        const result = await api('dm.markRead', { peerId })
        if (result.changed > 0) {
          setConversations((previous) => previous.map((entry) => (entry.userId === peerId ? { ...entry, unreadCount: 0 } : entry)))
          await reloadDmUnread()
        }
      } catch {
        // Marking as read is best-effort and never blocks reading the thread.
      }
    },
    [reloadDmUnread]
  )

  const loadThread = useCallback(
    async (peerId: number, initial = true): Promise<void> => {
      if (initial) {
        setThreadLoading(true)
        setThreadError(null)
        setMessages([])
        setHasMore(false)
        setUnseen(0)
      }
      try {
        const page = await api('dm.list', { peerId, limit: PAGE_SIZE })
        stickRef.current = true
        prependRef.current = false
        previousHeightRef.current = null
        setMessages((previous) => (initial ? page.messages : mergeMessages(previous, page.messages)))
        setHasMore(page.hasMore)
        setThreadError(null)
        await markRead(peerId)
      } catch (error) {
        if (initial) setThreadError(getErrorMessage(error))
      } finally {
        if (initial) setThreadLoading(false)
      }
    },
    [markRead]
  )

  useEffect(() => {
    if (selectedId === null) {
      setMessages([])
      setThreadError(null)
      setThreadLoading(false)
      setHasMore(false)
      setUnseen(0)
      return
    }
    void loadThread(selectedId, true)
  }, [selectedId, loadThread])

  // Live updates: new private messages and read receipts for this member.
  useEffect(() => {
    const offMessage = onEvent('dm:message', (message) => {
      const me = currentUserId
      if (me === null) return
      const peerId = message.senderId === me ? message.recipientId : message.senderId
      void loadConversations(false)
      if (peerId === selectedIdRef.current) {
        setMessages((previous) => (previous.some((entry) => entry.id === message.id) ? previous : mergeMessages(previous, [message])))
        if (message.recipientId === me && document.visibilityState === 'visible') {
          if (!stickRef.current) setUnseen((count) => count + 1)
          void markRead(peerId)
        } else {
          void reloadDmUnread()
        }
      } else {
        void reloadDmUnread()
      }
    })
    const offRead = onEvent('dm:read', (read) => {
      void loadConversations(false)
      void reloadDmUnread()
      if (read.readerId === selectedIdRef.current) {
        setMessages((previous) =>
          previous.map((message) =>
            message.senderId === currentUserId && !message.readAt ? { ...message, readAt: read.readAt } : message
          )
        )
      }
    })
    return () => {
      offMessage()
      offRead()
    }
  }, [currentUserId, loadConversations, markRead, reloadDmUnread])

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
  }, [messages, threadLoading])

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT_PX)}px`
    el.style.overflowY = el.scrollHeight > TEXTAREA_MAX_HEIGHT_PX ? 'auto' : 'hidden'
  }, [draft])

  const handleScroll = (): void => {
    const el = listRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX
    stickRef.current = nearBottom
    if (nearBottom) setUnseen(0)
  }

  const scrollToBottom = (): void => {
    const el = listRef.current
    if (!el) return
    stickRef.current = true
    setUnseen(0)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  const loadOlder = useCallback(async (): Promise<void> => {
    if (loadingOlderRef.current || !hasMore || messages.length === 0 || selectedId === null) return
    loadingOlderRef.current = true
    setLoadingOlder(true)
    const el = listRef.current
    previousHeightRef.current = el ? el.scrollHeight : null
    try {
      const page = await api('dm.list', { peerId: selectedId, beforeId: messages[0].id, limit: PAGE_SIZE })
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
  }, [hasMore, messages, selectedId, toast])

  const sendMessage = useCallback(async (): Promise<void> => {
    const body = draft.trim()
    if (!selectedId || !body || sending) return
    if (body.length > MAX_LENGTH) {
      toast.error('Nachricht zu lang', `Eine Nachricht darf höchstens ${MAX_LENGTH} Zeichen lang sein.`)
      return
    }
    setSending(true)
    try {
      const message = await api('dm.send', { recipientId: selectedId, body })
      stickRef.current = true
      setMessages((previous) => (previous.some((entry) => entry.id === message.id) ? previous : mergeMessages(previous, [message])))
      setDraft('')
      setUnseen(0)
      void loadConversations(false)
      requestAnimationFrame(() => {
        const el = listRef.current
        if (el) el.scrollTop = el.scrollHeight
        textareaRef.current?.focus()
      })
    } catch (error) {
      toast.error('Nachricht nicht gesendet', getErrorMessage(error))
    } finally {
      setSending(false)
    }
  }, [draft, loadConversations, selectedId, sending, toast])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void sendMessage()
    }
  }

  const selectPeer = (userId: number | null): void => {
    setSelectedId(userId)
    setDraft('')
    const next = new URLSearchParams(searchParams)
    if (userId === null) next.delete('to')
    else next.set('to', String(userId))
    setSearchParams(next, { replace: true })
  }

  const filteredConversations = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return conversations
    return conversations.filter((entry) =>
      [entry.displayName, entry.username, entry.lastMessage ?? ''].join(' ').toLowerCase().includes(query)
    )
  }, [conversations, search])

  const selectedPeer = selectedId !== null ? conversations.find((entry) => entry.userId === selectedId) ?? null : null

  if (!session) return <></>

  return (
    <div className="messages-page">
      <div className={cn('dm-layout', selectedId !== null && 'has-thread')}>
        <aside className="dm-sidebar panel" aria-label="Mitglieder">
          <header className="dm-sidebar__head">
            <h2>Private Nachrichten</h2>
            <p>Wähle ein Mitglied und schreibe privat. Nur du und das Mitglied können mitlesen.</p>
          </header>
          <label className="search-field dm-search">
            <Search size={16} />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Mitglied suchen …"
              aria-label="Mitglied suchen"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="Suche löschen">
                <X size={15} />
              </button>
            )}
          </label>
          <div className="dm-list" role="list">
            {listLoading && conversations.length === 0 ? (
              <SpinnerBlock label="Mitglieder werden geladen …" />
            ) : listError && conversations.length === 0 ? (
              <EmptyState
                compact
                icon={CircleAlert}
                title="Mitglieder konnten nicht geladen werden"
                text={listError}
                action={
                  <button type="button" className="btn btn--ghost btn--small" onClick={() => void loadConversations(true)}>
                    <RefreshCw size={14} /> Erneut versuchen
                  </button>
                }
              />
            ) : filteredConversations.length === 0 ? (
              <EmptyState
                compact
                icon={Search}
                title={search ? 'Keine Mitglieder gefunden' : 'Noch keine anderen Mitglieder'}
                text={search ? 'Versuche einen anderen Namen oder Benutzernamen.' : 'Sobald sich weitere Mitglieder registrieren, kannst du ihnen hier privat schreiben.'}
              />
            ) : (
              filteredConversations.map((entry) => (
                <button
                  key={entry.userId}
                  type="button"
                  role="listitem"
                  className={cn('dm-contact', entry.userId === selectedId && 'is-active')}
                  onClick={() => selectPeer(entry.userId)}
                >
                  <Avatar name={entry.displayName} src={entry.avatar} size={38} />
                  <span className="dm-contact__body">
                    <span className="dm-contact__top">
                      <span className="dm-contact__name">
                        <strong>{entry.displayName}</strong>
                        {entry.isOwner ? (
                          <Badge tone="violet">Inhaber</Badge>
                        ) : entry.role === 'admin' ? (
                          <Badge tone="violet">Admin</Badge>
                        ) : entry.role === 'moderator' ? (
                          <Badge tone="info">Moderator</Badge>
                        ) : null}
                      </span>
                      {entry.unreadCount > 0 && <span className="dm-contact__unread">{entry.unreadCount}</span>}
                    </span>
                    <span className="dm-contact__preview">
                      {entry.lastMessage ? `${entry.lastMessageFromMe ? 'Du: ' : ''}${entry.lastMessage}` : `@${entry.username}`}
                    </span>
                  </span>
                  {entry.lastMessageAt && (
                    <time className="dm-contact__time" dateTime={entry.lastMessageAt}>
                      {formatRelative(entry.lastMessageAt)}
                    </time>
                  )}
                </button>
              ))
            )}
          </div>
        </aside>

        <section className="dm-thread panel" aria-label="Unterhaltung">
          {selectedId === null ? (
            <div className="dm-empty">
              <EmptyState
                icon={Mail}
                title="Wähle ein Mitglied"
                text="Private Nachrichten sind nur für dich und das Mitglied sichtbar, mit dem du schreibst. Wähle links eine Person aus."
              />
            </div>
          ) : (
            <>
              <header className="chat-head dm-thread__head">
                <div className="chat-head__title">
                  <button type="button" className="dm-back" onClick={() => selectPeer(null)} aria-label="Zurück zur Übersicht">
                    <ArrowLeft size={18} />
                  </button>
                  {selectedPeer ? (
                    <Avatar name={selectedPeer.displayName} src={selectedPeer.avatar} size={40} />
                  ) : (
                    <span className="chat-head__icon">
                      <Mail size={20} />
                    </span>
                  )}
                  <div>
                    <h2>{selectedPeer?.displayName ?? 'Mitglied'}</h2>
                    <p>{selectedPeer ? `@${selectedPeer.username} · Private Nachricht` : 'Private Nachricht'}</p>
                  </div>
                </div>
                <div className="chat-head__meta">
                  {selectedPeer?.isOwner ? (
                    <Badge tone="violet">Inhaber</Badge>
                  ) : selectedPeer?.role === 'admin' ? (
                    <Badge tone="violet">Admin</Badge>
                  ) : selectedPeer?.role === 'moderator' ? (
                    <Badge tone="info">Moderator</Badge>
                  ) : null}
                  <span className="chat-head__note">
                    <Lock size={13} /> Nur ihr beide seht das
                  </span>
                </div>
              </header>

              <div className="chat-stream">
                <div className="chat-body dm-body" ref={listRef} onScroll={handleScroll} role="log" aria-label="Nachrichtenverlauf">
                  {threadLoading ? (
                    <SpinnerBlock label="Nachrichten werden geladen …" />
                  ) : threadError && messages.length === 0 ? (
                    <EmptyState
                      icon={CircleAlert}
                      title="Unterhaltung konnte nicht geladen werden"
                      text={threadError}
                      action={
                        <button type="button" className="btn btn--ghost" onClick={() => selectedId !== null && void loadThread(selectedId, true)}>
                          <RefreshCw size={15} /> Erneut versuchen
                        </button>
                      }
                    />
                  ) : messages.length === 0 ? (
                    <EmptyState
                      icon={Mail}
                      title="Noch keine Nachrichten"
                      text={
                        selectedPeer
                          ? `Schreib ${selectedPeer.displayName} die erste private Nachricht.`
                          : 'Schreib die erste private Nachricht.'
                      }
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
                      {messages.map((message) => {
                        const own = message.senderId === session.user.id
                        return (
                          <article key={message.id} className={cn('dm-msg', own && 'is-own')}>
                            {!own && <Avatar name={message.authorName} src={message.authorAvatar} size={30} />}
                            <div className="dm-msg__content">
                              <div className="dm-msg__bubble">
                                <p className="chat-msg__text">{message.body}</p>
                              </div>
                              <div className="dm-msg__meta">
                                <time dateTime={message.createdAt} title={message.createdAt}>
                                  {formatTime(message.createdAt)}
                                </time>
                                {own && message.readAt && <span className="dm-msg__read">Gelesen</span>}
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </>
                  )}
                </div>

                {unseen > 0 && (
                  <button type="button" className="chat-jump" onClick={scrollToBottom}>
                    <ArrowDown size={14} />
                    {unseen === 1 ? '1 neue Nachricht' : `${unseen} neue Nachrichten`}
                  </button>
                )}
              </div>

              <footer className="chat-composer">
                <Avatar name={session.user.displayName} src={session.user.avatar} size={36} />
                <div className="chat-composer__field">
                  <textarea
                    ref={textareaRef}
                    className="chat-composer__input"
                    rows={1}
                    value={draft}
                    maxLength={MAX_LENGTH}
                    placeholder={`Nachricht an ${selectedPeer?.displayName ?? 'Mitglied'} …`}
                    aria-label="Private Nachricht schreiben"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={handleKeyDown}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn--primary chat-composer__send"
                  onClick={() => void sendMessage()}
                  disabled={sending || draft.trim().length === 0}
                  title="Nachricht senden (Enter)"
                >
                  {sending ? <Spinner size={16} /> : <Send size={16} />}
                  <span>Senden</span>
                </button>
              </footer>
              <div className="chat-composer__foot">
                <span>Enter sendet · Umschalt+Enter für eine neue Zeile · Privat zwischen euch beiden</span>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
