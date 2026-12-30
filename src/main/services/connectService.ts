import type { ConnectResult, ConnectStep, GameRecord, ServerRecord } from '@shared/types'
import { AppError } from '../errors'
import { getGameAdapter } from '../games/registry'
import { serverAddress, type ConnectAction, type ConnectPlan } from '../games/types'
import { isSafeExternalUri, isValidPort, normalizeHost, resolveHost } from '../utils/network'
import { mapNetworkError } from '../games/types'
import type { Platform } from '../platform'

export type ConnectLogHandler = (success: boolean, message: string) => void

function protocolLabel(uri: string): string {
  if (uri.startsWith('steam:')) return 'Steam'
  if (uri.startsWith('fivem:')) return 'FiveM'
  if (uri.startsWith('minecraft:')) return 'Minecraft-Launcher'
  return 'Client'
}

function launchDetailForUri(uri: string): string {
  if (uri.startsWith('steam:')) return 'Übergabe an Steam ausgelöst.'
  if (uri.startsWith('fivem:')) return 'FiveM wurde über das fivem-Protokoll geöffnet.'
  if (uri.startsWith('minecraft:')) return 'Minecraft-Launcher wurde geöffnet.'
  return 'Client wurde aufgerufen.'
}

/**
 * One-Click-Connect pipeline:
 * 1. validate and resolve the server address, 2. prepare the game-specific plan,
 * 3. execute only allowlisted actions (clipboard, protocol URI, direct executable without a shell),
 * 4. return a step-by-step result and store it in the user's recent connections.
 */
export class ConnectService {
  constructor(private readonly platform: Platform) {}

  private validateAction(action: ConnectAction): string | null {
    if (action.type === 'clipboard') {
      if (!action.text || action.text.length > 512) return 'Ungültige Zwischenablage-Aktion.'
      return null
    }
    if (action.type === 'open-uri') {
      if (!isSafeExternalUri(action.uri)) return 'Der Verbindungsaufruf hat ein nicht erlaubtes Format.'
      return null
    }
    if (action.type === 'spawn') {
      if (!action.executable || action.executable.length > 600) return 'Ungültiger Startprogramm-Pfad.'
      if (!this.platform.fileExists(action.executable)) {
        return `Startprogramm nicht gefunden: ${action.executable}. Bitte unter Admin → Spiele prüfen.`
      }
      return null
    }
    return 'Unbekannte Verbindungsaktion.'
  }

  async connect(server: ServerRecord, game: GameRecord, onLog?: ConnectLogHandler): Promise<ConnectResult> {
    const serverId = server.id
    const address = serverAddress(server)
    const adapter = getGameAdapter(server.gameId)
    const plan: ConnectPlan = adapter.buildConnectPlan({ server, game })
    const steps: ConnectStep[] = []
    let copiedAddress = false

    const fail = (key: ConnectStep['key'], label: string, detail: string, hint: string | null = null): ConnectResult => {
      steps.push({ key, label, status: 'error', detail })
      const result: ConnectResult = {
        ok: false,
        serverId,
        address,
        method: plan.method,
        message: detail,
        steps,
        copiedAddress,
        hint
      }
      this.fireLog(onLog, false, detail)
      return result
    }

    // --- Step 1: validate server address ------------------------------------------------
    if (!server.enabled) {
      return fail('validate', 'Serveradresse prüfen', 'Dieser Server ist deaktiviert und kann nicht verbunden werden.')
    }
    if (!game.enabled) {
      return fail('validate', 'Serveradresse prüfen', `${game.name} ist derzeit deaktiviert.`)
    }
    let normalizedHost: string
    try {
      normalizedHost = normalizeHost(server.host)
      if (!isValidPort(server.port) || !isValidPort(server.queryPort)) {
        throw new AppError('VALIDATION', 'Ungültiger Port.')
      }
    } catch (error) {
      return fail('validate', 'Serveradresse prüfen', error instanceof AppError ? error.message : 'Ungültige Serveradresse.')
    }
    try {
      const resolved = await resolveHost(normalizedHost, 4500)
      const resolvedNote = resolved.address !== normalizedHost ? ` Hostname aufgelöst zu ${resolved.address}.` : ''
      steps.push({
        key: 'validate',
        label: 'Serveradresse prüfen',
        status: 'ok',
        detail: `Adresse ${address} ist gültig.${resolvedNote}`
      })
    } catch (error) {
      const mapped = mapNetworkError(error)
      return fail(
        'validate',
        'Serveradresse prüfen',
        `Die Serveradresse ${address} konnte nicht aufgelöst werden: ${mapped.message}`
      )
    }

    // Pre-validate every action before anything is executed (no partial launches).
    for (const action of plan.actions) {
      const problem = this.validateAction(action)
      if (problem) {
        // Keep the address on the clipboard so the user can still connect manually.
        let detail = problem
        try {
          this.platform.copyToClipboard(address)
          copiedAddress = true
          detail += ' Die Serveradresse wurde in die Zwischenablage kopiert.'
        } catch {
          // Clipboard is optional.
        }
        return fail('launch', 'Spiel starten', detail, plan.manualHint ?? null)
      }
    }

    // --- Steps 2 + 3: launch client and trigger connect ---------------------------------
    let launchDetail = ''
    let connectDetail = ''
    try {
      for (const action of plan.actions) {
        if (action.type === 'clipboard') {
          this.platform.copyToClipboard(action.text)
          copiedAddress = true
          connectDetail = `Serveradresse ${action.text} in die Zwischenablage kopiert.`
        } else if (action.type === 'open-uri') {
          await this.platform.openExternal(action.uri)
          launchDetail = launchDetailForUri(action.uri)
          connectDetail = `Verbindungsaufruf an ${protocolLabel(action.uri)} ausgelöst.`
        } else if (action.type === 'spawn') {
          await this.platform.spawnDetached(action.executable, action.args)
          launchDetail = 'Minecraft wurde mit Quick Play gestartet.'
          connectDetail = `Direktverbindung zu ${address} über Quick Play ausgelöst.`
        }
      }
    } catch (error) {
      let detail =
        error instanceof AppError
          ? error.message
          : 'Das Spiel oder der Client konnte nicht geöffnet werden. Ist das Spiel installiert und angemeldet?'
      // Helpful fallback: keep the address on the clipboard so the user can connect manually.
      if (!copiedAddress) {
        try {
          this.platform.copyToClipboard(address)
          copiedAddress = true
          detail += ' Die Serveradresse wurde in die Zwischenablage kopiert.'
        } catch {
          // Clipboard is optional.
        }
      }
      return fail('launch', 'Spiel starten', detail, plan.manualHint ?? null)
    }

    steps.push({
      key: 'launch',
      label: 'Spiel starten',
      status: 'ok',
      detail: launchDetail || 'Client wurde aufgerufen.'
    })
    steps.push({
      key: 'connect',
      label: 'Verbindung auslösen',
      status: 'ok',
      detail: connectDetail || `Verbindung zu ${address} ausgelöst.`
    })

    this.fireLog(onLog, true, plan.message)

    return {
      ok: true,
      serverId,
      address,
      method: plan.method,
      message: plan.message,
      steps,
      copiedAddress,
      hint: plan.manualHint ?? null
    }
  }

  /** Copies the validated server address without launching a game. */
  copyAddress(server: ServerRecord): string {
    const address = serverAddress(server)
    this.platform.copyToClipboard(address)
    return address
  }

  private fireLog(onLog: ConnectLogHandler | undefined, success: boolean, message: string): void {
    if (!onLog) return
    try {
      onLog(success, message)
    } catch {
      // Logging must never break the connect result.
    }
  }
}
