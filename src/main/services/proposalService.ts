import type { GameId, ProposalInput, ProposalStatus, ServerProposal, UserPublic } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { AppError } from '../errors'
import { normalizeHost } from '../utils/network'
import type { GameService } from './gameService'

interface ProposalRow {
  id: number
  game_id: GameId
  name: string
  host: string
  port: number
  query_port: number
  description: string
  game_mode: string
  status: string
  author_id: number | null
  author_display_name: string
  author_username: string
  author_avatar: string | null
  accepted_server_id: number | null
  accepted_by_name: string | null
  accepted_at: string | null
  created_at: string
  updated_at: string
  vote_count: number
  has_voted: number
}

const PROPOSAL_SELECT = `
  SELECT
    p.id AS id,
    p.game_id AS game_id,
    p.name AS name,
    p.host AS host,
    p.port AS port,
    p.query_port AS query_port,
    p.description AS description,
    p.game_mode AS game_mode,
    p.status AS status,
    p.author_id AS author_id,
    COALESCE(u.display_name, p.author_name) AS author_display_name,
    COALESCE(u.username, '') AS author_username,
    u.avatar AS author_avatar,
    p.accepted_server_id AS accepted_server_id,
    p.accepted_by_name AS accepted_by_name,
    p.accepted_at AS accepted_at,
    p.created_at AS created_at,
    p.updated_at AS updated_at,
    (SELECT COUNT(*) FROM proposal_votes v WHERE v.proposal_id = p.id) AS vote_count,
    EXISTS(SELECT 1 FROM proposal_votes v WHERE v.proposal_id = p.id AND v.user_id = ?) AS has_voted
  FROM server_proposals p
  LEFT JOIN users u ON u.id = p.author_id
`

