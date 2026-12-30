import type { GameId } from '@shared/types'
import { AppError } from '../errors'
import type { GameAdapter } from './types'
import { minecraftAdapter } from './minecraft'
import { dayzAdapter } from './dayz'
import { rustAdapter } from './rust'
import { arkAdapter } from './ark'
import { fivemAdapter } from './fivem'

/**
 * Game adapter registry. To add another game:
 * 1. add its GameId + GAME_META entry, 2. implement its GameAdapter, 3. register it here.
 */
const ADAPTERS: Record<GameId, GameAdapter> = {
  minecraft: minecraftAdapter,
  dayz: dayzAdapter,
  rust: rustAdapter,
  ark: arkAdapter,
  fivem: fivemAdapter
}

export function getGameAdapter(gameId: GameId): GameAdapter {
  const adapter = ADAPTERS[gameId]
  if (!adapter) throw new AppError('VALIDATION', `Für das Spiel „${gameId}“ ist kein Adapter registriert.`)
  return adapter
}

export function listAdapterIds(): GameId[] {
  return Object.keys(ADAPTERS) as GameId[]
}
