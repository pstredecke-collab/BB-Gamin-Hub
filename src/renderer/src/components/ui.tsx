import type { CSSProperties, ReactNode } from 'react'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import type { GameId } from '@shared/types'
import logo from '@/assets/logo-256.png'
import { GAME_ART, GAME_CODE, GAME_FALLBACK_ACCENT } from '@/lib/gameVisuals'
import { cn, initials } from '@/lib/format'

export function Logo({ size = 48, className }: { size?: number; className?: string }): React.JSX.Element {
  return (
    <img
      src={logo}
      width={size}
      height={size}
      alt="BEERENBANDE Logo"
      className={cn('logo-img', className)}
      draggable={false}
    />
  )
}

export function Spinner({ size = 18, className }: { size?: number; className?: string }): React.JSX.Element {
  return <LoaderCircle size={size} className={cn('spin', className)} aria-hidden="true" />
}

export type BadgeTone = 'default' | 'success' | 'danger' | 'warning' | 'muted' | 'violet' | 'info' | 'accent'

export function Badge({
  tone = 'default',
  children,
  dot = false,
  pulse = false,
  className
}: {
  tone?: BadgeTone
  children: ReactNode
  dot?: boolean
  pulse?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <span className={cn('badge', `badge--${tone}`, className)}>
      {dot && <span className={cn('badge__dot', pulse && 'is-pulsing')} />}
      {children}
    </span>
  )
}

export function Toggle({
  checked,
  onChange,
  disabled = false,
  label
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cn('toggle', checked && 'is-on')}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle__thumb" />
    </button>
  )
}

export function Avatar({
  name,
  src,
  size = 40,
  className
}: {
  name: string
  src?: string | null
  size?: number
  className?: string
}): React.JSX.Element {
  if (src) {
    return (
      <img
        src={src}
        alt={`Profilbild von ${name}`}
        className={cn('avatar', className)}
        style={{ width: size, height: size }}
        draggable={false}
      />
    )
  }
  return (
    <span
      className={cn('avatar avatar--initials', className)}
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.36)) }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}

export function GameTile({
  gameId,
  accent,
  size = 'md',
  className,
  muted = false
}: {
  gameId: GameId
  accent?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
  muted?: boolean
}): React.JSX.Element {
  const style = { '--tile-accent': accent ?? GAME_FALLBACK_ACCENT[gameId] } as CSSProperties
  return (
    <span className={cn('game-tile', `game-tile--${size}`, muted && 'is-muted', className)} style={style} aria-hidden="true">
      <img src={GAME_ART[gameId]} alt="" draggable={false} />
      <span className="game-tile__code">{GAME_CODE[gameId]}</span>
    </span>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
  compact = false,
  className
}: {
  icon: LucideIcon
  title: string
  text?: string
  action?: ReactNode
  compact?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('empty-state', compact && 'empty-state--compact', className)}>
      <div className="empty-state__icon">
        <Icon size={compact ? 22 : 28} />
      </div>
      <div className="empty-state__title">{title}</div>
      {text && <p className="empty-state__text">{text}</p>}
      {action && <div className="empty-state__action">{action}</div>}
    </div>
  )
}

export function SpinnerBlock({ label = 'Wird geladen …' }: { label?: string }): React.JSX.Element {
  return (
    <div className="spinner-block">
      <Spinner size={24} />
      <span>{label}</span>
    </div>
  )
}
