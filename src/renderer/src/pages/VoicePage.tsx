import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Eye,
  EyeOff,
  Globe,
  Info,
  Lock,
  Mic,
  MicOff,
  Pencil,
  PhoneOff,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  Volume2,
  X
} from 'lucide-react'
import { VOICE_ROOM_PASSWORD_MAX } from '@shared/voice'
import type { VoiceRoom, VoiceSignalData } from '@shared/types'
import { api, getErrorMessage, onEvent } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import { cn } from '@/lib/format'
import { VoicePeerManager } from '@/lib/voicePeers'
import { Badge, Avatar, EmptyState, Spinner } from '@/components/ui'
import { Modal } from '@/components/Modal'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { VoiceRoomModal } from '@/components/VoiceRoomModal'

function describeMicrophoneError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Mikrofon-Zugriff wurde abgelehnt. Du bist im Raum und kannst nur zuhören. Erlaube das Mikrofon in den Browsereinstellungen und tritt neu bei, um zu sprechen.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Kein Mikrofon gefunden. Du bist im Raum und kannst nur zuhören. Schließe ein Mikrofon an und tritt neu bei, um zu sprechen.'
  }
  if (name === 'NotReadableError') {
    return 'Das Mikrofon wird gerade von einem anderen Programm verwendet. Du bist im Raum und kannst nur zuhören. Beende das andere Programm und tritt neu bei.'
  }
  return 'Mikrofon nicht verfügbar. Du bist im Raum und kannst nur zuhören. Prüfe die Mikrofonfreigabe und tritt neu bei, um zu sprechen.'
}

/**
 * Voice chat tab ("Sprachchat"): public or password-protected voice rooms without text
 * channels. Every member can create rooms, join with password if needed and talk via
 * WebRTC mesh. When no microphone is available, members can still join to listen.
 */
