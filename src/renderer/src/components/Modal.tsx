import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/format'

interface ModalProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  subtitle?: string
  eyebrow?: string
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
  closeDisabled?: boolean
  hideClose?: boolean
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  eyebrow,
  children,
  footer,
  size = 'md',
  className,
  closeDisabled = false,
  hideClose = false
}: ModalProps): React.JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !closeDisabled) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose, closeDisabled])

  if (!open) return null

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose()
      }}
    >
      <div className={cn('modal', `modal--${size}`, className)} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Dialog'}>
        {(title || !hideClose) && (
          <div className="modal__head">
            <div className="modal__heading">
              {eyebrow && <div className="eyebrow">{eyebrow}</div>}
              {title && <h2 className="modal__title">{title}</h2>}
              {subtitle && <p className="modal__subtitle">{subtitle}</p>}
            </div>
            {!hideClose && (
              <button
                type="button"
                className="icon-btn modal__close"
                onClick={onClose}
                disabled={closeDisabled}
                aria-label="Dialog schließen"
              >
                <X size={18} />
              </button>
            )}
          </div>
        )}
        <div className="modal__body">{children}</div>
        {footer && <div className="modal__footer">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}
