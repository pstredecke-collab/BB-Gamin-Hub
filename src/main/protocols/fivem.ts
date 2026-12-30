import http from 'node:http'
import { formatHost } from '../utils/network'
import { StatusProbeError, mapNetworkError, probeResolveHost, type ProbeOptions, type ProbeResult, type ResolvedHost } from '../games/types'

const MAX_RESPONSE_BYTES = 1024 * 1024

function cleanPlayerName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64)
  return cleaned.length > 0 ? cleaned : null
}

function requestJson(
  resolved: ResolvedHost,
  port: number,
  hostHeader: string,
  path: string,
  timeoutMs: number
): Promise<{ json: unknown; rttMs: number }> {
  return new Promise((resolve, reject) => {
    const startedAt = performance.now()
    let settled = false
    const finish = (error: StatusProbeError | null, json?: unknown): void => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve({ json, rttMs: Math.max(0, Math.round(performance.now() - startedAt)) })
    }

    const request = http.request(
      {
        hostname: resolved.address,
        family: resolved.family,
        port,
        path,
        method: 'GET',
        agent: false,
        headers: {
          Host: hostHeader,
          Accept: 'application/json',
          'User-Agent': 'BeerenbandeGamingHub/1.0 (+FiveM-Status)',
          Connection: 'close'
        }
      },
      (response) => {
        const status = response.statusCode ?? 0
        if (status < 200 || status >= 300) {
          response.resume()
          finish(new StatusProbeError('unavailable', `FiveM-Endpunkt ${path} antwortete mit HTTP ${status}.`))
          return
        }
        const chunks: Buffer[] = []
        let total = 0
        response.on('data', (chunk: Buffer) => {
          total += chunk.length
          if (total > MAX_RESPONSE_BYTES) {
            request.destroy()
            finish(new StatusProbeError('unavailable', 'FiveM-Antwort ist zu groß.'))
            return
          }
          chunks.push(chunk)
        })
        response.on('end', () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8')
            finish(null, JSON.parse(text) as unknown)
          } catch {
            finish(new StatusProbeError('unavailable', `FiveM-Endpunkt ${path} lieferte kein gültiges JSON.`))
          }
        })
        response.on('error', (error) => finish(mapNetworkError(error)))
      }
    )

    request.setTimeout(timeoutMs, () => {
      request.destroy()
      finish(new StatusProbeError('unavailable', 'Zeitüberschreitung bei der FiveM-Statusabfrage.', 'ETIMEDOUT'))
    })
    request.on('error', (error) => {
      finish(mapNetworkError(error))
    })
    request.end()
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value)
  return null
}

/**
 * Queries a FiveM server via its public HTTP endpoints:
 * /info.json (availability), /dynamic.json (clients + slots) and optionally /players.json.
 */
export async function queryFiveMStatus(host: string, port: number, options: ProbeOptions = {}): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 4500
  const includePlayers = options.includePlayers !== false
  const resolved = await probeResolveHost(host, Math.min(timeoutMs, 4000))
  const hostHeader = `${formatHost(host)}:${port}`

  let info: unknown
  let infoRtt = 0
  try {
    const result = await requestJson(resolved, port, hostHeader, '/info.json', timeoutMs)
    info = result.json
    infoRtt = result.rttMs
  } catch (error) {
    throw mapNetworkError(error)
  }
  if (!isRecord(info)) {
    throw new StatusProbeError('unavailable', 'FiveM-info.json hat ein unerwartetes Format.')
  }
  const infoRecord = info as Record<string, unknown>
  const serverLabel =
    (typeof infoRecord.server === 'string' && infoRecord.server) ||
    (isRecord(infoRecord.vars) && typeof infoRecord.vars.sv_projectName === 'string' ? (infoRecord.vars.sv_projectName as string) : null) ||
    null

  let players: number | null = null
  let maxPlayers: number | null = null
  let hostname: string | null = null

  try {
    const dynamic = await requestJson(resolved, port, hostHeader, '/dynamic.json', timeoutMs)
    if (isRecord(dynamic.json)) {
      const record = dynamic.json as Record<string, unknown>
      players = readCount(record.clients)
      maxPlayers = readCount(record.sv_maxclients)
      if (typeof record.hostname === 'string') hostname = record.hostname
    }
  } catch {
    // info.json already proved the server is online. Player counts stay null if dynamic.json is unavailable.
  }

  let playerNames: string[] | null = null
  if (includePlayers) {
    if (players === 0) {
      playerNames = []
    } else if (players !== null && players > 0) {
      try {
        const list = await requestJson(resolved, port, hostHeader, '/players.json', Math.min(timeoutMs, 1800))
        if (Array.isArray(list.json)) {
          playerNames = list.json
            .map((entry) => (isRecord(entry) ? cleanPlayerName(entry.name) : null))
            .filter((name): name is string => Boolean(name))
            .slice(0, 128)
        }
      } catch {
        playerNames = null
      }
    }
  }

  return {
    state: 'online',
    players,
    maxPlayers,
    pingMs: infoRtt,
    playerNames,
    detail: hostname || serverLabel || null
  }
}
