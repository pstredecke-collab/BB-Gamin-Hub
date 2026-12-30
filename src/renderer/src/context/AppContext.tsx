import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useNavigate } from 'react-router-dom'
import type {
  BootstrapInfo,
  ConnectResult,
  DataImportResult,
  DataTransferResult,
  GameRecord,
  LauncherAnnouncement,
  MaintenanceInput,
  MaintenanceState,
  NewsPost,
  PresenceEntry,
  RecentConnection,
  ServerStatus,
  ServerWithStatus,
  SessionInfo,
  StartView,
  UpdateStatus,
  UserPreferences
} from '@shared/types'
import { DEFAULT_PREFERENCES } from '@shared/types'
import { SERVER_CONDITION_META, normalizeServerCondition } from '@shared/serverConditions'
import { getServerAccessOutcome, serverAccessAllowedToConnect, serverAccessBlockedMessage } from '@shared/serverAccess'
import { api, ClientError, getErrorMessage, onEvent } from '@/lib/api'
import { formatAddress } from '@/lib/format'

export type ToastKind = 'success' | 'error' | 'info' | 'warning'

export interface ToastItem {
  id: number
  kind: ToastKind
  title: string
  message?: string
}

export interface ConnectFlowState {
  server: ServerWithStatus
  pending: boolean
  result: ConnectResult | null
}

interface ToastApi {
  success: (title: string, message?: string) => void
  error: (title: string, message?: string) => void
  info: (title: string, message?: string) => void
  warning: (title: string, message?: string) => void
}

export interface OnlineInfo {
  total: number
  online: number
  players: number | null
  playersReported: number
}

interface AppContextValue {
  booting: boolean
  bootError: string | null
  retryBootstrap: () => void
  bootstrap: BootstrapInfo | null
  session: SessionInfo | null
  preferences: UserPreferences
  isAdmin: boolean
  games: GameRecord[]
  gamesById: Record<string, GameRecord>
  servers: ServerWithStatus[]
  news: NewsPost[]
  recent: RecentConnection[]
  presence: PresenceEntry[]
  announcements: LauncherAnnouncement[]
  maintenance: MaintenanceState
  updateStatus: UpdateStatus | null
  dataLoading: boolean
  refreshing: boolean
  onlineEnabledInfo: OnlineInfo
  dmUnread: number
  connectFlow: ConnectFlowState | null
  toasts: ToastItem[]
  dismissToast: (id: number) => void
  toast: ToastApi

  setupAdmin: (input: { username: string; displayName: string; password: string }) => Promise<void>
  login: (input: { username: string; password: string }) => Promise<void>
  register: (input: { username: string; displayName: string; password: string }) => Promise<void>
  logout: () => Promise<void>
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<boolean>
  updateProfileInfo: (input: { displayName?: string; avatar?: string | null }) => Promise<boolean>
  setSessionInfo: (info: SessionInfo) => void

  reloadAll: () => Promise<void>
  reloadServers: () => Promise<void>
  reloadGames: () => Promise<void>
  reloadNews: () => Promise<void>
  reloadRecent: () => Promise<void>
  reloadAnnouncements: () => Promise<void>
  refreshAllStatuses: () => Promise<void>
  refreshServerStatus: (id: number) => Promise<ServerStatus | null>
  setFavorite: (id: number, favorite: boolean) => Promise<void>
  setRecommendation: (id: number, recommended: boolean) => Promise<void>
  reloadPresence: () => Promise<void>
  reloadDmUnread: () => Promise<void>
  setLookingForGroup: (enabled: boolean) => Promise<void>
  clearOwnActivity: () => Promise<void>
  startConnect: (server: ServerWithStatus) => Promise<void>
  closeConnectFlow: () => void

  setDiscordUrl: (url: string) => void
  setMaintenanceMode: (input: MaintenanceInput) => Promise<MaintenanceState | null>
  openDiscord: () => Promise<void>
  exportData: () => Promise<DataTransferResult | null>
  importData: () => Promise<DataImportResult | null>
  checkUpdates: () => Promise<void>
  downloadUpdate: () => Promise<void>
  installUpdate: () => Promise<void>
}

const AppContext = createContext<AppContextValue | null>(null)

