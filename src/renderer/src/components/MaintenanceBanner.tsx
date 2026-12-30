import { Wrench } from 'lucide-react'
import { DEFAULT_MAINTENANCE_MESSAGE } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { cn, formatDateTime } from '@/lib/format'

export function MaintenanceBanner({ variant = 'shell' }: { variant?: 'shell' | 'auth' }): React.JSX.Element | null {
  const { maintenance } = useApp()
  if (!maintenance.active) return null
  const message = maintenance.message.trim() || DEFAULT_MAINTENANCE_MESSAGE
  return (
    <div className={cn('maintenance-bar', variant === 'auth' && 'maintenance-bar--auth')} role="status" aria-live="polite">
      <span className="maintenance-bar__icon" aria-hidden="true">
        <Wrench size={18} />
      </span>
      <div className="maintenance-bar__content">
        <strong>Wartungsarbeiten laufen</strong>
        <span>{message}</span>
        <small>
          {maintenance.startedBy ? `Gestartet von ${maintenance.startedBy}` : 'Wartungsmodus aktiv'}
          {maintenance.startedAt ? ` · seit ${formatDateTime(maintenance.startedAt)}` : ''}
        </small>
      </div>
    </div>
  )
}
