import type { GlobalSettings, MaintenanceInput, MaintenanceState, UserPublic } from '@shared/types'
import type { AppDatabase } from '../db/database'
import { getSetting, setSetting } from '../db/schema'

const MAINTENANCE_KEY = 'maintenance'

function emptyMaintenance(): MaintenanceState {
  return { active: false, message: '', startedAt: null, startedBy: null }
}

export class SettingsService {
  constructor(private readonly db: AppDatabase) {}

  getGlobal(): GlobalSettings {
    return { discordUrl: getSetting(this.db, 'discordUrl') ?? '' }
  }

  updateGlobal(input: GlobalSettings): GlobalSettings {
    const discordUrl = input.discordUrl.trim()
    this.db.write(() => {
      setSetting(this.db, 'discordUrl', discordUrl)
    })
    return this.getGlobal()
  }

  getMaintenance(): MaintenanceState {
    const raw = getSetting(this.db, MAINTENANCE_KEY)
    if (!raw) return emptyMaintenance()
    try {
      const parsed = JSON.parse(raw) as Partial<MaintenanceState>
      return {
        active: parsed.active === true,
        message: typeof parsed.message === 'string' ? parsed.message : '',
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
        startedBy: typeof parsed.startedBy === 'string' ? parsed.startedBy : null
      }
    } catch {
      return emptyMaintenance()
    }
  }

  setMaintenance(input: MaintenanceInput, actor: UserPublic): MaintenanceState {
    const current = this.getMaintenance()
    const now = new Date().toISOString()
    const next: MaintenanceState = input.active
      ? {
          active: true,
          message: (input.message ?? '').trim(),
          startedAt: current.active ? (current.startedAt ?? now) : now,
          startedBy: current.active ? current.startedBy : actor.displayName
        }
      : emptyMaintenance()
    this.db.write(() => {
      setSetting(this.db, MAINTENANCE_KEY, JSON.stringify(next))
    })
    return next
  }
}
