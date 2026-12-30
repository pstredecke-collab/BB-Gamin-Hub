import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { domainToASCII } from 'node:url'
import { AppError } from '../errors'

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * Validates and normalizes a server host. Accepts IPv4, IPv6 and DNS hostnames.
 * Rejects anything that could break out of a URL or command argument.
 */
export function normalizeHost(input: string): string {
  if (typeof input !== 'string') throw new AppError('VALIDATION', 'Ungültige Serveradresse.')
  let host = input.trim().toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (!host || host.length > 253) throw new AppError('VALIDATION', 'Ungültige Serveradresse.')
  if (isIP(host)) return host

  // Convert internationalized domain names to punycode before validating.
  const ascii = domainToASCII(host.replace(/\.$/, ''))
  if (!ascii || ascii.length > 253) throw new AppError('VALIDATION', 'Ungültige Serveradresse.')
  const labels = ascii.split('.')
  if (labels.some((label) => !LABEL_RE.test(label))) {
    throw new AppError(
      'VALIDATION',
      'Ungültige Serveradresse. Erlaubt sind IP-Adressen oder Hostnamen ohne Protokoll, Pfad oder Leerzeichen.'
    )
  }
  if (labels.every((label) => /^\d+$/.test(label))) {
    throw new AppError('VALIDATION', 'Ungültige IP-Adresse.')
  }
  return ascii
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

/** Formats host for "host:port" strings (brackets IPv6). */
export function formatHost(host: string): string {
  return isIP(host) === 6 ? `[${host}]` : host
}

export function formatAddress(host: string, port: number): string {
  return `${formatHost(host)}:${port}`
}

export interface ResolvedHost {
  address: string
  family: 4 | 6
}

/** Resolves a hostname with a hard timeout. IP literals resolve instantly. */
export async function resolveHost(host: string, timeoutMs = 5000): Promise<ResolvedHost> {
  const version = isIP(host)
  if (version === 4) return { address: host, family: 4 }
  if (version === 6) return { address: host, family: 6 }

  let timer: NodeJS.Timeout | undefined
  try {
    const result = await Promise.race([
      lookup(host, { verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('DNS-Auflösung hat zu lange gedauert.') as NodeJS.ErrnoException
          error.code = 'ETIMEDOUT'
          reject(error)
        }, timeoutMs)
      })
    ])
    return { address: result.address, family: result.family === 6 ? 6 : 4 }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Optional SRV lookup for Minecraft Java when the default port is used. */
export async function resolveMinecraftSrv(host: string): Promise<{ host: string; port: number } | null> {
  if (isIP(host)) return null
  try {
    const { resolveSrv } = await import('node:dns/promises')
    const records = await Promise.race([
      resolveSrv(`_minecraft._tcp.${host}`),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 2500))
    ])
    if (!Array.isArray(records) || records.length === 0) return null
    const best = [...records].sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0]
    if (!best || !isValidPort(best.port)) return null
    return { host: normalizeHost(best.name), port: best.port }
  } catch {
    return null
  }
}

export function isSafeExternalUri(uri: string): boolean {
  try {
    const parsed = new URL(uri)
    if (parsed.protocol === 'steam:') return true
    if (parsed.protocol === 'fivem:') return /^fivem:\/\/connect\//i.test(uri)
    if (parsed.protocol === 'minecraft:') return true
    if (parsed.protocol === 'https:') return true
    return false
  } catch {
    return false
  }
}

export function isSafeHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}
