import type { GameId } from '@shared/types'
import minecraftArt from '@/assets/artwork/minecraft.webp'
import dayzArt from '@/assets/artwork/dayz.webp'
import rustArt from '@/assets/artwork/rust.webp'
import arkArt from '@/assets/artwork/ark.webp'
import fivemArt from '@/assets/artwork/fivem.webp'

export const GAME_ART: Record<GameId, string> = {
  minecraft: minecraftArt,
  dayz: dayzArt,
  rust: rustArt,
  ark: arkArt,
  fivem: fivemArt
}

export const GAME_CODE: Record<GameId, string> = {
  minecraft: 'MC',
  dayz: 'DZ',
  rust: 'RU',
  ark: 'AR',
  fivem: 'FV'
}

export const GAME_FALLBACK_ACCENT: Record<GameId, string> = {
  minecraft: '#5fd67a',
  dayz: '#e0604a',
  rust: '#e39a4c',
  ark: '#9d7bf5',
  fivem: '#f0a33e'
}
