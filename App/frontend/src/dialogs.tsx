import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import {
  GetDatabaseSettings,
  SaveDatabaseSettings,
  TestDatabaseSettings,
} from '../wailsjs/go/main/App'


export type ConfirmOptions = {
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

type ConfirmDialogProps = ConfirmOptions & {
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // Foco no botão seguro: Enter não confirma uma exclusão sem querer.
    cancelRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <div className="admin-setup-overlay confirm">
      <div className="admin-setup-card small" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p>{message}</p>
        <div className="admin-setup-actions">
          <button ref={cancelRef} type="button" className="secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? 'danger solid' : 'primary'}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function useConfirm() {
  const [pending, setPending] = useState<
    (ConfirmOptions & { resolve: (value: boolean) => void }) | null
  >(null)

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setPending({ ...options, resolve })),
    [],
  )

  const answer = useCallback(
    (value: boolean) => {
      pending?.resolve(value)
      setPending(null)
    },
    [pending],
  )

  const dialog = pending ? (
    <ConfirmDialog
      title={pending.title}
      message={pending.message}
      confirmLabel={pending.confirmLabel}
      cancelLabel={pending.cancelLabel}
      danger={pending.danger}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  ) : null

  return { confirm, dialog }
}


export function NoticeDialog({
  title,
  message,
  detail,
  onClose,
}: {
  title: string
  message: string
  detail?: string
  onClose: () => void
}) {
  const okRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    okRef.current?.focus()
  }, [])

  return (
    <div className="admin-setup-overlay confirm">
      <div className="admin-setup-card small" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p>{message}</p>
        {detail && <div className="notice-detail">{detail}</div>}
        <div className="admin-setup-actions">
          <button ref={okRef} type="button" className="primary" onClick={onClose}>
            Entendi
          </button>
        </div>
      </div>
    </div>
  )
}

export type DatabaseSaveResult = {
  message: string
  migrated: boolean
  needsAdmin: boolean
}

export function DatabaseSettingsModal({
  onClose,
  onSaved,
}: {
  onClose: () => void
  onSaved: (result: DatabaseSaveResult) => void
}) {
  const [form, setForm] = useState({
    host: 'localhost',
    port: '3306',
    user: 'root',
    password: '',
    name: 'concordia',
  })
  const [busy, setBusy] = useState<'' | 'test' | 'save'>('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    GetDatabaseSettings()
      .then((saved) => {
        if (saved && saved.host) {
          setForm({
            host: saved.host,
            port: saved.port,
            user: saved.user,
            password: saved.password,
            name: saved.name,
          })
        }
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  function update(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }))
    setResult(null)
  }

  async function handleTest() {
    setBusy('test')
    setResult(null)
    try {
      const response = await TestDatabaseSettings(
        form.host, form.port, form.user, form.password, form.name,
      )
      setResult({ ok: response.success, text: response.message })
    } catch {
      setResult({ ok: false, text: 'Não foi possível testar a conexão.' })
    } finally {
      setBusy('')
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    setBusy('save')
    setResult(null)
    try {
      const response = await SaveDatabaseSettings(
        form.host, form.port, form.user, form.password, form.name,
      )
      if (response.success) {
        onSaved({
          message: response.message,
          migrated: response.migrated,
          needsAdmin: response.needs_admin,
        })
      } else {
        setResult({ ok: false, text: response.message })
      }
    } catch {
      setResult({ ok: false, text: 'Não foi possível salvar a conexão.' })
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="admin-setup-overlay">
      <div className="admin-setup-card" role="dialog" aria-modal="true" aria-label="Conexão com o banco">
        <button
          type="button"
          className="admin-setup-close"
          onClick={onClose}
          disabled={busy !== ''}
          aria-label="Fechar"
        >
          ×
        </button>

        <h2>Conexão com o banco</h2>
        <p>
          Informe o MySQL do Concordia. O banco precisa já existir; se estiver
          sem tabelas, elas são criadas automaticamente.
        </p>

        <form className="admin-setup-form" onSubmit={handleSave}>
          <div className="db-form-row">
            <label>
              Servidor (host)
              <input
                value={form.host}
                onChange={(e) => update('host', e.target.value)}
                placeholder="localhost"
                autoFocus
              />
            </label>
            <label className="db-form-port">
              Porta
              <input
                value={form.port}
                onChange={(e) => update('port', e.target.value)}
                placeholder="3306"
                inputMode="numeric"
              />
            </label>
          </div>

          <label>
            Usuário
            <input
              value={form.user}
              onChange={(e) => update('user', e.target.value)}
              placeholder="root"
              autoComplete="off"
            />
          </label>

          <label>
            Senha
            <input
              type="password"
              value={form.password}
              onChange={(e) => update('password', e.target.value)}
              autoComplete="off"
            />
          </label>

          <label>
            Nome do banco
            <input
              value={form.name}
              onChange={(e) => update('name', e.target.value)}
              placeholder="concordia"
            />
          </label>

          {result && (
            <div className={result.ok ? 'db-form-ok' : 'admin-setup-error'}>{result.text}</div>
          )}

          <div className="admin-setup-actions">
            <button
              type="button"
              className="secondary"
              onClick={handleTest}
              disabled={busy !== ''}
            >
              {busy === 'test' ? 'Testando...' : 'Testar conexão'}
            </button>
            <button className="primary" disabled={busy !== ''}>
              {busy === 'save' ? 'Conectando...' : 'Salvar e conectar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