function mapProposalRow(row: ProposalRow): ServerProposal {
  const status: ProposalStatus = row.status === 'accepted' ? 'accepted' : 'open'
  return {
    id: Number(row.id),
    gameId: row.game_id,
    name: row.name,
    host: row.host,
    port: Number(row.port),
    queryPort: Number(row.query_port),
    description: row.description,
    gameMode: row.game_mode,
    status,
    authorId: row.author_id === null ? null : Number(row.author_id),
    authorName: row.author_display_name,
    authorUsername: row.author_username,
    authorAvatar: row.author_avatar,
    voteCount: Number(row.vote_count),
    hasVoted: Boolean(row.has_voted),
    acceptedServerId: row.accepted_server_id === null ? null : Number(row.accepted_server_id),
    acceptedByName: row.accepted_by_name,
    acceptedAt: row.accepted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

/**
 * Community server proposals: every member can submit one, every member has one
 * vote per open proposal, administrators accept proposals as real servers.
 */
export class ProposalService {
  constructor(
    private readonly db: AppDatabase,
    private readonly games: GameService
  ) {}

  listForUser(userId: number): ServerProposal[] {
    const proposals = this.db.all<ProposalRow>(PROPOSAL_SELECT, [userId]).map(mapProposalRow)
    return proposals.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'open' ? -1 : 1
      if (a.status === 'open') {
        if (a.voteCount !== b.voteCount) return b.voteCount - a.voteCount
        return a.createdAt.localeCompare(b.createdAt) || a.id - b.id
      }
      return (b.acceptedAt ?? '').localeCompare(a.acceptedAt ?? '') || b.id - a.id
    })
  }

  getForUser(userId: number, id: number): ServerProposal {
    const row = this.db.get<ProposalRow>(`${PROPOSAL_SELECT} WHERE p.id = ?`, [userId, id])
    if (!row) throw new AppError('NOT_FOUND', 'Vorschlag wurde nicht gefunden.')
    return mapProposalRow(row)
  }

  create(author: UserPublic, input: ProposalInput): ServerProposal {
    const host = normalizeHost(input.host)
    this.games.assertEnabled(input.gameId)

    const existingServer = this.db.get<{ id: number }>(
      'SELECT id FROM servers WHERE game_id = ? AND host = ? AND port = ?',
      [input.gameId, host, input.port]
    )
    if (existingServer) {
      throw new AppError('CONFLICT', 'Für dieses Spiel gibt es bereits einen Server mit dieser Adresse und diesem Port.')
    }
    const existingProposal = this.db.get<{ id: number }>(
      "SELECT id FROM server_proposals WHERE status = 'open' AND game_id = ? AND host = ? AND port = ?",
      [input.gameId, host, input.port]
    )
    if (existingProposal) {
      throw new AppError('CONFLICT', 'Zu dieser Adresse gibt es bereits einen offenen Vorschlag. Stimme dort ab, statt einen neuen anzulegen.')
    }

    const now = new Date().toISOString()
    let id = 0
    this.db.write(() => {
      const result = this.db.run(
        `INSERT INTO server_proposals
          (game_id, name, host, port, query_port, description, game_mode, status, author_id, author_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
        [
          input.gameId,
          input.name.trim(),
          host,
          input.port,
          input.queryPort,
          input.description.trim(),
          input.gameMode.trim(),
          author.id,
          author.displayName,
          now,
          now
        ]
      )
      id = result.lastInsertRowid
    })
    return this.getForUser(author.id, id)
  }

  setVote(actor: UserPublic, proposalId: number, vote: boolean): ServerProposal {
    const existing = this.getForUser(actor.id, proposalId)
    if (existing.status !== 'open') {
      throw new AppError('CONFLICT', 'Über diesen Vorschlag wurde bereits entschieden. Die Abstimmung ist geschlossen.')
    }
    this.db.write(() => {
      if (vote) {
        this.db.run('INSERT OR IGNORE INTO proposal_votes (proposal_id, user_id, created_at) VALUES (?, ?, ?)', [
          proposalId,
          actor.id,
          new Date().toISOString()
        ])
      } else {
        this.db.run('DELETE FROM proposal_votes WHERE proposal_id = ? AND user_id = ?', [proposalId, actor.id])
      }
    })
    return this.getForUser(actor.id, proposalId)
  }

  markAccepted(proposalId: number, actor: UserPublic, serverId: number): ServerProposal {
    const existing = this.db.get<{ id: number; status: string }>('SELECT id, status FROM server_proposals WHERE id = ?', [proposalId])
    if (!existing) throw new AppError('NOT_FOUND', 'Vorschlag wurde nicht gefunden.')
    if (existing.status !== 'open') {
      throw new AppError('CONFLICT', 'Dieser Vorschlag wurde bereits als Server aufgenommen.')
    }
    const now = new Date().toISOString()
    this.db.write(() => {
      this.db.run(
        `UPDATE server_proposals
         SET status = 'accepted', accepted_server_id = ?, accepted_by_name = ?, accepted_at = ?, updated_at = ?
         WHERE id = ? AND status = 'open'`,
        [serverId, actor.displayName, now, now, proposalId]
      )
    })
    return this.getForUser(actor.id, proposalId)
  }

  delete(id: number, actor: UserPublic): void {
    const row = this.db.get<{ id: number; author_id: number | null; status: string }>(
      'SELECT id, author_id, status FROM server_proposals WHERE id = ?',
      [id]
    )
    if (!row) throw new AppError('NOT_FOUND', 'Vorschlag wurde nicht gefunden.')
    const isOwner = row.author_id !== null && Number(row.author_id) === actor.id
    if (actor.role !== 'admin') {
      if (!isOwner) throw new AppError('FORBIDDEN', 'Du kannst nur eigene Vorschläge zurückziehen.')
      if (row.status === 'accepted') {
        throw new AppError('CONFLICT', 'Aufgenommene Vorschläge können nur Administratoren entfernen.')
      }
    }
    this.db.write(() => {
      this.db.run('DELETE FROM server_proposals WHERE id = ?', [id])
    })
  }
}