const START_VIEW_PATH: Record<StartView, string> = {
  dashboard: '/',
  servers: '/servers',
  favorites: '/favorites',
  news: '/news'
}

export function applyPreferencesToDocument(prefs: UserPreferences | null): void {
  const root = document.documentElement
  root.dataset.theme = prefs?.theme ?? 'crimson'
  root.dataset.glow = prefs?.glowEffects === false ? 'off' : 'on'
  root.dataset.motion = prefs?.animations === false ? 'off' : 'on'
}

function formatBootstrapError(error: unknown): string {
  const message = getErrorMessage(error)
  return `Der Launcher konnte nicht initialisiert werden: ${message}`
}

export function AppProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)
  const [bootstrap, setBootstrap] = useState<BootstrapInfo | null>(null)
  const [session, setSession] = useState<SessionInfo | null>(null)
  const sessionRef = useRef<SessionInfo | null>(null)
  const [games, setGames] = useState<GameRecord[]>([])
  const [servers, setServers] = useState<ServerWithStatus[]>([])
  const [news, setNews] = useState<NewsPost[]>([])
  const [recent, setRecent] = useState<RecentConnection[]>([])
  const [presence, setPresence] = useState<PresenceEntry[]>([])
  const [announcements, setAnnouncements] = useState<LauncherAnnouncement[]>([])
  const [maintenance, setMaintenance] = useState<MaintenanceState>({ active: false, message: '', startedAt: null, startedBy: null })
  const [dmUnread, setDmUnread] = useState(0)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [dataLoading, setDataLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [connectFlow, setConnectFlow] = useState<ConnectFlowState | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastIdRef = useRef(0)
  const refreshingRef = useRef(false)

  const setSessionSafe = useCallback((info: SessionInfo | null): void => {
    sessionRef.current = info
    setSession(info)
    applyPreferencesToDocument(info?.preferences ?? null)
  }, [])

  const dismissToast = useCallback((id: number): void => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id))
  }, [])

  const pushToast = useCallback(
    (kind: ToastKind, title: string, message?: string): void => {
      const id = ++toastIdRef.current
      setToasts((previous) => [...previous.slice(-4), { id, kind, title, message }])
      window.setTimeout(() => dismissToast(id), kind === 'error' ? 7500 : 5200)
    },
    [dismissToast]
  )

  const toast = useMemo<ToastApi>(
    () => ({
      success: (title, message) => pushToast('success', title, message),
      error: (title, message) => pushToast('error', title, message),
      info: (title, message) => pushToast('info', title, message),
      warning: (title, message) => pushToast('warning', title, message)
    }),
    [pushToast]
  )

  const handleAuthFailure = useCallback(
    (error: unknown): boolean => {
      if (error instanceof ClientError && error.code === 'UNAUTHENTICATED') {
        setSessionSafe(null)
        toast.warning('Sitzung beendet', error.message)
        return true
      }
      return false
    },
    [setSessionSafe, toast]
  )

  const reloadAll = useCallback(async (): Promise<void> => {
    if (!sessionRef.current) return
    setDataLoading(true)
    try {
      const [nextGames, nextServers, nextNews, nextRecent, nextPresence, nextAnnouncements] = await Promise.all([
        api('games.list'),
        api('servers.list'),
        api('news.list', {}),
        api('connections.recent'),
        api('presence.list'),
        api('announcements.list', {})
      ])
      setGames(nextGames)
      setServers(nextServers)
      setNews(nextNews)
      setRecent(nextRecent)
      setPresence(nextPresence)
      setAnnouncements(nextAnnouncements)
    } catch (error) {
      if (!handleAuthFailure(error)) {
        toast.error('Daten konnten nicht geladen werden', getErrorMessage(error))
      }
    } finally {
      setDataLoading(false)
    }
  }, [handleAuthFailure, toast])

  const reloadServers = useCallback(async (): Promise<void> => {
    try {
      const next = await api('servers.list')
      setServers(next)
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Server konnten nicht geladen werden', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const reloadGames = useCallback(async (): Promise<void> => {
    try {
      setGames(await api('games.list'))
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Spiele konnten nicht geladen werden', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const reloadNews = useCallback(async (): Promise<void> => {
    try {
      setNews(await api('news.list', {}))
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('News konnten nicht geladen werden', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const reloadRecent = useCallback(async (): Promise<void> => {
    try {
      setRecent(await api('connections.recent'))
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Verlauf konnte nicht geladen werden', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const reloadPresence = useCallback(async (): Promise<void> => {
    if (!sessionRef.current) {
      setPresence([])
      return
    }
    try {
      setPresence(await api('presence.list'))
    } catch (error) {
      // Presence refreshes happen silently; only expired sessions end the login.
      handleAuthFailure(error)
    }
  }, [handleAuthFailure])

  const reloadAnnouncements = useCallback(async (): Promise<void> => {
    try {
      setAnnouncements(await api('announcements.list', {}))
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Ankündigungen konnten nicht geladen werden', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const reloadDmUnread = useCallback(async (): Promise<void> => {
    if (!sessionRef.current) {
      setDmUnread(0)
      return
    }
    try {
      const conversations = await api('dm.conversations')
      setDmUnread(conversations.reduce((sum, entry) => sum + entry.unreadCount, 0))
    } catch (error) {
      handleAuthFailure(error)
    }
  }, [handleAuthFailure])

  const loadBootstrap = useCallback(async (): Promise<void> => {
    setBooting(true)
    setBootError(null)
    try {
      const info = await api('app.bootstrap')
      setBootstrap(info)
      setMaintenance(info.maintenance)
      setUpdateStatus(null)
      setSessionSafe(info.session)
      if (info.session) {
        await reloadAll()
      }
    } catch (error) {
      setBootError(formatBootstrapError(error))
    } finally {
      setBooting(false)
    }
  }, [reloadAll, setSessionSafe])

  useEffect(() => {
    void loadBootstrap()
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Live status updates pushed from the main process / dev API.
  useEffect(() => {
    const offStatus = onEvent('status:update', (status) => {
      setServers((previous) => previous.map((server) => (server.id === status.serverId ? { ...server, status } : server)))
    })
    const offUpdate = onEvent('update:status', (status) => {
      setUpdateStatus(status)
      if (status.state === 'available') {
        pushToast('info', 'Update verfügbar', status.message)
      } else if (status.state === 'downloaded') {
        pushToast('success', 'Update bereit', status.message)
      }
    })
    const offMaintenance = onEvent('maintenance:update', (state) => {
      setMaintenance(state)
    })
    const offServers = onEvent('servers:changed', () => {
      // Keep all windows in sync when servers are created, edited or deleted elsewhere.
      void reloadServers()
    })
    const offAccess = onEvent('servers:access', () => {
      // Keep access modes and request states in sync across windows and members.
      void reloadServers()
    })
    const offPresence = onEvent('presence:changed', () => {
      void reloadPresence()
    })
    const offDmMessage = onEvent('dm:message', () => {
      void reloadDmUnread()
    })
    const offDmRead = onEvent('dm:read', () => {
      void reloadDmUnread()
    })
    return () => {
      offStatus()
      offUpdate()
      offMaintenance()
      offServers()
      offAccess()
      offPresence()
      offDmMessage()
      offDmRead()
    }
  }, [pushToast, reloadDmUnread, reloadPresence, reloadServers])

  // Load the unread count for private messages when the signed-in member changes.
  useEffect(() => {
    if (session?.user.id) void reloadDmUnread()
    else setDmUnread(0)
  }, [session?.user.id, reloadDmUnread])

  const finishAuth = useCallback(
    (info: SessionInfo): void => {
      setSessionSafe(info)
      setBootstrap((previous) => (previous ? { ...previous, hasUsers: true, session: info } : previous))
      void reloadAll()
      navigate(START_VIEW_PATH[info.preferences.startView] ?? '/', { replace: true })
    },
    [navigate, reloadAll, setSessionSafe]
  )

  const setupAdmin = useCallback(
    async (input: { username: string; displayName: string; password: string }): Promise<void> => {
      const info = await api('auth.setupAdmin', input)
      finishAuth(info)
    },
    [finishAuth]
  )

  const login = useCallback(
    async (input: { username: string; password: string }): Promise<void> => {
      const info = await api('auth.login', input)
      finishAuth(info)
    },
    [finishAuth]
  )

  const register = useCallback(
    async (input: { username: string; displayName: string; password: string }): Promise<void> => {
      const info = await api('auth.register', input)
      finishAuth(info)
    },
    [finishAuth]
  )

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api('auth.logout')
    } catch {
      // The local session is cleared regardless.
    }
    setSessionSafe(null)
    setGames([])
    setServers([])
    setNews([])
    setRecent([])
    setPresence([])
    setAnnouncements([])
    setDmUnread(0)
    setConnectFlow(null)
    setBootstrap((previous) => (previous ? { ...previous, hasUsers: true, session: null } : previous))
    navigate('/', { replace: true })
  }, [navigate, setSessionSafe])

  const setSessionInfo = useCallback(
    (info: SessionInfo): void => {
      setSessionSafe(info)
      setBootstrap((previous) => (previous ? { ...previous, session: info } : previous))
    },
    [setSessionSafe]
  )

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>): Promise<boolean> => {
      if (!sessionRef.current) return false
      try {
        const info = await api('auth.updateProfile', { preferences: patch })
        setSessionInfo(info)
        return true
      } catch (error) {
        if (!handleAuthFailure(error)) toast.error('Einstellung nicht gespeichert', getErrorMessage(error))
        return false
      }
    },
    [handleAuthFailure, setSessionInfo, toast]
  )

  const updateProfileInfo = useCallback(
    async (input: { displayName?: string; avatar?: string | null }): Promise<boolean> => {
      if (!sessionRef.current) return false
      try {
        const info = await api('auth.updateProfile', input)
        setSessionInfo(info)
        return true
      } catch (error) {
        if (!handleAuthFailure(error)) toast.error('Profil nicht gespeichert', getErrorMessage(error))
        return false
      }
    },
    [handleAuthFailure, setSessionInfo, toast]
  )

  const refreshAllStatuses = useCallback(async (): Promise<void> => {
    if (refreshingRef.current || !sessionRef.current) return
    refreshingRef.current = true
    setRefreshing(true)
    try {
      const statuses = await api('servers.refreshAll')
      const byId = new Map(statuses.map((status) => [status.serverId, status]))
      setServers((previous) => previous.map((server) => (byId.has(server.id) ? { ...server, status: byId.get(server.id)! } : server)))
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Statusaktualisierung fehlgeschlagen', getErrorMessage(error))
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
    }
  }, [handleAuthFailure, toast])

  const refreshServerStatus = useCallback(
    async (id: number): Promise<ServerStatus | null> => {
      try {
        const status = await api('servers.refreshStatus', { id })
        setServers((previous) => previous.map((server) => (server.id === id ? { ...server, status } : server)))
        return status
      } catch (error) {
        if (!handleAuthFailure(error)) toast.error('Statusabfrage fehlgeschlagen', getErrorMessage(error))
        return null
      }
    },
    [handleAuthFailure, toast]
  )

  const setFavorite = useCallback(
    async (id: number, favorite: boolean): Promise<void> => {
      const previous = servers
      setServers((items) => items.map((server) => (server.id === id ? { ...server, favorite } : server)))
      try {
        await api('servers.setFavorite', { id, favorite })
      } catch (error) {
        setServers(previous)
        if (!handleAuthFailure(error)) toast.error('Favorit nicht gespeichert', getErrorMessage(error))
      }
    },
    [handleAuthFailure, servers, toast]
  )

  const setRecommendation = useCallback(
    async (id: number, recommended: boolean): Promise<void> => {
      const previous = servers
      setServers((items) =>
        items.map((server) =>
          server.id === id
            ? {
                ...server,
                hasRecommended: recommended,
                recommendCount: Math.max(0, server.recommendCount + (recommended ? 1 : -1))
              }
            : server
        )
      )
      try {
        await api('servers.setRecommendation', { id, recommended })
      } catch (error) {
        setServers(previous)
        if (!handleAuthFailure(error)) toast.error('Empfehlung nicht gespeichert', getErrorMessage(error))
      }
    },
    [handleAuthFailure, servers, toast]
  )

  const setLookingForGroup = useCallback(
    async (enabled: boolean): Promise<void> => {
      try {
        setPresence(await api('presence.setLookingForGroup', { enabled }))
      } catch (error) {
        if (!handleAuthFailure(error)) toast.error('Status nicht geändert', getErrorMessage(error))
      }
    },
    [handleAuthFailure, toast]
  )

  const clearOwnActivity = useCallback(async (): Promise<void> => {
    try {
      await api('presence.setActivity', { serverId: null })
      await reloadPresence()
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Status nicht zurückgesetzt', getErrorMessage(error))
    }
  }, [handleAuthFailure, reloadPresence, toast])

  const closeConnectFlow = useCallback((): void => {
    setConnectFlow((current) => (current?.pending ? current : null))
  }, [])

  const startConnect = useCallback(
    async (server: ServerWithStatus): Promise<void> => {
      if (maintenance.active) {
        toast.warning('Wartung läuft', 'Verbindungen sind während der Wartung vorübergehend gesperrt.')
        return
      }
      const condition = SERVER_CONDITION_META[normalizeServerCondition(server.condition)]
      if (condition.blocksConnect) {
        toast.warning(condition.label, condition.blockedMessage ?? condition.description)
        return
      }
      const accessOutcome = getServerAccessOutcome(server, session?.user ?? null)
      if (!serverAccessAllowedToConnect(accessOutcome)) {
        toast.warning(
          'Anfrage erforderlich',
          serverAccessBlockedMessage(accessOutcome, server.accessMode) ?? 'Für diesen Server ist zuerst eine Anfrage nötig.'
        )
        return
      }
      setConnectFlow({ server, pending: true, result: null })
      try {
        const result = await api('connect.server', { id: server.id })
        setConnectFlow({ server, pending: false, result })
        void reloadRecent()
        if (result.ok) {
          void reloadServers()
          void reloadPresence()
        }
      } catch (error) {
        const message = handleAuthFailure(error) ? 'Deine Sitzung ist abgelaufen.' : getErrorMessage(error)
        const result: ConnectResult = {
          ok: false,
          serverId: server.id,
          address: formatAddress(server.host, server.port),
          method: '–',
          message,
          steps: [{ key: 'validate', label: 'Verbindung vorbereiten', status: 'error', detail: message }],
          copiedAddress: false,
          hint: null
        }
        setConnectFlow({ server, pending: false, result })
      }
    },
    [handleAuthFailure, maintenance.active, reloadPresence, reloadRecent, reloadServers, session?.user, toast]
  )

  const setDiscordUrl = useCallback((url: string): void => {
    setBootstrap((previous) => (previous ? { ...previous, discordUrl: url } : previous))
  }, [])

  const setMaintenanceMode = useCallback(
    async (input: MaintenanceInput): Promise<MaintenanceState | null> => {
      try {
        const state = await api('maintenance.set', input)
        setMaintenance(state)
        return state
      } catch (error) {
        if (!handleAuthFailure(error)) toast.error('Wartungsmodus nicht geändert', getErrorMessage(error))
        return null
      }
    },
    [handleAuthFailure, toast]
  )

  const openDiscord = useCallback(async (): Promise<void> => {
    try {
      const result = await api('system.openDiscord')
      if (!result.ok) {
        toast.error('Discord konnte nicht geöffnet werden', result.message)
      }
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Discord konnte nicht geöffnet werden', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const exportData = useCallback(async (): Promise<DataTransferResult | null> => {
    try {
      const result = await api('data.export')
      if (result.canceled) return result
      toast.success('Export abgeschlossen', result.summary ?? 'Die Exportdatei wurde gespeichert.')
      return result
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Export fehlgeschlagen', getErrorMessage(error))
      return null
    }
  }, [handleAuthFailure, toast])

  const importData = useCallback(async (): Promise<DataImportResult | null> => {
    try {
      const result = await api('data.import')
      if (result.canceled) return result
      toast.success('Import abgeschlossen', result.summary ?? 'Die Daten wurden importiert.')
      await reloadAll()
      return result
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Import fehlgeschlagen', getErrorMessage(error))
      return null
    }
  }, [handleAuthFailure, reloadAll, toast])

  const checkUpdates = useCallback(async (): Promise<void> => {
    try {
      const status = await api('updates.check')
      setUpdateStatus(status)
      if (status.state === 'unavailable') {
        toast.info('Updates', status.message)
      } else if (status.state === 'not-available') {
        toast.success('Alles aktuell', status.message)
      }
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Update-Prüfung fehlgeschlagen', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const downloadUpdate = useCallback(async (): Promise<void> => {
    try {
      const status = await api('updates.download')
      setUpdateStatus(status)
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Update-Download fehlgeschlagen', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const installUpdate = useCallback(async (): Promise<void> => {
    try {
      const result = await api('updates.install')
      if (result.ok) {
        toast.info('Update wird installiert', 'Der Launcher wird beendet und startet anschließend neu.')
      } else {
        toast.warning('Update nicht bereit', 'Bitte lade das Update zuerst herunter.')
      }
    } catch (error) {
      if (!handleAuthFailure(error)) toast.error('Installation fehlgeschlagen', getErrorMessage(error))
    }
  }, [handleAuthFailure, toast])

  const gamesById = useMemo(() => Object.fromEntries(games.map((game) => [game.id, game])), [games])
  const preferences = session?.preferences ?? DEFAULT_PREFERENCES
  const isAdmin = session?.user.role === 'admin'
  const onlineEnabledInfo = useMemo<OnlineInfo>(() => {
    const activeServers = servers.filter(
      (server) => server.reviewStatus === 'approved' && server.enabled && (gamesById[server.gameId]?.enabled ?? true)
    )
    const onlineServers = activeServers.filter((server) => server.status.state === 'online')
    const reporting = onlineServers.filter((server) => server.status.players !== null)
    return {
      total: activeServers.length,
      online: onlineServers.length,
      players: reporting.length > 0 ? reporting.reduce((sum, server) => sum + (server.status.players ?? 0), 0) : null,
      playersReported: reporting.length
    }
  }, [servers, gamesById])

  const value = useMemo<AppContextValue>(
    () => ({
      booting,
      bootError,
      retryBootstrap: () => void loadBootstrap(),
      bootstrap,
      session,
      preferences,
      isAdmin,
      games,
      gamesById,
      servers,
      news,
      recent,
      presence,
      announcements,
      maintenance,
      updateStatus,
      dataLoading,
      refreshing,
      onlineEnabledInfo,
      dmUnread,
      connectFlow,
      toasts,
      dismissToast,
      toast,
      setupAdmin,
      login,
      register,
      logout,
      updatePreferences,
      updateProfileInfo,
      setSessionInfo,
      reloadAll,
      reloadServers,
      reloadGames,
      reloadNews,
      reloadRecent,
      reloadAnnouncements,
      refreshAllStatuses,
      refreshServerStatus,
      setFavorite,
      setRecommendation,
      reloadPresence,
      reloadDmUnread,
      setLookingForGroup,
      clearOwnActivity,
      startConnect,
      closeConnectFlow,
      setDiscordUrl,
      setMaintenanceMode,
      openDiscord,
      exportData,
      importData,
      checkUpdates,
      downloadUpdate,
      installUpdate
    }),
    [
      booting,
      bootError,
      loadBootstrap,
      bootstrap,
      session,
      preferences,
      isAdmin,
      games,
      gamesById,
      servers,
      news,
      recent,
      presence,
      announcements,
      maintenance,
      updateStatus,
      dataLoading,
      refreshing,
      onlineEnabledInfo,
      dmUnread,
      connectFlow,
      toasts,
      dismissToast,
      toast,
      setupAdmin,
      login,
      register,
      logout,
      updatePreferences,
      updateProfileInfo,
      setSessionInfo,
      reloadAll,
      reloadServers,
      reloadGames,
      reloadNews,
      reloadRecent,
      reloadPresence,
      reloadDmUnread,
      reloadAnnouncements,
      refreshAllStatuses,
      refreshServerStatus,
      setFavorite,
      setRecommendation,
      setLookingForGroup,
      clearOwnActivity,
      startConnect,
      closeConnectFlow,
      setDiscordUrl,
      setMaintenanceMode,
      openDiscord,
      exportData,
      importData,
      checkUpdates,
      downloadUpdate,
      installUpdate
    ]
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp muss innerhalb des AppProviders verwendet werden.')
  return context
}