export function VoicePage(): React.JSX.Element {
  const { session, isAdmin, toast } = useApp()
  const currentUserId = session?.user.id ?? null

  const [rooms, setRooms] = useState<VoiceRoom[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const [joinedRoomId, setJoinedRoomId] = useState<number | null>(null)
  const [joiningId, setJoiningId] = useState<number | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [muted, setMuted] = useState(false)
  const [hasMic, setHasMic] = useState(false)
  const [micWarning, setMicWarning] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [editingRoom, setEditingRoom] = useState<VoiceRoom | null>(null)
  const [pendingDelete, setPendingDelete] = useState<VoiceRoom | null>(null)
  const [deleting, setDeleting] = useState(false)

  const [joinTarget, setJoinTarget] = useState<VoiceRoom | null>(null)
  const [joinPassword, setJoinPassword] = useState('')
  const [showJoinPassword, setShowJoinPassword] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)

  const joinedRoomIdRef = useRef<number | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const joiningRef = useRef(false)
  const audioHostRef = useRef<HTMLDivElement | null>(null)

  const sendSignal = useCallback((toUserId: number, data: VoiceSignalData): void => {
    void api('voice.signal', { toUserId, data }).catch((error) => {
      const code = (error as { code?: string } | null)?.code
      if (code === 'CONFLICT' || code === 'NOT_FOUND') peerManagerRef.current?.removePeer(toUserId)
    })
  }, [])

  const peerManager = useMemo(() => new VoicePeerManager(sendSignal), [sendSignal])
  const peerManagerRef = useRef(peerManager)
  peerManagerRef.current = peerManager

  const cleanupCall = useCallback((): void => {
    peerManager.dispose()
    const stream = localStreamRef.current
    localStreamRef.current = null
    stream?.getTracks().forEach((track) => track.stop())
    setHasMic(false)
    setMuted(false)
    setMicWarning(null)
  }, [peerManager])

  const reloadRooms = useCallback(async (): Promise<void> => {
    try {
      const list = await api('voice.list')
      setRooms(list)
      setLoadError(null)
      const currentId = joinedRoomIdRef.current
      if (currentId !== null) {
        const current = list.find((entry) => entry.id === currentId)
        const selfInside = current?.participants.some((participant) => participant.userId === currentUserId) ?? false
        if (!current || !selfInside) {
          joinedRoomIdRef.current = null
          setJoinedRoomId(null)
          cleanupCall()
          setNotice('Der Sprachchat wurde geschlossen oder du wurdest aus dem Raum entfernt.')
        } else {
          peerManager.syncPeers(
            current.participants.filter((participant) => participant.userId !== currentUserId).map((participant) => participant.userId)
          )
        }
      }
    } catch (error) {
      setLoadError(getErrorMessage(error))
    }
  }, [cleanupCall, currentUserId, peerManager])

  const refresh = useCallback(async (): Promise<void> => {
    setRefreshing(true)
    await reloadRooms()
    setRefreshing(false)
  }, [reloadRooms])

  // Attach the hidden audio host for remote streams.
  useEffect(() => {
    peerManager.setAudioHost(audioHostRef.current)
    return () => peerManager.setAudioHost(null)
  }, [peerManager])

  // Load rooms on mount and when the signed-in member changes.
  useEffect(() => {
    void reloadRooms()
  }, [reloadRooms])

  // Poll the room list while the tab is open: keeps membership fresh and prunes stale clients.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reloadRooms()
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [reloadRooms])

  // Live room updates and WebRTC signaling.
  useEffect(() => {
    const offRooms = onEvent('voice:rooms', () => {
      void reloadRooms()
    })
    const offSignal = onEvent('voice:signal', (signal) => {
      const currentId = joinedRoomIdRef.current
      if (currentId === null || signal.roomId !== currentId) return
      if (signal.fromUserId === currentUserId) return
      void peerManager.handleSignal(signal)
    })
    return () => {
      offRooms()
      offSignal()
    }
  }, [currentUserId, peerManager, reloadRooms])

  // Leave the room when the page unmounts (navigation, logout, window close).
  useEffect(() => {
    return () => {
      if (joinedRoomIdRef.current !== null) {
        joinedRoomIdRef.current = null
        void api('voice.leave').catch(() => undefined)
      }
      peerManager.dispose()
      localStreamRef.current?.getTracks().forEach((track) => track.stop())
      localStreamRef.current = null
    }
  }, [peerManager])

  const joinedRoom = joinedRoomId !== null && rooms ? rooms.find((entry) => entry.id === joinedRoomId) ?? null : null

  const joinRoom = useCallback(
    async (room: VoiceRoom, password?: string, fromModal = false): Promise<boolean> => {
      if (joiningRef.current) return false
      if (joinedRoomIdRef.current !== null) {
        toast.warning('Schon in einem Sprachchat', 'Verlasse zuerst deinen aktuellen Sprachchat.')
        return false
      }
      joiningRef.current = true
      setJoiningId(room.id)
      setJoinError(null)
      setNotice(null)
      try {
        const joined = await api('voice.join', { id: room.id, password })
        joinedRoomIdRef.current = joined.id
        setJoinedRoomId(joined.id)
        setJoinError(null)
        setRooms((previous) => {
          const list = previous ?? []
          return list.some((entry) => entry.id === joined.id)
            ? list.map((entry) => (entry.id === joined.id ? joined : entry))
            : [...list, joined]
        })

        let stream: MediaStream | null = null
        let warning: string | null = null
        if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            })
          } catch (error) {
            warning = describeMicrophoneError(error)
          }
        } else {
          warning = 'Dieses Gerät stellt kein Mikrofon bereit. Du bist im Raum und kannst nur zuhören.'
        }

        if (joinedRoomIdRef.current !== joined.id) {
          stream?.getTracks().forEach((track) => track.stop())
          return false
        }

        localStreamRef.current = stream
        peerManager.setLocalStream(stream)
        setHasMic(Boolean(stream))
        setMicWarning(warning)
        setMuted(false)

        for (const participant of joined.participants) {
          if (participant.userId === currentUserId) continue
          void peerManager.makeOffer(participant.userId)
        }
        void reloadRooms()
        return true
      } catch (error) {
        const message = getErrorMessage(error)
        setJoinError(message)
        if (!fromModal) toast.error('Beitritt fehlgeschlagen', message)
        return false
      } finally {
        joiningRef.current = false
        setJoiningId(null)
      }
    },
    [currentUserId, peerManager, reloadRooms, toast]
  )

  const leaveRoom = useCallback(async (): Promise<void> => {
    if (joinedRoomIdRef.current === null) return
    setLeaving(true)
    joinedRoomIdRef.current = null
    setJoinedRoomId(null)
    cleanupCall()
    try {
      await api('voice.leave')
    } catch {
      // Leaving locally always succeeds; the server prunes stale clients via heartbeat.
    }
    setLeaving(false)
    void reloadRooms()
  }, [cleanupCall, reloadRooms])

  const toggleMute = useCallback(async (): Promise<void> => {
    const stream = localStreamRef.current
    if (!stream || joinedRoomIdRef.current === null) return
    const next = !muted
    setMuted(next)
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !next
    })
    try {
      await api('voice.setMuted', { muted: next })
    } catch {
      // The next room list refresh corrects the shown state if needed.
    }
  }, [muted])

  const handleJoinClick = (room: VoiceRoom): void => {
    if (!room.isPublic) {
      setJoinTarget(room)
      setJoinPassword('')
      setShowJoinPassword(false)
      setJoinError(null)
      return
    }
    void joinRoom(room)
  }

  const submitJoinPassword = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!joinTarget || joiningId !== null) return
    if (!joinPassword) {
      setJoinError('Bitte gib das Passwort für diesen Sprachchat ein.')
      return
    }
    const ok = await joinRoom(joinTarget, joinPassword, true)
    if (ok) {
      setJoinTarget(null)
      setJoinPassword('')
    }
  }

  const handleCreated = (room: VoiceRoom, password?: string): void => {
    if (room.id === joinedRoomIdRef.current) return
    void joinRoom(room, password)
  }

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      const target = pendingDelete
      await api('voice.delete', { id: target.id })
      if (joinedRoomIdRef.current === target.id) {
        joinedRoomIdRef.current = null
        setJoinedRoomId(null)
        cleanupCall()
      }
      if (editingRoom?.id === target.id) setEditingRoom(null)
      setPendingDelete(null)
      toast.success('Sprachchat gelöscht', `„${target.name}“ wurde entfernt.`)
      await reloadRooms()
    } catch (error) {
      toast.error('Löschen fehlgeschlagen', getErrorMessage(error))
    } finally {
      setDeleting(false)
    }
  }

  const totalParticipants = rooms?.reduce((sum, room) => sum + room.participants.length, 0) ?? 0

  return (
    <div className="voice-page">
      <div className="page-banner page-banner--voice">
        <div className="page-banner__icon">
          <Mic size={20} />
        </div>
        <div>
          <strong>Sprachchat – nur Sprache, kein Textkanal</strong>
          <span>
            Wie Discord, nur für Sprache: Jeder kann einen eigenen Sprachchat erstellen und ihn öffentlich machen oder mit einem Passwort schützen.
            Öffentliche Räume kann jedes Mitglied direkt betreten, passwortgeschützte nur mit dem richtigen Passwort. Drinnen kannst du dein Mikrofon
            stummschalten und siehst, wer gerade da ist.
          </span>
        </div>
      </div>

      {notice && (
        <div className="voice-notice" role="status">
          <Info size={15} />
          <span>{notice}</span>
          <button type="button" className="voice-notice__close" onClick={() => setNotice(null)} aria-label="Hinweis schließen">
            <X size={15} />
          </button>
        </div>
      )}

      {joinedRoomId !== null && (
        <section className="voice-session panel" aria-label="Aktiver Sprachchat">
          <div className="voice-session__info">
            <span className="voice-session__live">
              <Volume2 size={19} />
            </span>
            <div>
              <strong>{joinedRoom?.name ?? 'Sprachchat'}</strong>
              <span>
                Verbunden · {joinedRoom ? `${joinedRoom.participants.length} ${joinedRoom.participants.length === 1 ? 'Teilnehmer' : 'Teilnehmer'}` : 'wird geladen …'}
              </span>
            </div>
          </div>
          {micWarning && (
            <div className="voice-session__warning" role="status">
              <MicOff size={15} />
              <span>{micWarning}</span>
            </div>
          )}
          <div className="voice-session__actions">
            <button
              type="button"
              className={cn('btn btn--small', muted || !hasMic ? 'btn--danger' : 'btn--ghost')}
              onClick={() => void toggleMute()}
              disabled={!hasMic}
              title={!hasMic ? 'Kein Mikrofon verfügbar – du kannst nur zuhören.' : muted ? 'Mikrofon einschalten' : 'Mikrofon stummschalten'}
            >
              {muted || !hasMic ? <MicOff size={15} /> : <Mic size={15} />}
              {!hasMic ? 'Nur Zuhören' : muted ? 'Stummgeschaltet' : 'Mikrofon an'}
            </button>
            <button type="button" className="btn btn--danger btn--small" onClick={() => void leaveRoom()} disabled={leaving}>
              {leaving ? <Spinner size={14} /> : <PhoneOff size={15} />} Verlassen
            </button>
          </div>
        </section>
      )}

      <section className="voice-toolbar panel">
        <div className="voice-toolbar__info">
          <span className="voice-toolbar__icon">
            <Users size={19} />
          </span>
          <div>
            <strong>
              {rooms === null
                ? 'Sprachchats werden geladen …'
                : `${rooms.length} ${rooms.length === 1 ? 'Sprachchat' : 'Sprachchats'}`}
              {rooms !== null && totalParticipants > 0 ? ` · ${totalParticipants} ${totalParticipants === 1 ? 'Teilnehmer' : 'Teilnehmer'} gerade drin` : ''}
            </strong>
            <span>Räume werden für alle Mitglieder angezeigt. Passwörter werden verschlüsselt gespeichert und nie angezeigt.</span>
          </div>
        </div>
        <div className="voice-toolbar__actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void refresh()}
            disabled={refreshing}
            title="Sprachchats aktualisieren"
            aria-label="Sprachchats aktualisieren"
          >
            <RefreshCw size={17} className={refreshing ? 'spin' : undefined} />
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setCreateOpen(true)}
            disabled={joinedRoomId !== null}
            title={joinedRoomId !== null ? 'Verlasse zuerst deinen aktuellen Sprachchat, um einen neuen zu erstellen.' : 'Eigenen Sprachchat erstellen'}
          >
            <Plus size={17} /> Neuer Sprachchat
          </button>
        </div>
      </section>

      {rooms === null && loadError ? (
        <div className="panel panel--empty server-empty">
          <EmptyState
            icon={MicOff}
            title="Sprachchats konnten nicht geladen werden"
            text={loadError}
            action={
              <button type="button" className="btn btn--primary" onClick={() => void refresh()}>
                <RefreshCw size={15} /> Erneut versuchen
              </button>
            }
          />
        </div>
      ) : rooms === null ? (
        <div className="panel voice-loading">
          <Spinner size={18} /> Sprachchats werden geladen …
        </div>
      ) : rooms.length === 0 ? (
        <div className="panel panel--empty server-empty">
          <EmptyState
            icon={Mic}
            title="Noch keine Sprachchats"
            text="Erstelle den ersten Sprachchat für die Community – öffentlich für alle oder mit Passwort geschützt. Du kannst ihn jederzeit umbenennen, das Passwort ändern oder ihn wieder löschen."
            action={
              <button type="button" className="btn btn--primary" onClick={() => setCreateOpen(true)}>
                <Plus size={16} /> Sprachchat erstellen
              </button>
            }
          />
        </div>
      ) : (
        <div className="voice-grid">
          {rooms.map((room) => {
            const isCurrent = joinedRoomId === room.id
            const isOwner = currentUserId !== null && room.ownerId === currentUserId
            const canManage = isAdmin || isOwner
            const isFull = !isCurrent && room.participants.length >= room.maxParticipants
            const otherRoomActive = joinedRoomId !== null && !isCurrent
            return (
              <article key={room.id} className={cn('voice-card panel', isCurrent && 'is-current', !room.isPublic && 'is-locked')}>
                <div className="voice-card__head">
                  <span className={cn('voice-card__icon', room.isPublic ? 'is-public' : 'is-locked')}>
                    {room.isPublic ? <Globe size={19} /> : <Lock size={19} />}
                  </span>
                  <div className="voice-card__titles">
                    <h3>{room.name}</h3>
                    <span>
                      von {room.ownerName}
                      {room.ownerUsername ? ` (@${room.ownerUsername})` : ''}
                    </span>
                  </div>
                  <div className="voice-card__badges">
                    <Badge tone={room.isPublic ? 'success' : 'warning'} dot>
                      {room.isPublic ? 'Öffentlich' : 'Passwortgeschützt'}
                    </Badge>
                    {isCurrent && <Badge tone="accent">Verbunden</Badge>}
                    {isOwner && <Badge tone="violet">Mein Raum</Badge>}
                  </div>
                </div>

                <div className="voice-card__meta">
                  <span>
                    <Users size={14} /> {room.participants.length} / {room.maxParticipants} Teilnehmer
                  </span>
                  <span>{room.isPublic ? 'Jeder kann direkt beitreten' : 'Passwort zum Beitreten nötig'}</span>
                </div>

                {room.participants.length > 0 ? (
                  <div className="voice-card__participants" aria-label="Teilnehmer">
                    {room.participants.map((participant) => (
                      <span
                        key={participant.userId}
                        className={cn('voice-chip', participant.muted && 'is-muted')}
                        title={participant.muted ? `${participant.displayName} ist stummgeschaltet` : participant.displayName}
                      >
                        <Avatar name={participant.displayName} src={participant.avatar} size={22} />
                        <span className="voice-chip__name">
                          {participant.displayName}
                          {participant.userId === currentUserId ? ' (Du)' : ''}
                        </span>
                        {participant.muted ? <MicOff size={12} /> : <Mic size={12} />}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="voice-card__empty">Noch niemand im Sprachchat – sei die erste Person!</p>
                )}

                <div className="voice-card__actions">
                  {isCurrent ? (
                    <button type="button" className="btn btn--danger btn--small" onClick={() => void leaveRoom()} disabled={leaving}>
                      {leaving ? <Spinner size={14} /> : <PhoneOff size={15} />} Verlassen
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--primary btn--small"
                      onClick={() => handleJoinClick(room)}
                      disabled={joiningId !== null || otherRoomActive || isFull}
                      title={
                        isFull
                          ? 'Der Sprachchat ist voll.'
                          : otherRoomActive
                            ? 'Verlasse zuerst deinen aktuellen Sprachchat.'
                            : room.isPublic
                              ? 'Sprachchat beitreten'
                              : 'Passwort eingeben und beitreten'
                      }
                    >
                      {joiningId === room.id ? <Spinner size={14} /> : room.isPublic ? <Volume2 size={15} /> : <Lock size={15} />}
                      {joiningId === room.id ? 'Beitritt …' : isFull ? 'Voll' : 'Beitreten'}
                    </button>
                  )}
                  {canManage && (
                    <>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setEditingRoom(room)}
                        title="Sprachchat bearbeiten"
                        aria-label="Sprachchat bearbeiten"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        onClick={() => setPendingDelete(room)}
                        title="Sprachchat löschen"
                        aria-label="Sprachchat löschen"
                      >
                        <Trash2 size={16} />
                      </button>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <div className="browser-footnote">
        <Info size={14} />
        <span>
          <strong>So funktioniert der Sprachchat:</strong> Die Stimme läuft direkt zwischen den Teilnehmern (WebRTC), der Community-Dienst vermittelt
          nur die Verbindung. Es gibt keine Textkanäle. Ist kein Mikrofon verfügbar oder wurde der Zugriff abgelehnt, kannst du trotzdem beitreten und
          zuhören. Räume und Passwörter bleiben bestehen, bis der Ersteller oder ein Administrator sie ändert oder löscht.
        </span>
      </div>

      <div ref={audioHostRef} className="voice-audio-host" aria-hidden="true" />

      <VoiceRoomModal open={createOpen} room={null} onClose={() => setCreateOpen(false)} onCreated={handleCreated} />

      <VoiceRoomModal open={Boolean(editingRoom)} room={editingRoom} onClose={() => setEditingRoom(null)} />

      <Modal
        open={Boolean(joinTarget)}
        onClose={() => {
          if (joiningId === null) setJoinTarget(null)
        }}
        closeDisabled={joiningId !== null}
        size="sm"
        eyebrow="Passwortgeschützter Sprachchat"
        title={joinTarget ? `„${joinTarget.name}“` : 'Sprachchat beitreten'}
        subtitle="Dieser Sprachchat ist passwortgeschützt. Gib das Passwort ein, um beizutreten."
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setJoinTarget(null)} disabled={joiningId !== null}>
              Abbrechen
            </button>
            <button type="submit" form="voice-join-form" className="btn btn--primary" disabled={joiningId !== null}>
              {joiningId !== null ? <Spinner size={16} /> : <Lock size={15} />} Beitreten
            </button>
          </>
        }
      >
        <form id="voice-join-form" className="form" onSubmit={(event) => void submitJoinPassword(event)}>
          {joinError && (
            <div className="form-error" role="alert">
              {joinError}
            </div>
          )}
          <label className="field">
            <span className="field__label">Passwort</span>
            <span className="voice-password-field">
              <input
                className="input"
                type={showJoinPassword ? 'text' : 'password'}
                value={joinPassword}
                onChange={(event) => setJoinPassword(event.target.value)}
                placeholder="Passwort eingeben"
                maxLength={VOICE_ROOM_PASSWORD_MAX}
                autoComplete="off"
                autoFocus
                disabled={joiningId !== null}
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowJoinPassword((value) => !value)}
                aria-label={showJoinPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                title={showJoinPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                disabled={joiningId !== null}
              >
                {showJoinPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </span>
          </label>
          {joinTarget && (
            <p className="access-privacy-note">
              <Users size={13} /> {joinTarget.participants.length} von {joinTarget.maxParticipants} Plätzen belegt · nur mit dem richtigen Passwort
              möglich.
            </p>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Sprachchat löschen?"
        text={
          pendingDelete
            ? `„${pendingDelete.name}“ wird dauerhaft entfernt${
                pendingDelete.participants.length > 0 ? ` und alle ${pendingDelete.participants.length} Teilnehmer werden getrennt` : ''
              }. Das kann nicht rückgängig gemacht werden.`
            : ''
        }
        confirmLabel="Endgültig löschen"
        tone="danger"
        loading={deleting}
        onCancel={() => {
          if (!deleting) setPendingDelete(null)
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
