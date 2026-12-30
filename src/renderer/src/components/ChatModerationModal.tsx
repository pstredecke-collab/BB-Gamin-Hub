import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Ban,
  ChevronRight,
  Clock,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react'
import type { ChatSanctionState, UserPublic } from '@shared/types'
import {
  CHAT_SANCTION_REASON_MAX,
  CHAT_TIMEOUT_OPTIONS,
  canBanChatUser,
  canTimeoutChatUser,
  chatTimeoutLabel,
  formatSanctionTime,
  isChatModerator,
  isChatTimeoutActive
} from '@shared/chatModeration'
import { api, getErrorMessage } from '@/lib/api'
import { roleLabel } from '@/lib/format'
import { useApp } from '@/context/AppContext'
import { Avatar, Badge, EmptyState, Spinner } from './ui'
import { Modal } from './Modal'

type ModerationAction = 'timeout' | 'clear' | 'ban' | 'unban'

function RoleBadge({ role, isOwner }: { role: ChatSanctionState['role']; isOwner: boolean }): React.JSX.Element | null {
  if (isOwner) return <Badge tone="violet">Inhaber</Badge>
  if (role === 'admin') return <Badge tone="violet">Admin</Badge>
  if (role === 'moderator') return <Badge tone="info">Moderator</Badge>
  return null
}

/**
 * Chat moderation for moderators and admins: pick a member, apply a timeout
 * (moderators: members only) or — for admins — ban/unban from the chat.
 */
