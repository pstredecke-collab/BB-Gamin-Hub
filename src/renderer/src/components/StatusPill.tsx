import type { ServerWithStatus } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { getStatusView } from '@/lib/format'
import { Badge } from './ui'

export function StatusPill({
  server,
  gameEnabled,
  className
}: {
  server: ServerWithStatus
  gameEnabled: boolean
  className?: string
}): React.JSX.Element {
  const { maintenance } = useApp()
  const view = getStatusView(server, gameEnabled, maintenance.active)
  return (
    <Badge tone={view.tone} dot pulse={view.key === 'online'} className={className}>
      {view.label}
    </Badge>
  )
}
