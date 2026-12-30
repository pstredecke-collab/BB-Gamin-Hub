import { AlertTriangle, CircleCheck, CircleX, Info, X } from 'lucide-react'
import { useApp, type ToastKind } from '@/context/AppContext'
import { cn } from '@/lib/format'

const ICONS: Record<ToastKind, typeof Info> = {
  success: CircleCheck,
  error: CircleX,
  info: Info,
  warning: AlertTriangle
}

export function ToastViewport(): React.JSX.Element {
  const { toasts, dismissToast } = useApp()
  return (
    <div className="toast-viewport" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.kind]
        return (
          <div key={toast.id} className={cn('toast', `toast--${toast.kind}`)} role="status">
            <span className="toast__icon">
              <Icon size={18} />
            </span>
            <div className="toast__content">
              <div className="toast__title">{toast.title}</div>
              {toast.message && <div className="toast__message">{toast.message}</div>}
            </div>
            <button type="button" className="toast__close" onClick={() => dismissToast(toast.id)} aria-label="Hinweis schließen">
              <X size={15} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
