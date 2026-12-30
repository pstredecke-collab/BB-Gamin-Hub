export const SERVER_CONDITIONS = ['normal', 'maintenance', 'building', 'beta', 'full', 'paused'] as const
export type ServerCondition = (typeof SERVER_CONDITIONS)[number]

export type ServerConditionTone = 'default' | 'success' | 'warning' | 'danger' | 'muted' | 'violet' | 'info' | 'accent'

export interface ServerConditionMeta {
  id: ServerCondition
  label: string
  description: string
  tone: ServerConditionTone
  /** True when joining is blocked while this status is set. */
  blocksConnect: boolean
  /** Message shown when someone tries to join a blocked server. */
  blockedMessage: string | null
}

export const SERVER_CONDITION_NOTE_MAX = 100

/**
 * Owner/admin controlled server status. It is shown next to the real live status
 * (online/offline) and can temporarily block joining (for example during maintenance).
 */
export const SERVER_CONDITION_META: Record<ServerCondition, ServerConditionMeta> = {
  normal: {
    id: 'normal',
    label: 'Normalbetrieb',
    description: 'Kein besonderer Hinweis. Der Server läuft im normalen Betrieb.',
    tone: 'default',
    blocksConnect: false,
    blockedMessage: null
  },
  maintenance: {
    id: 'maintenance',
    label: 'Wartung',
    description: 'Der Server ist wegen Wartung vorübergehend nicht erreichbar.',
    tone: 'warning',
    blocksConnect: true,
    blockedMessage: 'Dieser Server ist gerade in Wartung. Verbindungen sind vorübergehend gesperrt.'
  },
  building: {
    id: 'building',
    label: 'Im Aufbau',
    description: 'Der Server befindet sich noch im Aufbau. Beitritt ist noch nicht möglich.',
    tone: 'info',
    blocksConnect: true,
    blockedMessage: 'Dieser Server ist noch im Aufbau. Verbindungen sind noch nicht möglich.'
  },
  beta: {
    id: 'beta',
    label: 'Testphase',
    description: 'Der Server befindet sich in der Testphase. Beitritt ist möglich, Fehler können vorkommen.',
    tone: 'violet',
    blocksConnect: false,
    blockedMessage: null
  },
  full: {
    id: 'full',
    label: 'Voll',
    description: 'Der Server ist derzeit voll. Es sind keine Plätze frei.',
    tone: 'danger',
    blocksConnect: true,
    blockedMessage: 'Dieser Server ist derzeit voll. Verbindungen sind vorübergehend gesperrt.'
  },
  paused: {
    id: 'paused',
    label: 'Pausiert',
    description: 'Der Server ist vorübergehend pausiert. Verbindungen sind gesperrt.',
    tone: 'muted',
    blocksConnect: true,
    blockedMessage: 'Dieser Server ist vorübergehend pausiert. Verbindungen sind gesperrt.'
  }
}

export function normalizeServerCondition(value: unknown): ServerCondition {
  return typeof value === 'string' && (SERVER_CONDITIONS as readonly string[]).includes(value)
    ? (value as ServerCondition)
    : 'normal'
}
