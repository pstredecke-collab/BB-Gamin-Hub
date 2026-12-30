/**
 * Central Beerenbande community service (`npm run community:server`).
 *
 * One shared SQLite database for accounts, chat, servers, proposals, news,
 * maintenance and presence. Launchers connect over HTTP + SSE; the service
 * address is configured once in the launcher (or via BB_COMMUNITY_URL).
 *
 * Environment variables:
 *   COMMUNITY_PORT      port (default 5190)
 *   COMMUNITY_HOST      bind address (default 127.0.0.1; use 0.0.0.0 behind a reverse proxy)
 *   COMMUNITY_DATA_DIR  data directory (default .dev/community-data)
 *
 * CLI: `--fresh` resets the community database (all community data is deleted).
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startCommunityServer } from '../src/main/community/communityServer'
import { initializeDatabase } from '../src/main/db/schema'

const ROOT = process.cwd()
const PORT = Number(process.env.COMMUNITY_PORT ?? 5190)
const HOST = process.env.COMMUNITY_HOST ?? '127.0.0.1'
const DATA_DIR = process.env.COMMUNITY_DATA_DIR ? resolve(process.env.COMMUNITY_DATA_DIR) : join(ROOT, '.dev', 'community-data')
const DB_PATH = join(DATA_DIR, 'community.sqlite')
const APP_VERSION = '1.2.1'

if (process.argv.includes('--fresh')) {
  rmSync(DATA_DIR, { recursive: true, force: true })
  console.log('[community] Community-Datenbank wurde zurückgesetzt.')
}
mkdirSync(DATA_DIR, { recursive: true })

const db = await initializeDatabase({
  filePath: DB_PATH,
  wasmPath: resolve(ROOT, 'node_modules/sql.js/dist/sql-wasm.wasm')
})

const running = await startCommunityServer({
  db,
  appVersion: APP_VERSION,
  host: HOST,
  port: PORT
})

console.log(`[community] Beerenbande Community-Dienst läuft auf ${running.url}`)
console.log(`[community] Datenbank: ${DB_PATH}`)
console.log(`[community] Diese Adresse im Launcher als Community-Dienst eintragen: ${running.url}`)

let shuttingDown = false
async function shutdown(): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  try {
    await running.close()
  } catch {
    // ignore
  }
  try {
    db.close()
  } catch {
    // ignore
  }
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