export function ChatModerationModal({
  open,
  actor,
  members,
  targetUserId,
  onSelectTarget,
  onClose,
  onChanged
}: {
  open: boolean
  actor: UserPublic
  members: ChatSanctionState[]
  targetUserId: number | null
  onSelectTarget: (userId: number | null) => void
  onClose: () => void
  onChanged: () => Promise<void> | void
}): React.JSX.Element | null {
  const { toast } = useApp()
  const [search, setSearch] = useState('')
  const [reason, setReason] = useState('')
  const [durationMinutes, setDurationMinutes] = useState<number>(CHAT_TIMEOUT_OPTIONS[1]?.minutes ?? 15)
  const [busyAction, setBusyAction] = useState<ModerationAction | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSearch('')
    setReason('')
    setDurationMinutes(CHAT_TIMEOUT_OPTIONS[1]?.minutes ?? 15)
    setBusyAction(null)
    setError(null)
  }, [open, targetUserId])

  if (!open) return null

  const busy = busyAction !== null
  const target = targetUserId !== null ? members.find((entry) => entry.userId === targetUserId) ?? null : null
  const timeoutActive = target ? isChatTimeoutActive(target.timeoutUntil) : false
  const canManage = target ? target.userId !== actor.id && canTimeoutChatUser(actor, target) : false
  const canBan = target ? target.userId !== actor.id && canBanChatUser(actor, target) : false
  const showBanSection = canManage && canBan && actor.role === 'admin'

  const manageable = members
    .filter((entry) => entry.userId !== actor.id && canTimeoutChatUser(actor, entry))
    .filter((entry) => {
      const query = search.trim().toLowerCase()
      if (!query) return true
      return entry.displayName.toLowerCase().includes(query) || entry.username.toLowerCase().includes(query)
    })
    .sort((a, b) => {
      const aActive = a.banned || isChatTimeoutActive(a.timeoutUntil) ? 0 : 1
      const bActive = b.banned || isChatTimeoutActive(b.timeoutUntil) ? 0 : 1
      if (aActive !== bActive) return aActive - bActive
      return a.displayName.localeCompare(b.displayName, 'de') || a.userId - b.userId
    })

  const runAction = async (
    kind: ModerationAction,
    action: () => Promise<ChatSanctionState>,
    successTitle: string,
    successText: (updated: ChatSanctionState) => string
  ): Promise<void> => {
    if (!target || busy) return
    setBusyAction(kind)
    setError(null)
    try {
      const updated = await action()
      await onChanged()
      setReason('')
      toast.success(successTitle, successText(updated))
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setBusyAction(null)
    }
  }

  const applyTimeout = (): void => {
    if (!target) return
    const minutes = durationMinutes
    void runAction(
      'timeout',
      () => api('chat.timeout', { userId: target.userId, durationMinutes: minutes, reason: reason.trim() }),
      'Timeout gesetzt',
      (updated) => `${updated.displayName} ist für ${chatTimeoutLabel(minutes)} stummgeschaltet.`
    )
  }

  const clearTimeout = (): void => {
    if (!target) return
    void runAction(
      'clear',
      () => api('chat.clearTimeout', { userId: target.userId }),
      'Timeout aufgehoben',
      (updated) => `${updated.displayName} kann wieder im Chat schreiben.`
    )
  }

  const banMember = (): void => {
    if (!target) return
    void runAction(
      'ban',
      () => api('chat.ban', { userId: target.userId, reason: reason.trim() }),
      'Chat-Bann verhängt',
      (updated) => `${updated.displayName} ist jetzt dauerhaft aus dem Chat gebannt.`
    )
  }

  const unbanMember = (): void => {
    if (!target) return
    void runAction(
      'unban',
      () => api('chat.unban', { userId: target.userId }),
      'Chat-Bann aufgehoben',
      (updated) => `${updated.displayName} kann wieder im Chat schreiben.`
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={busy}
      size="md"
      eyebrow="Chat-Moderation"
      title={targetUserId === null ? 'Chat moderieren' : (target?.displayName ?? 'Mitglied')}
      subtitle={
        targetUserId === null
          ? 'Wähle ein Mitglied aus, um einen Timeout oder Chat-Bann zu verwalten.'
          : target
            ? `@${target.username} · ${roleLabel(target.role, target.isOwner)}`
            : undefined
      }
      footer={
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
          Schließen
        </button>
      }
    >
      {targetUserId === null ? (
        <div className="chat-mod-overview">
          <label className="chat-mod-search">
            <Search size={15} aria-hidden="true" />
            <input
              className="input"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Mitglied suchen …"
              aria-label="Mitglied suchen"
            />
          </label>
          <p className="chat-mod-hint">
            {actor.role === 'admin'
              ? 'Moderatoren und Mitglieder können stummgeschaltet, Mitglieder und Moderatoren aus dem Chat gebannt werden. Der Inhaber ist geschützt.'
              : 'Als Moderator kannst du Mitglieder stummschalten. Chat-Banns sind Administratoren vorbehalten.'}
          </p>
          {manageable.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title={search.trim() ? 'Kein Mitglied gefunden' : 'Keine moderierbaren Mitglieder'}
              text={search.trim() ? 'Versuche einen anderen Namen oder Benutzernamen.' : 'Es gibt derzeit keine Mitglieder, die du moderieren kannst.'}
            />
          ) : (
            <div className="chat-mod-list" role="list">
              {manageable.map((member) => {
                const timeout = isChatTimeoutActive(member.timeoutUntil)
                return (
                  <button
                    key={member.userId}
                    type="button"
                    role="listitem"
                    className="chat-mod-row"
                    onClick={() => onSelectTarget(member.userId)}
                  >
                    <Avatar name={member.displayName} src={member.avatar} size={34} />
                    <span className="chat-mod-row__body">
                      <span className="chat-mod-row__name">
                        <strong>{member.displayName}</strong>
                        <RoleBadge role={member.role} isOwner={member.isOwner} />
                      </span>
                      <span className="chat-mod-row__sub">
                        @{member.username}
                        {member.banned
                          ? ' · Dauerhaft aus dem Chat gebannt'
                          : timeout
                            ? ` · Stumm bis ${formatSanctionTime(member.timeoutUntil!)}`
                            : ' · Keine aktive Sperre'}
                      </span>
                    </span>
                    {member.banned ? (
                      <Badge tone="danger" dot>
                        Gebannt
                      </Badge>
                    ) : timeout ? (
                      <Badge tone="warning" dot>
                        Stumm
                      </Badge>
                    ) : (
                      <ChevronRight size={15} className="chat-mod-row__arrow" aria-hidden="true" />
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="chat-mod-detail">
          <button type="button" className="chat-mod-back" onClick={() => onSelectTarget(null)} disabled={busy}>
            <ArrowLeft size={15} aria-hidden="true" /> Zurück zur Übersicht
          </button>
          {!target ? (
            <EmptyState icon={ShieldAlert} title="Mitglied nicht gefunden" text="Das Mitglied ist nicht mehr verfügbar." />
          ) : (
            <>
              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}
              <div className="chat-mod-target">
                <Avatar name={target.displayName} src={target.avatar} size={44} />
                <div>
                  <strong>{target.displayName}</strong>
                  <span>
                    @{target.username} · {roleLabel(target.role, target.isOwner)}
                  </span>
                </div>
                <div className="chat-mod-target__badges">
                  {target.banned ? (
                    <Badge tone="danger" dot>
                      Gebannt
                    </Badge>
                  ) : timeoutActive ? (
                    <Badge tone="warning" dot>
                      Stumm
                    </Badge>
                  ) : (
                    <Badge tone="success" dot>
                      Frei
                    </Badge>
                  )}
                </div>
              </div>

              <div className={`chat-mod-state ${target.banned ? 'is-banned' : timeoutActive ? 'is-timeout' : 'is-clear'}`}>
                {target.banned ? (
                  <Ban size={17} aria-hidden="true" />
                ) : timeoutActive ? (
                  <Clock size={17} aria-hidden="true" />
                ) : (
                  <ShieldCheck size={17} aria-hidden="true" />
                )}
                <div>
                  {target.banned ? (
                    <>
                      <strong>Dauerhaft aus dem Chat gebannt</strong>
                      <span>
                        {target.banReason ? `Grund: ${target.banReason}` : 'Kein Grund angegeben.'}
                        {target.bannedByName ? ` · von ${target.bannedByName}` : ''}
                      </span>
                    </>
                  ) : timeoutActive ? (
                    <>
                      <strong>Stummgeschaltet bis {formatSanctionTime(target.timeoutUntil!)}</strong>
                      <span>
                        {target.timeoutReason ? `Grund: ${target.timeoutReason}` : 'Kein Grund angegeben.'}
                        {target.timeoutByName ? ` · von ${target.timeoutByName}` : ''}
                      </span>
                    </>
                  ) : (
                    <>
                      <strong>Keine aktive Sperre</strong>
                      <span>Das Mitglied kann im Chat schreiben.</span>
                    </>
                  )}
                </div>
              </div>

              {!canManage ? (
                <div className="chat-mod-note">
                  Du kannst dieses Mitglied nicht moderieren. Administratoren können Mitglieder und Moderatoren moderieren, Moderatoren nur Mitglieder;
                  der Inhaber-Account ist geschützt.
                </div>
              ) : (
                <>
                  <label className="field">
                    <span className="field__label">Grund (optional)</span>
                    <input
                      className="input"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="z. B. Beleidigung im Chat"
                      maxLength={CHAT_SANCTION_REASON_MAX}
                      disabled={busy}
                    />
                    <span className="field__hint">Wird dem Mitglied bei einer Sperre angezeigt.</span>
                  </label>

                  <section className="chat-mod-section">
                    <h3>
                      <Clock size={16} aria-hidden="true" /> Timeout
                    </h3>
                    <p>
                      Das Mitglied kann für die gewählte Zeit keine Nachrichten im Community-Chat schreiben. Lesen bleibt möglich, der Timeout endet
                      automatisch.
                    </p>
                    <div className="timeout-options" role="group" aria-label="Timeout-Dauer">
                      {CHAT_TIMEOUT_OPTIONS.map((option) => (
                        <button
                          key={option.minutes}
                          type="button"
                          className={`timeout-pill${durationMinutes === option.minutes ? ' is-active' : ''}`}
                          aria-pressed={durationMinutes === option.minutes}
                          onClick={() => setDurationMinutes(option.minutes)}
                          disabled={busy || target.banned}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <div className="chat-mod-actions">
                      <button
                        type="button"
                        className="btn btn--primary btn--small"
                        onClick={applyTimeout}
                        disabled={busy || target.banned}
                        title={target.banned ? 'Hebe zuerst den Chat-Bann auf.' : undefined}
                      >
                        {busyAction === 'timeout' ? <Spinner size={14} /> : <Clock size={14} aria-hidden="true" />}
                        {timeoutActive ? 'Timeout ändern' : 'Timeout setzen'}
                      </button>
                      {timeoutActive && (
                        <button type="button" className="btn btn--ghost btn--small" onClick={clearTimeout} disabled={busy}>
                          {busyAction === 'clear' ? <Spinner size={14} /> : <RotateCcw size={14} aria-hidden="true" />}
                          Timeout aufheben
                        </button>
                      )}
                    </div>
                  </section>

                  {showBanSection && (
                    <section className="chat-mod-section chat-mod-section--ban">
                      <h3>
                        <Ban size={17} aria-hidden="true" /> Chat-Bann
                      </h3>
                      <p>
                        Dauerhaft aus dem Community-Chat ausschließen. Der Account bleibt sonst nutzbar; nur Administratoren können den Bann aufheben.
                      </p>
                      <div className="chat-mod-actions">
                        {target.banned ? (
                          <button type="button" className="btn btn--ghost btn--small" onClick={unbanMember} disabled={busy}>
                            {busyAction === 'unban' ? <Spinner size={14} /> : <RotateCcw size={14} aria-hidden="true" />}
                            Bann aufheben
                          </button>
                        ) : (
                          <button type="button" className="btn btn--danger btn--small" onClick={banMember} disabled={busy}>
                            {busyAction === 'ban' ? <Spinner size={14} /> : <Ban size={14} aria-hidden="true" />}
                            Aus dem Chat bannen
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                  {!showBanSection && isChatModerator(actor.role) && actor.role !== 'admin' && (
                    <div className="chat-mod-note">Chat-Banns sind Administratoren vorbehalten.</div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
