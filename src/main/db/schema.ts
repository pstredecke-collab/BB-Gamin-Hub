import { GAME_META, GAME_ORDER } from '@shared/games'
import { AppDatabase } from './database'

interface Migration {
  version: number
  sql: string
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
        avatar TEXT,
        preferences TEXT NOT NULL DEFAULT '{}',
        disabled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE games (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        description TEXT NOT NULL,
        default_port INTEGER NOT NULL,
        default_query_port INTEGER NOT NULL,
        launch_path TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE servers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id TEXT NOT NULL REFERENCES games(id),
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        query_port INTEGER NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        game_mode TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_servers_game ON servers(game_id);

      CREATE TABLE favorites (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, server_id)
      );

      CREATE TABLE recent_connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
        server_name TEXT NOT NULL,
        game_id TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        connected_at TEXT NOT NULL,
        success INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX idx_recent_user ON recent_connections(user_id, connected_at DESC);

      CREATE TABLE news_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK (type IN ('news', 'announcement', 'maintenance', 'event')),
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        image_url TEXT,
        event_start TEXT,
        event_end TEXT,
        location TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        published INTEGER NOT NULL DEFAULT 1,
        author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        author_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_news_published ON news_posts(published, created_at DESC);

      CREATE TABLE announcements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'maintenance', 'update')),
        active INTEGER NOT NULL DEFAULT 1,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `
  },
  {
    version: 2,
    sql: `
      CREATE TABLE chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        author_name TEXT NOT NULL,
        author_role TEXT NOT NULL DEFAULT 'member' CHECK (author_role IN ('admin', 'member')),
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `
  },
  {
    version: 3,
    sql: `
      CREATE TABLE server_proposals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id TEXT NOT NULL REFERENCES games(id),
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        query_port INTEGER NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        game_mode TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted')),
        author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        author_name TEXT NOT NULL,
        accepted_server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
        accepted_by_name TEXT,
        accepted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_proposals_status ON server_proposals(status, created_at);
      CREATE INDEX idx_proposals_game ON server_proposals(game_id);

      CREATE TABLE proposal_votes (
        proposal_id INTEGER NOT NULL REFERENCES server_proposals(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (proposal_id, user_id)
      );
    `
  },
  {
    version: 4,
    sql: `
      ALTER TABLE servers ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX idx_servers_owner ON servers(owner_id);
    `
  },
  {
    version: 5,
    sql: `
      ALTER TABLE servers ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';

      CREATE TABLE server_recommendations (
        server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (server_id, user_id)
      );
      CREATE INDEX idx_server_recommendations_user ON server_recommendations(user_id);

      CREATE TABLE presence_state (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
        connected_at TEXT,
        looking_for_group INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
    `
  },
  {
    version: 6,
    sql: `
      ALTER TABLE servers ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved';
      CREATE INDEX idx_servers_review_status ON servers(review_status);

      CREATE TABLE direct_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      CREATE INDEX idx_dm_pair ON direct_messages(sender_id, recipient_id, id);
      CREATE INDEX idx_dm_recipient ON direct_messages(recipient_id, read_at, id);

      CREATE TABLE push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_push_user ON push_subscriptions(user_id);
    `
  },
  {
    version: 7,
    sql: `
      ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;
      -- The first account ever created is the owner and creator of the app.
      UPDATE users SET is_owner = 1 WHERE id = (SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1);
      CREATE UNIQUE INDEX idx_users_owner ON users(is_owner) WHERE is_owner = 1;
    `
  },
  {
    version: 8,
    sql: `
      ALTER TABLE servers ADD COLUMN condition TEXT NOT NULL DEFAULT 'normal';
      ALTER TABLE servers ADD COLUMN condition_note TEXT NOT NULL DEFAULT '';
    `
  },
  {
    version: 9,
    sql: `
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'moderator', 'member')),
        avatar TEXT,
        preferences TEXT NOT NULL DEFAULT '{}',
        disabled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        is_owner INTEGER NOT NULL DEFAULT 0,
        chat_timeout_until TEXT,
        chat_timeout_reason TEXT NOT NULL DEFAULT '',
        chat_timeout_by TEXT NOT NULL DEFAULT '',
        chat_banned INTEGER NOT NULL DEFAULT 0,
        chat_ban_reason TEXT NOT NULL DEFAULT '',
        chat_ban_by TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO users_new (id, username, display_name, password_hash, password_salt, role, avatar, preferences, disabled, created_at, updated_at, is_owner)
        SELECT id, username, display_name, password_hash, password_salt, role, avatar, preferences, disabled, created_at, updated_at, is_owner FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      CREATE UNIQUE INDEX idx_users_owner ON users(is_owner) WHERE is_owner = 1;

      CREATE TABLE chat_messages_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        author_name TEXT NOT NULL,
        author_role TEXT NOT NULL DEFAULT 'member' CHECK (author_role IN ('admin', 'moderator', 'member')),
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO chat_messages_new (id, user_id, author_name, author_role, body, created_at)
        SELECT id, user_id, author_name, author_role, body, created_at FROM chat_messages;
      DROP TABLE chat_messages;
      ALTER TABLE chat_messages_new RENAME TO chat_messages;
    `
  },
  {
    version: 10,
    sql: `
      ALTER TABLE servers ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'open' CHECK (access_mode IN ('open', 'whitelist', 'password'));
      ALTER TABLE servers ADD COLUMN access_note TEXT NOT NULL DEFAULT '';

      CREATE TABLE server_access_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        decided_at TEXT,
        decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        decided_by_name TEXT,
        UNIQUE (server_id, user_id)
      );
      CREATE INDEX idx_server_access_requests_server ON server_access_requests(server_id, status);
      CREATE INDEX idx_server_access_requests_user ON server_access_requests(user_id);

      CREATE TABLE voice_rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        owner_name TEXT NOT NULL,
        is_public INTEGER NOT NULL DEFAULT 1,
        password_hash TEXT,
        password_salt TEXT,
        max_participants INTEGER NOT NULL DEFAULT 8,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `
  }
]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

export function migrateDatabase(db: AppDatabase): void {
  const row = db.get<{ user_version: number }>('PRAGMA user_version')
  let version = row ? Number(row.user_version) : 0
  for (const migration of MIGRATIONS) {
    if (migration.version <= version) continue
    // Rebuilding a table that other tables reference requires foreign keys off
    // while the old table is dropped and the new one is renamed.
    const rebuildsReferencedTables = migration.version === 9
    if (rebuildsReferencedTables) db.exec('PRAGMA foreign_keys = OFF;')
    try {
      db.write(() => {
        db.exec(migration.sql)
        db.exec(`PRAGMA user_version = ${migration.version}`)
      })
    } finally {
      if (rebuildsReferencedTables) db.exec('PRAGMA foreign_keys = ON;')
    }
    version = migration.version
  }
}

export function getSetting(db: AppDatabase, key: string): string | null {
  const row = db.get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key])
  return row ? row.value : null
}

export function setSetting(db: AppDatabase, key: string, value: string): void {
  db.run(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value]
  )
}

/** Seeds the five games, default settings and a single system welcome post. */
export function seedDatabase(db: AppDatabase, now = new Date().toISOString()): void {
  db.write(() => {
    for (const gameId of GAME_ORDER) {
      const meta = GAME_META[gameId]
      db.run(
        `INSERT OR IGNORE INTO games
          (id, enabled, description, default_port, default_query_port, launch_path, updated_at)
         VALUES (?, 1, ?, ?, ?, NULL, ?)`,
        [meta.id, meta.description, meta.defaultPort, meta.defaultQueryPort, now]
      )
    }

    if (getSetting(db, 'discordUrl') === null) {
      setSetting(db, 'discordUrl', '')
    }

    if (getSetting(db, 'seed_welcome_v1') === null) {
      const existing = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM news_posts')
      if (!existing || Number(existing.count) === 0) {
        db.run(
          `INSERT INTO news_posts
            (type, title, summary, body, image_url, event_start, event_end, location, pinned, published, author_id, author_name, created_at, updated_at)
           VALUES ('news', ?, ?, ?, NULL, NULL, NULL, NULL, 1, 1, NULL, ?, ?, ?)`,
          [
            'Willkommen im BEERENBANDE GAMING HUB',
            'Alle Gameserver der Beerenbande an einem Ort – mit Live-Status, Favoriten und One-Click-Connect.',
            [
              'Schön, dass du da bist! Der BEERENBANDE GAMING HUB ist euer zentraler Launcher für Minecraft, DayZ, Rust, ARK und FiveM.',
              '',
              'So startest du:',
              '1. Admins legen unter „Admin → Server“ die Gameserver der Community an. Es werden keine Serverdaten erfunden – angezeigt wird nur, was ihr selbst eintragt.',
              '2. Der Live-Status wird direkt vom jeweiligen Server abgefragt (Minecraft Server List Ping, Steam A2S oder FiveM HTTP). Ist ein Server nicht erreichbar oder beantwortet er die Abfrage nicht, steht dort ausdrücklich „Status nicht verfügbar“.',
              '3. Mit einem Klick auf „Verbinden“ wird die Adresse geprüft und das passende Spiel über den jeweiligen Verbindungsweg gestartet.',
              '4. Unter „News & Events“ findet ihr Ankündigungen, Wartungshinweise und Community-Termine.',
              '',
              'Viel Spaß und gutes Spiel! Eure Beerenbande.'
            ].join('\n'),
            'BEERENBANDE System',
            now,
            now
          ]
        )
      }
      setSetting(db, 'seed_welcome_v1', now)
    }
  })
}

export async function initializeDatabase(options: {
  filePath?: string | null
  wasmPath?: string
}): Promise<AppDatabase> {
  const db = await AppDatabase.open(options)
  migrateDatabase(db)
  seedDatabase(db)
  return db
}
