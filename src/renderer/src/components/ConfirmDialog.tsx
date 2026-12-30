import { AlertTriangle, HelpCircle } from 'lucide-react'
import { Modal } from './Modal'
import { Spinner } from './ui'
import { cn } from '@/lib/format'

export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel = 'Bestätigen',
  cancelLabel = 'Abbrechen',
  tone = 'primary',
  loading = false,
  onConfirm,
  onCancel
}: {
  open: boolean
  title: string
  text: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'primary' | 'danger'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  const Icon = tone === 'danger' ? AlertTriangle : HelpCircle
  return (
    <Modal
      open={open}
      onClose={onCancel}
      closeDisabled={loading}
      size="sm"
      hideClose
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={cn('btn', tone === 'danger' ? 'btn--danger' : 'btn--primary')}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading && <Spinner size={16} />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-dialog">
        <div className={cn('confirm-dialog__icon', tone === 'danger' && 'is-danger')}>
          <Icon size={24} />
        </div>
        <div>
          <h3 className="confirm-dialog__title">{title}</h3>
          <p className="confirm-dialog__text">{text}</p>
        </div>
      </div>
    </Modal>
  )
}
