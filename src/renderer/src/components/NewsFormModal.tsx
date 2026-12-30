import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Trash2, Upload } from 'lucide-react'
import type { NewsInput, NewsPost, PostType } from '@shared/types'
import { Modal } from './Modal'
import { Spinner, Toggle } from './ui'
import { api, getErrorMessage } from '@/lib/api'
import { useApp } from '@/context/AppContext'
import { fromDateTimeLocal, toDateTimeLocal } from '@/lib/format'

interface FormState {
  type: PostType
  title: string
  summary: string
  body: string
  imageUrl: string
  eventStart: string
  eventEnd: string
  location: string
  pinned: boolean
  published: boolean
}

const EMPTY_FORM: FormState = {
  type: 'news',
  title: '',
  summary: '',
  body: '',
  imageUrl: '',
  eventStart: '',
  eventEnd: '',
  location: '',
  pinned: false,
  published: true
}

const TYPE_OPTIONS: Array<{ value: PostType; label: string }> = [
  { value: 'news', label: 'Community-News' },
  { value: 'announcement', label: 'Ankündigung' },
  { value: 'maintenance', label: 'Wartung' },
  { value: 'event', label: 'Event' }
]

const MAX_IMAGE_BYTES = 2_000_000

export function NewsFormModal({
  open,
  post,
  initialType = 'news',
  onClose,
  onSaved
}: {
  open: boolean
  post: NewsPost | null
  initialType?: PostType
  onClose: () => void
  onSaved?: (saved: NewsPost, mode: 'create' | 'edit') => void
}): React.JSX.Element {
  const { toast, reloadNews } = useApp()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const mode: 'create' | 'edit' = post ? 'edit' : 'create'

  useEffect(() => {
    if (!open) return
    setError(null)
    setSaving(false)
    if (post) {
      setForm({
        type: post.type,
        title: post.title,
        summary: post.summary,
        body: post.body,
        imageUrl: post.imageUrl ?? '',
        eventStart: toDateTimeLocal(post.eventStart),
        eventEnd: toDateTimeLocal(post.eventEnd),
        location: post.location ?? '',
        pinned: post.pinned,
        published: post.published
      })
    } else {
      setForm({ ...EMPTY_FORM, type: initialType, published: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, post?.id, initialType])

  const update = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  const handleFile = (file: File | undefined): void => {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Bitte eine PNG-, JPEG- oder WebP-Datei auswählen.')
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Das Bild ist zu groß. Maximal erlaubt sind 2 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setError(null)
        update('imageUrl', reader.result)
      }
    }
    reader.onerror = () => setError('Das Bild konnte nicht gelesen werden.')
    reader.readAsDataURL(file)
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setError(null)
    if (form.type === 'event' && !form.eventStart) {
      setError('Für ein Event ist ein Startdatum erforderlich.')
      return
    }
    const input: NewsInput = {
      type: form.type,
      title: form.title.trim(),
      summary: form.summary.trim(),
      body: form.body.trim(),
      imageUrl: form.imageUrl.trim() ? form.imageUrl.trim() : null,
      eventStart: form.type === 'event' ? fromDateTimeLocal(form.eventStart) : null,
      eventEnd: form.type === 'event' ? fromDateTimeLocal(form.eventEnd) : null,
      location: form.type === 'event' ? form.location.trim() || null : null,
      pinned: form.pinned,
      published: form.published
    }
    setSaving(true)
    try {
      const saved = post ? await api('news.update', { id: post.id, input }) : await api('news.create', input)
      await reloadNews()
      toast.success(
        mode === 'edit' ? 'Beitrag aktualisiert' : form.published ? 'Beitrag veröffentlicht' : 'Entwurf gespeichert',
        form.type === 'event' ? 'Der Termin ist jetzt im Event-Bereich sichtbar.' : 'Die Community-News wurden aktualisiert.'
      )
      onSaved?.(saved, mode)
      onClose()
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={saving}
      size="lg"
      eyebrow={mode === 'edit' ? 'Beitrag bearbeiten' : 'Neuer Beitrag'}
      title={mode === 'edit' ? 'Beitrag bearbeiten' : 'News, Ankündigung oder Event veröffentlichen'}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Abbrechen
          </button>
          <button type="submit" form="news-form" className="btn btn--primary" disabled={saving}>
            {saving && <Spinner size={16} />}
            {form.published ? (mode === 'edit' ? 'Änderungen speichern' : 'Veröffentlichen') : 'Entwurf speichern'}
          </button>
        </>
      }
    >
      <form id="news-form" className="form" onSubmit={(event) => void submit(event)}>
        {error && <div className="form-error" role="alert">{error}</div>}

        <div className="field">
          <span className="field__label">Beitragstyp</span>
          <div className="type-picker" role="radiogroup" aria-label="Beitragstyp">
            {TYPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={form.type === option.value}
                className={form.type === option.value ? 'type-picker__item is-active' : 'type-picker__item'}
                onClick={() => update('type', option.value)}
                disabled={saving}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span className="field__label">Titel</span>
          <input
            className="input"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder="z. B. Community-Abend am Freitag"
            maxLength={120}
            required
            disabled={saving}
          />
        </label>

        <label className="field">
          <span className="field__label">Kurztext <small>(optional, erscheint auf der Karte)</small></span>
          <input
            className="input"
            value={form.summary}
            onChange={(event) => update('summary', event.target.value)}
            placeholder="Ein Satz, der neugierig macht."
            maxLength={280}
            disabled={saving}
          />
        </label>

        <label className="field">
          <span className="field__label">Beitragstext</span>
          <textarea
            className="input textarea"
            rows={7}
            value={form.body}
            onChange={(event) => update('body', event.target.value)}
            placeholder="Beschreibe die Neuigkeit, Ankündigung oder Wartung. Leerzeilen trennen Absätze."
            maxLength={12000}
            required
            disabled={saving}
          />
        </label>

        {form.type === 'event' && (
          <div className="event-fields">
            <div className="field-grid field-grid--2">
              <label className="field">
                <span className="field__label">Beginn</span>
                <input
                  className="input"
                  type="datetime-local"
                  value={form.eventStart}
                  onChange={(event) => update('eventStart', event.target.value)}
                  required
                  disabled={saving}
                />
              </label>
              <label className="field">
                <span className="field__label">Ende <small>(optional)</small></span>
                <input
                  className="input"
                  type="datetime-local"
                  value={form.eventEnd}
                  onChange={(event) => update('eventEnd', event.target.value)}
                  disabled={saving}
                />
              </label>
            </div>
            <label className="field">
              <span className="field__label">Ort / Treffpunkt <small>(optional)</small></span>
              <input
                className="input"
                value={form.location}
                onChange={(event) => update('location', event.target.value)}
                placeholder="z. B. Discord-Sprachnachricht oder Servername"
                maxLength={100}
                disabled={saving}
              />
            </label>
          </div>
        )}

        <div className="field">
          <span className="field__label">Bild <small>(optional)</small></span>
          <div className="image-input-row">
            <input
              className="input"
              value={form.imageUrl.startsWith('data:') ? '' : form.imageUrl}
              onChange={(event) => update('imageUrl', event.target.value)}
              placeholder={form.imageUrl.startsWith('data:') ? 'Hochgeladene Datei ausgewählt' : 'https://… (Bild-URL) oder Datei hochladen'}
              disabled={saving}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="visually-hidden"
              onChange={(event) => {
                handleFile(event.target.files?.[0])
                event.target.value = ''
              }}
            />
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => fileInputRef.current?.click()}
              disabled={saving}
            >
              <Upload size={15} /> Datei
            </button>
            {form.imageUrl && (
              <button type="button" className="icon-btn icon-btn--danger" onClick={() => update('imageUrl', '')} title="Bild entfernen" aria-label="Bild entfernen" disabled={saving}>
                <Trash2 size={16} />
              </button>
            )}
          </div>
          <div className="form-hint form-hint--small">
            <ImagePlus size={14} /> HTTPS-Bildadresse oder PNG/JPEG/WebP bis 2 MB. Das Bild wird lokal in der Datenbank gespeichert.
          </div>
          {form.imageUrl && (
            <div className="image-preview">
              <img src={form.imageUrl} alt="Vorschau des Beitragsbildes" onError={(event) => { event.currentTarget.style.display = 'none' }} />
            </div>
          )}
        </div>

        <div className="form-switch-grid">
          <div className="form-switch-row">
            <div>
              <div className="form-switch-row__title">Anpinnen</div>
              <div className="form-switch-row__hint">Angepinnte Beiträge erscheinen zuerst.</div>
            </div>
            <Toggle checked={form.pinned} onChange={(next) => update('pinned', next)} disabled={saving} label="Anpinnen" />
          </div>
          <div className="form-switch-row">
            <div>
              <div className="form-switch-row__title">Veröffentlichen</div>
              <div className="form-switch-row__hint">Aus = als Entwurf für Admins speichern.</div>
            </div>
            <Toggle checked={form.published} onChange={(next) => update('published', next)} disabled={saving} label="Veröffentlichen" />
          </div>
        </div>
      </form>
    </Modal>
  )
}
