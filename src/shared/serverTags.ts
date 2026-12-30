export const SERVER_TAG_IDS = [
  'deutsch',
  'einsteigerfreundlich',
  'roleplay',
  'pvp',
  'vanilla',
  'modded',
  'whitelist',
  'events'
] as const

export type ServerTagId = (typeof SERVER_TAG_IDS)[number]

export interface ServerTagMeta {
  id: ServerTagId
  label: string
  hint: string
}

export const SERVER_TAGS: readonly ServerTagMeta[] = [
  { id: 'deutsch', label: 'Deutschsprachig', hint: 'Der Server wird überwiegend auf Deutsch gespielt.' },
  { id: 'einsteigerfreundlich', label: 'Einsteigerfreundlich', hint: 'Neue Spieler bekommen Hilfe und einen leichten Start.' },
  { id: 'roleplay', label: 'Roleplay', hint: 'Rollenspiel mit Regeln und eigener Welt.' },
  { id: 'pvp', label: 'PvP', hint: 'Kämpfe zwischen Spielern sind erlaubt oder im Fokus.' },
  { id: 'vanilla', label: 'Vanilla', hint: 'Nahe am unveränderten Spiel ohne große Mods.' },
  { id: 'modded', label: 'Modded', hint: 'Mit Mods, Plugins oder Erweiterungen.' },
  { id: 'whitelist', label: 'Whitelist', hint: 'Zugang nur nach Bewerbung oder Freischaltung.' },
  { id: 'events', label: 'Events', hint: 'Regelmäßige gemeinsame Events auf dem Server.' }
]

export const SERVER_TAG_LIMIT = 4

const TAG_ID_SET = new Set<string>(SERVER_TAG_IDS)

export function isServerTagId(value: unknown): value is ServerTagId {
  return typeof value === 'string' && TAG_ID_SET.has(value)
}

/** Keeps only known tags, removes duplicates and preserves the canonical order. */
export function normalizeServerTags(value: unknown): ServerTagId[] {
  if (!Array.isArray(value)) return []
  const selected = new Set<string>(value.filter(isServerTagId))
  return SERVER_TAG_IDS.filter((id) => selected.has(id)).slice(0, SERVER_TAG_LIMIT)
}

export function serverTagLabel(id: ServerTagId): string {
  return SERVER_TAGS.find((tag) => tag.id === id)?.label ?? id
}
