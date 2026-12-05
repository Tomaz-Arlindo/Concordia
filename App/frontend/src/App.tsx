import { FormEvent, useEffect, useMemo, useState } from 'react'
import './style.css'
import HistoryPanel from './HistoryPanel'

import {
  DeleteArticle,
  GetArticle,
  GetCollectionStats,
  GetCurrentUser,
  Health,
  ImportArticle,
  ImportPDFBatch,
  ListArticles,
  ListSources,
  Login,
  Logout,
  Register,
  SearchBM25Filtered,
  RunIndexingBenchmark,
  SelectPDF,
  StartIndexing,
  GetIndexingOverview,
  UpdateArticle,
  ReconnectDatabase,
  CreateInitialAdmin,
  NeedsAdminSetup,
  DeleteUser,
  ListUsers,
  UpdateUserRole,
  ExportArticlePDF,
  CheckConnection,
} from '../wailsjs/go/main/App'

import { DatabaseSettingsModal, NoticeDialog, useConfirm } from './dialogs'

import {
  Quit
} from '../wailsjs/runtime/runtime'

import type {
  ArticleDetail,
  ArticleSource,
  ArticleSummary,
  AuthResponse,
  CollectionStats,
  HealthStatus,
  IndexingOverview,
  IndexingReport,
  BenchmarkReport,
  SearchResult,
  User,
} from './types'

type Screen =
  | 'dashboard'
  | 'search'
  | 'articles'
  | 'import'
  | 'indexing'
  | 'metrics'
  | 'logs'
  | 'edit'
  | 'users'

const emptyStats: CollectionStats = {
  total_articles: 0,
  pending_articles: 0,
  indexed_articles: 0,
  total_authors: 0,
  total_sources: 0,
}

const emptyIndexingOverview: IndexingOverview = {
  pending: 0,
  processing: 0,
  indexed: 0,
  errors: 0,
  terms: 0,
  occurrences: 0,
  documents: 0,
}

const emptyArticleForm = {
  title: '',
  description: '',
  sourceId: 0,
  authors: '',
  languageCode: 'pt-BR',
  publicationDate: '',
  doi: '',
  externalId: '',
}


type BatchImportReport = {
  success: boolean
  message: string
  selected: number
  imported: number
  duplicates: number
  failed: number
  errors: string[]
}

function App() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [user, setUser] = useState<User | null>(null)
  const [health, setHealth] = useState<HealthStatus>({
    status: 'checking',
    database: 'checking',
  })
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [authForm, setAuthForm] = useState({
    name: '',
    email: '',
    password: '',
  })


  const [needsAdminSetup, setNeedsAdminSetup] = useState(false)
  const [screen, setScreen] = useState<Screen>('dashboard')
  const [articles, setArticles] = useState<ArticleSummary[]>([])
  const [collectionArticles, setCollectionArticles] = useState<ArticleSummary[]>([])
  const [sources, setSources] = useState<ArticleSource[]>([])
  const [stats, setStats] = useState<CollectionStats>(emptyStats)
  const [query, setQuery] = useState('')
  const [selectedFile, setSelectedFile] = useState<{ name: string; size: number } | null>(null)
  const [articleForm, setArticleForm] = useState(emptyArticleForm)
  const [editingArticle, setEditingArticle] = useState<ArticleDetail | null>(null)
  const [detailArticle, setDetailArticle] = useState<ArticleDetail | null>(null)
  const [workspaceMessage, setWorkspaceMessage] = useState('')
  const [indexingOverview, setIndexingOverview] = useState<IndexingOverview>(emptyIndexingOverview)
  const [indexingReport, setIndexingReport] = useState<IndexingReport | null>(null)
  const [workerCount, setWorkerCount] = useState(4)
  const [reindexAll, setReindexAll] = useState(false)
  const [indexingLoading, setIndexingLoading] = useState(false)
  const [searchMode, setSearchMode] = useState<'bm25' | 'metadata'>('bm25')
  const [searchFilters, setSearchFilters] = useState({
    source: '',
    author: '',
    language: '',
    dateFrom: '',
    dateTo: '',
    fuzzy: true,
  })
  const [benchmarkReport, setBenchmarkReport] = useState<BenchmarkReport | null>(null)
  const [benchmarkLoading, setBenchmarkLoading] = useState(false)
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchReport, setBatchReport] = useState<BatchImportReport | null>(null)


  const [checkingDb, setCheckingDb] = useState(false)
  const [showDbSettings, setShowDbSettings] = useState(false)
  const [connectionError, setConnectionError] = useState<string | null>(null)
  const { confirm, dialog: confirmDialog } = useConfirm()

  async function handleReconnect() {
    setCheckingDb(true)
    try {
      const [result] = await Promise.all([
        ReconnectDatabase(),
        new Promise((resolve) => setTimeout(resolve, 500)),
      ])
      setHealth(result as HealthStatus)
      if (result.database === 'connected') {
        NeedsAdminSetup()
          .then(setNeedsAdminSetup)
          .catch(() => undefined)
        if (user) refreshWorkspace()
      }
    } catch {
      setHealth({ status: 'error', database: 'disconnected' })
    } finally {
      setCheckingDb(false)
    }
  }

  useEffect(() => {
    Health()
      .then(setHealth)
      .catch(() =>
        setHealth({ status: 'error', database: 'disconnected' }),
      )

    NeedsAdminSetup()
      .then(setNeedsAdminSetup)
      .catch(() => undefined)

    GetCurrentUser()
      .then((current) => {
        if (current) setUser(current as User)
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!user) return
    refreshWorkspace()
  }, [user])

  // Monitor de conexão: enquanto há sessão, confere o banco a cada 5 s. Se cair,
  // o backend encerra a sessão e aqui mostramos o erro e voltamos ao login.
  useEffect(() => {
    if (!user) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>

    async function tick() {
      try {
        const status = await CheckConnection()
        if (cancelled) return
        if (!status.connected) {
          setHealth({ status: 'error', database: 'disconnected' })
          setConnectionError(status.message || 'A conexão com o banco de dados foi perdida.')
          setUser(null)
          setScreen('dashboard')
          setDetailArticle(null)
          setWorkspaceMessage('')
          setMessage('')
          return
        }
      } catch {
        // falha de comunicação com o backend: tenta de novo no próximo ciclo
      }
      if (!cancelled) timer = setTimeout(tick, 5000)
    }

    timer = setTimeout(tick, 5000)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [user])

  const [exportingId, setExportingId] = useState<number | null>(null)

  async function exportArticle(id: number) {
    setExportingId(id)
    try {
      const response = await ExportArticlePDF(id)
      setWorkspaceMessage(response.message)
    } catch {
      setWorkspaceMessage('Não foi possível exportar o PDF.')
    } finally {
      setExportingId(null)
    }
  }

  const databaseOnline = health.database === 'connected'
  const isAdmin = user?.role === 'ADMIN'
  const isCurator = user?.role === 'CURADOR' || isAdmin

  const roleLabel = useMemo(() => {
    if (!user) return ''
    if (isAdmin) return 'Administrador'
    return isCurator ? 'Curador' : 'Pesquisador'
  }, [user, isAdmin, isCurator])

  const dashboard = useMemo(() => {
    const countBy = (pick: (article: ArticleSummary) => string) => {
      const counts = new Map<string, number>()
      articles.forEach((article) => {
        const key = pick(article)
        counts.set(key, (counts.get(key) || 0) + 1)
      })
      return Array.from(counts.entries()).map(([label, value]) => ({ label, value }))
    }

    const bySource = countBy((article) => article.source_name || 'Sem fonte').sort(
      (a, b) => b.value - a.value,
    )

    const byYear = countBy((article) =>
      article.publication_date ? article.publication_date.slice(0, 4) : 'Sem data',
    ).sort((a, b) => {
      if (a.label === 'Sem data') return 1
      if (b.label === 'Sem data') return -1
      return a.label.localeCompare(b.label)
    })

    const total =
      indexingOverview.pending +
      indexingOverview.processing +
      indexingOverview.indexed +
      indexingOverview.errors
    const percent = total > 0 ? Math.round((indexingOverview.indexed / total) * 100) : 0
    const sourceCount = bySource.filter((item) => item.label !== 'Sem fonte').length

    let summary = 'O acervo ainda não tem artigos cadastrados.'
    if (articles.length > 0) {
      summary = `O acervo tem ${articles.length} ${articles.length === 1 ? 'artigo' : 'artigos'}`
      if (sourceCount > 0) {
        summary += ` de ${sourceCount} ${sourceCount === 1 ? 'fonte' : 'fontes'}`
      }
      summary += `, ${percent}% indexado. Último artigo importado em ${formatUserDate(articles[0].created_at)}.`
    }



    const growth: {
      labels: string[]
      values: number[]
      dailyValues: number[]
    } = {
      labels: [],
      values: [],
      dailyValues: [],
    }

    const importDates = collectionArticles
      .map((article) => new Date(article.created_at))
      .filter((date) => !Number.isNaN(date.getTime()))
      .sort((a, b) => a.getTime() - b.getTime())

    if (importDates.length > 0) {
      const pad = (n: number) => String(n).padStart(2, '0')

      const first = importDates[0]
      const last = importDates[importDates.length - 1]

      const keyOf = (date: Date) =>
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

      
      const imported = new Map<string, number>()

      importDates.forEach((date) => {
        const key = keyOf(date)
        imported.set(key, (imported.get(key) || 0) + 1)
      })

      const cursor = new Date(
        first.getFullYear(),
        first.getMonth(),
        first.getDate(),
      )

      const lastKey = keyOf(last)
      let accumulated = 0

      
      for (; ;) {
        const key = keyOf(cursor)
        const dailyCount = imported.get(key) || 0

        accumulated += dailyCount

        growth.labels.push(
          `${pad(cursor.getDate())}/${pad(cursor.getMonth() + 1)}`,
        )

        
        growth.dailyValues.push(dailyCount)

        
        growth.values.push(accumulated)

        if (key === lastKey) break

        cursor.setDate(cursor.getDate() + 1)
      }
    }


    return { bySource, byYear, recent: articles.slice(0, 5), summary, growth }
  }, [articles, collectionArticles, indexingOverview])

  async function refreshWorkspace() {
    try {
      const [loadedArticles, loadedSources, loadedStats, loadedIndexing] = await Promise.all([
        ListArticles(),
        ListSources(),
        GetCollectionStats(),
        GetIndexingOverview(),
      ])
      const completeCollection = (loadedArticles || []) as ArticleSummary[]

      setArticles(completeCollection)
      setCollectionArticles(completeCollection)
      setSources((loadedSources || []) as ArticleSource[])
      setStats((loadedStats || emptyStats) as CollectionStats)
      setIndexingOverview((loadedIndexing || emptyIndexingOverview) as IndexingOverview)
    } catch {
      setWorkspaceMessage('Não foi possível atualizar os dados do projeto.')
    }
  }

  async function handleAuthSubmit(event: FormEvent) {
    event.preventDefault()
    setMessage('')
    setLoading(true)

    try {
      let response: AuthResponse

      if (mode === 'register') {
        response = await Register(
          authForm.name,
          authForm.email,
          authForm.password,
        )
      } else {
        response = await Login(authForm.email, authForm.password)
      }

      setMessage(response.message)

      if (response.success && response.user) {
        setUser(response.user)
        setAuthForm({ name: '', email: '', password: '' })
        setScreen('dashboard')
      }
    } catch {
      setMessage('Ocorreu um erro ao comunicar com o backend Go.')
    } finally {
      setLoading(false)
    }
  }

  async function handleLogout() {
    await Logout()
    setUser(null)
    setScreen('dashboard')
    setMessage('')
    setWorkspaceMessage('')
    setDetailArticle(null)
  }

  async function handleSearch() {
    setWorkspaceMessage('')
    try {
      if (!query.trim()) {
        const result = await ListArticles()
        setArticles((result || []) as ArticleSummary[])
        setSearchMode('metadata')
        return
      }

      const result = await SearchBM25Filtered(
        query,
        searchFilters.source,
        searchFilters.author,
        searchFilters.language,
        searchFilters.dateFrom,
        searchFilters.dateTo,
        searchFilters.fuzzy,
        50,
      )
      const ranked = (result || []) as SearchResult[]
      setArticles(ranked)
      setSearchMode('bm25')
      if (ranked.length === 0) {
        setWorkspaceMessage('Nenhum resultado BM25 encontrado. Verifique se os artigos já foram indexados.')
      }
    } catch {
      setWorkspaceMessage('Falha ao pesquisar artigos pelo índice invertido.')
    }
  }

  async function handleBenchmark() {
    setBenchmarkLoading(true)
    setWorkspaceMessage('')
    setBenchmarkReport(null)

    try {
      const response = await RunIndexingBenchmark()
      setWorkspaceMessage(response.message)
      if (response.success && response.report) {
        setBenchmarkReport(response.report as BenchmarkReport)
      }
      await refreshWorkspace()
    } catch {
      setWorkspaceMessage('Falha ao executar o benchmark de indexação.')
    } finally {
      setBenchmarkLoading(false)
    }
  }

  async function handleIndexing() {
    setIndexingLoading(true)
    setWorkspaceMessage('')
    setIndexingReport(null)

    try {
      const response = await StartIndexing(workerCount, reindexAll)
      setWorkspaceMessage(response.message)
      if (response.report) {
        setIndexingReport(response.report as IndexingReport)
      }
      await refreshWorkspace()
    } catch {
      setWorkspaceMessage('Falha ao executar a indexação paralela.')
    } finally {
      setIndexingLoading(false)
    }
  }

  async function openArticle(id: number) {
    const response = await GetArticle(id)
    if (response.success && response.article) {
      setDetailArticle(response.article as ArticleDetail)
    } else {
      setWorkspaceMessage(response.message || 'Não foi possível abrir o artigo.')
    }
  }

  async function selectPDF() {
    setWorkspaceMessage('')
    const response = await SelectPDF()
    if (response.success) {
      setSelectedFile({ name: response.name ?? 'arquivo.pdf', size: response.size ?? 0 })
    } else if (response.message !== 'Nenhum arquivo selecionado.') {
      setWorkspaceMessage(response.message)
    }
  }

  async function submitImport(event: FormEvent) {
    event.preventDefault()
    setLoading(true)
    setWorkspaceMessage('')

    try {
      const response = await ImportArticle(
        articleForm.title,
        articleForm.description,
        Number(articleForm.sourceId),
        articleForm.authors,
        articleForm.languageCode,
        articleForm.publicationDate,
        articleForm.doi,
        articleForm.externalId,
      )

      setWorkspaceMessage(response.message)

      if (response.success) {
        setArticleForm({
          ...emptyArticleForm,
          sourceId: sources[0]?.id || 0,
        })
        setSelectedFile(null)
        await refreshWorkspace()
        setScreen('articles')
      }
    } catch {
      setWorkspaceMessage('Não foi possível importar o artigo.')
    } finally {
      setLoading(false)
    }
  }

  async function startEdit(article: ArticleDetail) {
    setEditingArticle(article)
    setArticleForm({
      title: article.title || '',
      description: article.description || '',
      sourceId: article.source_id || 0,
      authors: article.authors || '',
      languageCode: article.language_code || '',
      publicationDate: article.publication_date || '',
      doi: article.doi || '',
      externalId: article.external_id || '',
    })
    setDetailArticle(null)
    setScreen('edit')
  }

  async function submitEdit(event: FormEvent) {
    event.preventDefault()
    if (!editingArticle) return

    setLoading(true)
    setWorkspaceMessage('')

    try {
      const response = await UpdateArticle(
        editingArticle.id,
        articleForm.title,
        articleForm.description,
        Number(articleForm.sourceId),
        articleForm.authors,
        articleForm.languageCode,
        articleForm.publicationDate,
        articleForm.doi,
        articleForm.externalId,
      )
      setWorkspaceMessage(response.message)

      if (response.success) {
        setEditingArticle(null)
        await refreshWorkspace()
        setScreen('articles')
      }
    } catch {
      setWorkspaceMessage('Não foi possível salvar as alterações.')
    } finally {
      setLoading(false)
    }
  }

  async function deleteArticle(id: number) {
    const accepted = await confirm({
      title: 'Excluir artigo?',
      message:
        'Esta ação não pode ser desfeita. O artigo, o PDF armazenado no banco e o índice de busca dele serão removidos.',
      confirmLabel: 'Excluir',
      danger: true,
    })
    if (!accepted) return

    try {
      const response = await DeleteArticle(id)
      setWorkspaceMessage(response.message)

      if (response.success) {
        setDetailArticle(null)
        await refreshWorkspace()
      }
    } catch {
      setWorkspaceMessage('Não foi possível excluir o artigo.')
    }
  }


  async function importBatchForBenchmark() {
    const localSource =
      sources.find((source) => source.name.toLowerCase() === 'local') ||
      sources[0]

    if (!localSource) {
      setWorkspaceMessage('Nenhuma fonte está disponível para a importação em lote.')
      return
    }

    setBatchLoading(true)
    setBatchReport(null)
    setWorkspaceMessage('')

    try {
      const response = await ImportPDFBatch(
        localSource.id,
        articleForm.languageCode || 'pt-BR',
      )

      const normalized: BatchImportReport = {
        success: response.success ?? false,
        message: response.message ?? '',
        selected: response.selected ?? 0,
        imported: response.imported ?? 0,
        duplicates: response.duplicates ?? 0,
        failed: response.failed ?? 0,
        errors: response.errors ?? [],
      }

      setBatchReport(normalized)

      if (normalized.imported > 0) {
        await refreshWorkspace()
      }
    } catch {
      setWorkspaceMessage('Não foi possível concluir a importação em lote.')
    } finally {
      setBatchLoading(false)
    }
  }

  function navigate(next: Screen) {
    setWorkspaceMessage('')
    setDetailArticle(null)
    setScreen(next)

    if (next === 'import' && articleForm.sourceId === 0 && sources.length > 0) {
      setArticleForm((current) => ({
        ...current,
        sourceId: sources[0].id,
      }))
    }

    if (next === 'articles' || next === 'dashboard') {
      refreshWorkspace()
    }
  }

  function AdminSetupModal({ onCreated }: { onCreated: (user: User) => void }) {
    const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' })
    const [message, setMessage] = useState('')
    const [loading, setLoading] = useState(false)
    const [confirmingExit, setConfirmingExit] = useState(false)

    useEffect(() => {
      function onKeyDown(event: KeyboardEvent) {
        if (event.key === 'Escape') setConfirmingExit(true)
      }
      window.addEventListener('keydown', onKeyDown)
      return () => window.removeEventListener('keydown', onKeyDown)
    }, [])

    async function handleSubmit(event: FormEvent) {
      event.preventDefault()
      setMessage('')

      if (form.password.length < 8) {
        setMessage('A senha precisa ter pelo menos 8 caracteres.')
        return
      }
      if (form.password !== form.confirm) {
        setMessage('A confirmação de senha não confere.')
        return
      }

      setLoading(true)
      try {
        const response = (await CreateInitialAdmin(
          form.name,
          form.email,
          form.password,
        )) as AuthResponse

        if (response.success && response.user) {
          onCreated(response.user as User)
        } else {
          setMessage(response.message)
        }
      } catch {
        setMessage('Não foi possível criar o administrador.')
      } finally {
        setLoading(false)
      }
    }

    return (
      <>
        <div className="admin-setup-overlay">
          <div className="admin-setup-card" role="dialog" aria-modal="true">
            <button
              type="button"
              className="admin-setup-close"
              onClick={() => setConfirmingExit(true)}
              aria-label="Fechar"
            >
              ×
            </button>

            <h2>Criar administrador</h2>
            <p>
              Ainda não existe nenhum administrador neste sistema. O administrador
              é quem gerencia os usuários e os perfis de acesso (Curador e
              Pesquisador).
            </p>

            <div className="admin-setup-notice">
              A criação do administrador é <strong>obrigatória</strong>. Sem ele
              não é possível usar o sistema.
            </div>

            <form className="admin-setup-form" onSubmit={handleSubmit}>
              <label>
                Nome
                <input
                  autoFocus
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Nome do administrador"
                />
              </label>

              <label>
                Email
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="admin@email.com"
                />
              </label>

              <label>
                Senha
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="Mínimo de 8 caracteres"
                />
              </label>

              <label>
                Confirmar senha
                <input
                  type="password"
                  value={form.confirm}
                  onChange={(e) => setForm({ ...form, confirm: e.target.value })}
                  placeholder="Repita a senha"
                />
              </label>

              {message && <div className="admin-setup-error">{message}</div>}

              <button className="primary" disabled={loading}>
                {loading ? 'Criando...' : 'Criar administrador'}
              </button>
            </form>
          </div>
        </div>

        {confirmingExit && (
          <div className="admin-setup-overlay confirm">
            <div className="admin-setup-card small" role="alertdialog" aria-modal="true">
              <h2>Fechar mesmo?</h2>
              <p>
                A criação do administrador é obrigatória. Se você fechar agora,
                o aplicativo será encerrado.
              </p>
              <div className="admin-setup-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={() => setConfirmingExit(false)}
                >
                  Voltar e criar
                </button>
                <button type="button" className="danger" onClick={() => Quit()}>
                  Fechar aplicativo
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    )
  }

  if (!user) {
    const adminSetupModal = needsAdminSetup ? (
      <AdminSetupModal
        onCreated={(created) => {
          setUser(created)
          setNeedsAdminSetup(false)
          setScreen('dashboard')
        }}
      />
    ) : null
    return (
      <main className="auth-layout">
        {adminSetupModal}
        {showDbSettings && (
          <DatabaseSettingsModal
            onClose={() => setShowDbSettings(false)}
            onSaved={(saved) => {
              setShowDbSettings(false)
              setHealth({ status: 'ok', database: 'connected' })
              setNeedsAdminSetup(saved.needsAdmin)
              setMessage(saved.message)
            }}
          />
        )}
        {connectionError && (
          <NoticeDialog
            title="Conexão com o banco perdida"
            message="O Concordia perdeu a conexão com o banco de dados e a sessão foi encerrada. Você voltou para a tela de login."
            detail={connectionError}
            onClose={() => setConnectionError(null)}
          />
        )}
        <section className="presentation">
          <div className="presentation-inner">
            <div className="brand large">
              <div className="brand-mark">C</div>
              <div>
                <strong>Concordia</strong>
                <span>Motor de Busca Científica</span>
              </div>
            </div>

            <span className="eyebrow light">BUSCA CIENTÍFICA PARALELA</span>
            <h1>
              Informação acadêmica,
              <br />
              encontrada com eficiência.
            </h1>
          </div>
        </section>

        <section className="auth-panel">
          <div className="auth-card">
            <div className="status-row">
              <DatabaseStatus
                online={databaseOnline}
                checking={checkingDb}
                label={databaseOnline ? 'Banco conectado' : 'Banco desconectado'}
                onReconnect={handleReconnect}
                onSettings={() => setShowDbSettings(true)}
              />
            </div>

            <span className="eyebrow">BEM-VINDO</span>
            <h2>{mode === 'login' ? 'Acesse o Concordia' : 'Crie sua conta'}</h2>
            <p className="muted">
              {mode === 'login'
                ? 'Entre com suas credenciais para continuar.'
                : 'Novos cadastros recebem o perfil Pesquisador.'}
            </p>

            <form onSubmit={handleAuthSubmit}>
              {mode === 'register' && (
                <label>
                  Nome
                  <input
                    value={authForm.name}
                    onChange={(event) =>
                      setAuthForm({ ...authForm, name: event.target.value })
                    }
                    placeholder="Seu nome"
                    autoComplete="name"
                  />
                </label>
              )}

              <label>
                Email
                <input
                  type="email"
                  value={authForm.email}
                  onChange={(event) =>
                    setAuthForm({ ...authForm, email: event.target.value })
                  }
                  placeholder="nome@email.com"
                  autoComplete="email"
                />
              </label>

              <label>
                Senha
                <input
                  type="password"
                  value={authForm.password}
                  onChange={(event) =>
                    setAuthForm({ ...authForm, password: event.target.value })
                  }
                  placeholder="Mínimo de 8 caracteres"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
              </label>

              {message && <div className="message">{message}</div>}

              <button className="primary" disabled={loading || !databaseOnline}>
                {loading ? 'Aguarde...' : mode === 'login' ? 'Entrar' : 'Criar conta'}
              </button>
            </form>

            <button
              className="switch-mode"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login')
                setMessage('')
              }}
            >
              {mode === 'login'
                ? 'Não possui conta? Criar cadastro'
                : 'Já possui conta? Fazer login'}
            </button>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className="app-shell">
      {confirmDialog}
      {needsAdminSetup ? (
        <AdminSetupModal
          onCreated={(created) => {
            setUser(created)
            setNeedsAdminSetup(false)
            setScreen('dashboard')
          }}
        />
      ) : null}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">C</div>
          <div>
            <strong>Concordia</strong>
            <span>Busca científica</span>
          </div>
        </div>

        <nav>
          <button
            className={`nav-item ${screen === 'dashboard' ? 'active' : ''}`}
            onClick={() => navigate('dashboard')}
          >
            Visão geral
          </button>
          <button
            className={`nav-item ${screen === 'search' ? 'active' : ''}`}
            onClick={() => navigate('search')}
          >
            Pesquisar
          </button>
          <button
            className={`nav-item ${screen === 'logs' ? 'active' : ''}`}
            onClick={() => navigate('logs')}
          >
            Histórico
          </button>

          {isCurator && (
            <>
              <button
                className={`nav-item ${screen === 'articles' || screen === 'edit' ? 'active' : ''}`}
                onClick={() => navigate('articles')}
              >
                Artigos
              </button>
              <button
                className={`nav-item ${screen === 'import' ? 'active' : ''}`}
                onClick={() => navigate('import')}
              >
                Importar
              </button>
              <button
                className={`nav-item ${screen === 'indexing' ? 'active' : ''}`}
                onClick={() => navigate('indexing')}
              >
                Indexação
              </button>
              <button
                className={`nav-item ${screen === 'metrics' ? 'active' : ''}`}
                onClick={() => navigate('metrics')}
              >
                Métricas
              </button>
            </>
          )}

          {isAdmin && (
            <button
              className={`nav-item ${screen === 'users' ? 'active' : ''}`}
              onClick={() => navigate('users')}
            >
              Usuários
            </button>
          )}
        </nav>

        <div className="sidebar-user">
          <strong>{user.name}</strong>
          <span>{roleLabel}</span>
        </div>

        <button className="logout" onClick={handleLogout}>
          Sair
        </button>
      </aside>

      <section className="content">
        <header className="topbar">
          <div style={{ marginTop: '1vh', marginBottom:'1vh' }}>
            <h1>{screenTitle(screen)}</h1>
            <p>{screenSubtitle(screen, roleLabel)}</p>
          </div>

          <DatabaseStatus
            online={databaseOnline}
            checking={checkingDb}
            label={`MySQL ${databaseOnline ? 'conectado' : 'desconectado'}`}
            onReconnect={handleReconnect}
          />
        </header>

        {workspaceMessage && <div className="workspace-message">{workspaceMessage}</div>}

        {screen === 'dashboard' && (
          <>

            {isCurator && (indexingOverview.pending > 0 || indexingOverview.errors > 0) && (
              <div className="dashboard-alerts">
                {indexingOverview.pending > 0 && (
                  <div className="dashboard-alert warn">
                    <span>
                      <strong>{indexingOverview.pending}</strong>{' '}
                      {indexingOverview.pending === 1
                        ? 'artigo aguardando indexação'
                        : 'artigos aguardando indexação'}
                    </span>
                    <button className="secondary small" onClick={() => navigate('indexing')}>
                      Ir para Indexação
                    </button>
                  </div>
                )}
                {indexingOverview.errors > 0 && (
                  <div className="dashboard-alert danger">
                    <span>
                      <strong>{indexingOverview.errors}</strong>{' '}
                      {indexingOverview.errors === 1
                        ? 'artigo com erro de indexação'
                        : 'artigos com erro de indexação'}
                    </span>
                    <button className="secondary small" onClick={() => navigate('articles')}>
                      Ver artigos
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="dashboard-grid">
              <section className="page-card dashboard-card dashboard-wide">
                <h2>Indexação do acervo</h2>
                <IndexProgress overview={indexingOverview} />
                <section
                  className={`page-card dashboard-card${isCurator ? '' : ' dashboard-wide'}`} style={{ marginTop: '2vh' }}
                >
                  <h2>Evolução do acervo</h2>
                  {dashboard.growth.labels.length === 0 ? (
                    <p className="bar-empty">Nenhum artigo cadastrado.</p>
                  ) : (
                    <>

                      <p className="chart-subtitle">
                        Total acumulado e quantidade de artigos adicionados por dia.
                      </p>

                      <LineChart
                        labels={dashboard.growth.labels}
                        series={[
                          {
                            name: 'Total acumulado',
                            color: '#3472df',
                            values: dashboard.growth.values,
                            area: true,
                          },
                          {
                            name: 'Adicionados no dia',
                            color: '#2f9e6f',
                            values: dashboard.growth.dailyValues,
                          },
                        ]}
                        ariaLabel="Evolução diária do acervo: total acumulado e artigos adicionados por dia"
                      />

                    </>
                  )}
                </section>
              </section>

              <section className="page-card dashboard-card">
                <h2>Artigos por fonte</h2>
                <BarList items={dashboard.bySource} emptyText="Nenhum artigo cadastrado." />
              </section>

              <section className="page-card dashboard-card">
                <h2>Artigos por ano de publicação</h2>
                <BarList
                  items={dashboard.byYear.slice(-8)}
                  emptyText="Nenhum artigo cadastrado."
                />
              </section>

              <section className="page-card dashboard-card dashboard-wide">
                <h2>Últimos artigos adicionados</h2>
                {dashboard.recent.length === 0 ? (
                  <p className="bar-empty">Nenhum artigo cadastrado.</p>
                ) : (
                  <ArticleList
                    articles={dashboard.recent}
                    isCurator={false}
                    onOpen={openArticle}
                    onExport={exportArticle}
                    exportingId={exportingId}
                    articleLimit={3}
                  />
                )}
              </section>
            </div>
          </>
        )}

        {screen === 'search' && (
          <section className="page-card">
            <div className="section-heading">
              <div>
                <h2>Pesquisar artigos</h2>
                <p>Ranking real por relevância.</p>
              </div>
            </div>

            <div className="search-row">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Ex.: inteligência artificial, João Silva, arxiv..."
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleSearch()
                }}
              />
              <button className="primary compact" onClick={handleSearch}>
                Pesquisar
              </button>
            </div>

            <div className="search-filters">
              <label>
                Fonte
                <select
                  value={searchFilters.source}
                  onChange={(event) =>
                    setSearchFilters({ ...searchFilters, source: event.target.value })
                  }
                >
                  <option value="">Todas</option>
                  {sources.map((source) => (
                    <option key={source.id} value={source.name}>
                      {source.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Autor
                <input
                  value={searchFilters.author}
                  onChange={(event) =>
                    setSearchFilters({ ...searchFilters, author: event.target.value })
                  }
                  placeholder="Nome do autor"
                />
              </label>

              <label>
                Idioma
                <input
                  value={searchFilters.language}
                  onChange={(event) =>
                    setSearchFilters({ ...searchFilters, language: event.target.value })
                  }
                  placeholder="pt-BR"
                />
              </label>

              <label>
                Data inicial
                <input
                  type="date"
                  value={searchFilters.dateFrom}
                  onChange={(event) =>
                    setSearchFilters({ ...searchFilters, dateFrom: event.target.value })
                  }
                />
              </label>

              <label>
                Data final
                <input
                  type="date"
                  value={searchFilters.dateTo}
                  onChange={(event) =>
                    setSearchFilters({ ...searchFilters, dateTo: event.target.value })
                  }
                />
              </label>

              <label className="checkbox-label filter-checkbox">
                <input
                  type="checkbox"
                  checked={searchFilters.fuzzy}
                  onChange={(event) =>
                    setSearchFilters({ ...searchFilters, fuzzy: event.target.checked })
                  }
                />
                Busca aproximada
              </label>
            </div>

            <div className="notice">
              {searchMode === 'bm25'
                ? 'Resultados ordenados por BM25. A busca aproximada tolera pequenos erros de digitação nos termos.'
                : 'Listagem completa do acervo.'}
            </div>

            <ArticleList
              articles={articles}
              isCurator={false}
              onOpen={openArticle}
              onExport={exportArticle}
              exportingId={exportingId}
            />
          </section>
        )}

        {screen === 'users' && isAdmin && (
          <UserManagement currentUserId={user.id} />
        )}

        {screen === 'articles' && isCurator && (
          <section className="page-card">
            <div className="section-heading">
              <div>
                <h2>Acervo de artigos</h2>
                <p>Gerencie os documentos persistidos no Concordia.</p>
              </div>
              <button className="secondary" onClick={() => navigate('import')}>
                Importar PDF
              </button>
            </div>

            <ArticleList
              articles={articles}
              isCurator
              onOpen={openArticle}
              onDelete={deleteArticle}
              onExport={exportArticle}
              exportingId={exportingId}
            />
          </section>
        )}

        {screen === 'import' && isCurator && (
          <>
            <ArticleForm
              title="Importar novo artigo"
              description="O PDF e os metadados serão gravados no banco de dados MySQL."
              form={articleForm}
              setForm={setArticleForm}
              sources={sources}
              selectedFile={selectedFile}
              onSelectPDF={selectPDF}
              onSubmit={submitImport}
              loading={loading}
              submitLabel="Importar artigo"
            />

            <section className="page-card batch-import-card">
              <div className="section-heading">
                <div>
                  <h2>Importação em lote</h2>
                  <p>
                    Selecione vários PDFs de uma vez. O nome de cada arquivo será usado
                    como título, a fonte será <strong>local</strong> e o idioma padrão será
                    <strong> {articleForm.languageCode || 'pt-BR'}</strong>.
                  </p>
                </div>

                <button
                  className="primary compact"
                  type="button"
                  disabled={batchLoading}
                  onClick={importBatchForBenchmark}
                >
                  {batchLoading ? 'Importando...' : 'Selecionar vários PDFs'}
                </button>
              </div>

              {batchReport && (
                <div className="batch-report">
                  <div className="batch-report-grid">
                    <article>
                      <span>Selecionados</span>
                      <strong>{batchReport.selected}</strong>
                    </article>
                    <article>
                      <span>Importados</span>
                      <strong>{batchReport.imported}</strong>
                    </article>
                    <article>
                      <span>Duplicados</span>
                      <strong>{batchReport.duplicates}</strong>
                    </article>
                    <article>
                      <span>Falhas</span>
                      <strong>{batchReport.failed}</strong>
                    </article>
                  </div>

                  <p>{batchReport.message}</p>

                  {batchReport.errors.length > 0 && (
                    <div className="batch-errors">
                      <strong>Arquivos com falha</strong>
                      {batchReport.errors.map((item, index) => (
                        <span key={`${item}-${index}`}>{item}</span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        {screen === 'edit' && isCurator && editingArticle && (
          <ArticleForm
            title={`Editar artigo #${editingArticle.id}`}
            description="Atualize metadados, fonte e autores. O arquivo PDF não será substituído."
            form={articleForm}
            setForm={setArticleForm}
            sources={sources}
            onSubmit={submitEdit}
            loading={loading}
            submitLabel="Salvar alterações"
            onCancel={() => navigate('articles')}
          />
        )}

        {screen === 'indexing' && isCurator && (
          <section className="page-card">
            <div className="section-heading">
              <div>
                <h2>Indexação paralela</h2>
                <p>
                  Extrai texto dos PDFs, tokeniza em workers concorrentes e persiste
                  o índice invertido no MySQL.
                </p>
              </div>
            </div>

            <div className="cards indexing-cards">
              <article className="metric-card">
                <span>Pendentes</span>
                <strong>{indexingOverview.pending}</strong>
                <small>Status PENDING</small>
              </article>
              <article className="metric-card">
                <span>Indexados</span>
                <strong>{indexingOverview.indexed}</strong>
                <small>Documentos processados</small>
              </article>
              <article className="metric-card">
                <span>Termos</span>
                <strong>{indexingOverview.terms}</strong>
                <small>Vocabulário do índice</small>
              </article>
              <article className="metric-card">
                <span>Ocorrências</span>
                <strong>{indexingOverview.occurrences}</strong>
                <small>Postings persistidos</small>
              </article>
            </div>

            <div className="indexing-control">
              <label>
                Workers / goroutines
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={workerCount}
                  onChange={(event) =>
                    setWorkerCount(Math.max(1, Math.min(32, Number(event.target.value) || 1)))
                  }
                />
              </label>

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={reindexAll}
                  onChange={(event) => setReindexAll(event.target.checked)}
                />
                Reindexar também documentos já indexados
              </label>

              <button
                className="primary compact"
                onClick={handleIndexing}
                disabled={indexingLoading}
              >
                {indexingLoading ? 'Indexando...' : 'Iniciar indexação'}
              </button>
            </div>

            {indexingReport && (
              <div className="indexing-report">
                <div>
                  <strong>{indexingReport.indexed}</strong> indexados
                </div>
                <div>
                  <strong>{indexingReport.failed}</strong> falhas
                </div>
                <div>
                  <strong>{indexingReport.workers}</strong> workers
                </div>
                <div>
                  <strong>{indexingReport.duration_ms} ms</strong> duração
                </div>

                {indexingReport.errors?.length > 0 && (
                  <div className="indexing-errors">
                    <strong>Erros encontrados</strong>
                    {indexingReport.errors.map((error, index) => (
                      <span key={`${error}-${index}`}>{error}</span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="notice">
              PDFs escaneados sem camada de texto podem retornar erro de extração.
              O bloco atual não usa OCR.
            </div>
          </section>
        )}

        {screen === 'metrics' && isCurator && (
          <section className="page-card">
            <div className="section-heading">
              <div>
                <h2>Métricas do acervo</h2>
                <p>Indicadores do acervo e do processamento persistidos no MySQL.</p>
              </div>
            </div>

            <div className="cards">
              <article className="metric-card">
                <span>Total de artigos</span>
                <strong>{stats.total_articles}</strong>
                <small>Acervo persistido</small>
              </article>
              <article className="metric-card">
                <span>Termos</span>
                <strong>{indexingOverview.terms}</strong>
                <small>Vocabulário invertido</small>
              </article>
              <article className="metric-card">
                <span>Ocorrências</span>
                <strong>{indexingOverview.occurrences}</strong>
                <small>Postings persistidos</small>
              </article>
              <article className="metric-card">
                <span>Autores</span>
                <strong>{stats.total_authors}</strong>
                <small>Autores vinculados a artigos</small>
              </article>
            </div>

            <div className="benchmark-panel">
              <div className="section-heading">
                <div>
                  <h3>Benchmark de paralelismo</h3>
                  <p>Separa processamento paralelo, persistência MySQL e tempo fim-a-fim.</p>
                </div>
                <button
                  className="primary compact"
                  onClick={handleBenchmark}
                  disabled={benchmarkLoading}
                >
                  {benchmarkLoading ? 'Executando...' : 'Executar benchmark'}
                </button>
              </div>

              {benchmarkReport ? (
                <>
                  <div className="benchmark-summary-grid">
                    <article>
                      <span>Melhor speedup de processamento</span>
                      <strong>{Math.max(...benchmarkReport.results.map((item) => item.processing_speedup || 0)).toFixed(2)}x</strong>
                      <small>Etapa onde as goroutines atuam</small>
                    </article>
                    <article>
                      <span>Maior participação do MySQL</span>
                      <strong>{(Math.max(...benchmarkReport.results.map((item) => item.database_share || 0)) * 100).toFixed(1)}%</strong>
                      <small>Parcela serial do tempo total</small>
                    </article>
                  </div>

                  <div className="benchmark-table benchmark-table-detailed">
                    <div className="benchmark-head">
                      <span>Workers</span>
                      <span>Processamento</span>
                      <span>Speedup proc.</span>
                      <span>Eficiência proc.</span>
                      <span>MySQL</span>
                      <span>Total</span>
                      <span>Speedup total</span>
                      <span>% MySQL</span>
                      <span>Falhas</span>
                    </div>
                    {benchmarkReport.results.map((item) => (
                      <div className="benchmark-row" key={item.workers}>
                        <strong>{item.workers}</strong>
                        <span>{item.processing_ms} ms</span>
                        <span>{item.processing_speedup ? `${item.processing_speedup.toFixed(2)}x` : '—'}</span>
                        <span>{item.processing_efficiency ? `${(item.processing_efficiency * 100).toFixed(1)}%` : '—'}</span>
                        <span>{item.database_ms} ms</span>
                        <span>{item.duration_ms} ms</span>
                        <span>{item.total_speedup ? `${item.total_speedup.toFixed(2)}x` : '—'}</span>
                        <span>{item.database_share ? `${(item.database_share * 100).toFixed(1)}%` : '0.0%'}</span>
                        <span>{item.failed}</span>
                      </div>
                    ))}
                  </div>

                  <div className="benchmark-explanation">
                    <div>
                      <strong>Processamento</strong>
                      <span>Leitura do PDF, extração, normalização, tokenização e índice local.</span>
                    </div>
                    <div>
                      <strong>MySQL</strong>
                      <span>Persistência de termos/postings e recálculo de document frequency.</span>
                    </div>
                    <div>
                      <strong>Tempo total</strong>
                      <span>Soma das duas etapas medidas pelo benchmark acadêmico.</span>
                    </div>
                  </div>
                  <div className="notice">{benchmarkReport.note}</div>
                </>
              ) : (
                <div className="empty-benchmark">
                  Execute o benchmark com vários PDFs para demonstrar o efeito do paralelismo.
                </div>
              )}
            </div>
          </section>
        )}

        {screen === 'logs' && <HistoryPanel isCurator={isCurator} />}
      </section>

      {detailArticle && (
        <div className="modal-backdrop" onClick={() => setDetailArticle(null)}>
          <article className="detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="detail-header">
              <div>
                <span className="eyebrow">ARTIGO #{detailArticle.id}</span>
                <h2>{detailArticle.title}</h2>
              </div>
              <button className="icon-button" onClick={() => setDetailArticle(null)}>
                ×
              </button>
            </div>

            <div className="detail-grid">
              <Detail label="Autores" value={detailArticle.authors || 'Não informado'} />
              <Detail label="Fonte" value={detailArticle.source_name || 'Não informada'} />
              <Detail label="Idioma" value={detailArticle.language_code || 'Não informado'} />
              <Detail label="Publicação" value={detailArticle.publication_date || 'Não informada'} />
              <Detail label="Status" value={detailArticle.index_status} />
              <Detail label="Arquivo" value={detailArticle.filename || 'Sem arquivo'} />
              <Detail label="DOI" value={detailArticle.doi || 'Não informado'} />
              <Detail label="External ID" value={detailArticle.external_id || 'Não informado'} />
            </div>

            <div className="description-box">
              <strong>Descrição</strong>
              <p>{detailArticle.description || 'Nenhuma descrição cadastrada.'}</p>
            </div>

            {isCurator && (
              <div className="modal-actions">
                <button className="secondary" onClick={() => startEdit(detailArticle)}>
                  Editar metadados
                </button>
                <button className="danger" onClick={() => deleteArticle(detailArticle.id)}>
                  Excluir artigo
                </button>
              </div>
            )}
          </article>
        </div>
      )}
    </main>
  )
}

type ChartSeries = {
  name: string
  color: string
  values: number[]
  dashed?: boolean
  area?: boolean
}

function LineChart({
  labels,
  series,
  ariaLabel,
}: {
  labels: string[]
  series: ChartSeries[]
  ariaLabel: string
}) {
  const width = 600
  const height = 220
  const margin = { top: 14, right: 18, bottom: 30, left: 44 }
  const plotWidth = width - margin.left - margin.right
  const plotHeight = height - margin.top - margin.bottom

  const maxValue = series.reduce((max, item) => Math.max(max, ...item.values), 1)
  const yMax = Math.ceil(maxValue)
  const yTicks = [0, yMax / 2, yMax]

  const xFor = (index: number) =>
    labels.length === 1
      ? margin.left + plotWidth / 2
      : margin.left + (index / (labels.length - 1)) * plotWidth
  const yFor = (value: number) => margin.top + plotHeight - (value / yMax) * plotHeight

  const labelStep = Math.max(1, Math.ceil(labels.length / 6))
  const lastIndex = labels.length - 1
  const shownLabels = new Set<number>()
  for (let i = 0; i < labels.length; i += labelStep) shownLabels.add(i)
  if (!shownLabels.has(lastIndex)) {
    const previous = Math.max(...Array.from(shownLabels))
    if (lastIndex - previous < labelStep) shownLabels.delete(previous)
    shownLabels.add(lastIndex)
  }
  const baseline = yFor(0)
  const showDots = labels.length <= 14
  const formatValue = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2))

  return (
    <>
      <svg
        className="line-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
      >
        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              className="chart-grid"
              x1={margin.left}
              x2={width - margin.right}
              y1={yFor(tick)}
              y2={yFor(tick)}
            />
            <text className="chart-axis" x={margin.left - 8} y={yFor(tick) + 4} textAnchor="end">
              {Number.isInteger(tick) ? tick : tick.toFixed(1)}
            </text>
          </g>
        ))}

        {labels.map((label, index) =>
          shownLabels.has(index) ? (
            <text
              key={`${label}-${index}`}
              className="chart-axis"
              x={xFor(index)}
              y={height - 8}
              textAnchor={index === lastIndex && labels.length > 1 ? 'end' : 'middle'}
            >
              {label}
            </text>
          ) : null,
        )}

        {series.map((item) => {
          const points = item.values.map((value, index) => `${xFor(index)},${yFor(value)}`)

          return (
            <g key={item.name}>
              {item.area && labels.length > 1 && (
                <polygon
                  points={`${xFor(0)},${baseline} ${points.join(' ')} ${xFor(labels.length - 1)},${baseline}`}
                  fill={item.color}
                  opacity="0.12"
                />
              )}
              {labels.length > 1 && (
                <polyline
                  points={points.join(' ')}
                  fill="none"
                  stroke={item.color}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={item.dashed ? '6 5' : undefined}
                />
              )}
              {showDots &&
                item.values.map((value, index) => (
                  <circle
                    key={index}
                    cx={xFor(index)}
                    cy={yFor(value)}
                    r="3.5"
                    fill={item.color}
                  >
                    <title>{`${item.name} (${labels[index]}): ${formatValue(value)}`}</title>
                  </circle>
                ))}
            </g>
          )
        })}
      </svg>

      <div className="chart-legend">
        {series.map((item) => (
          <span key={item.name}>
            <i style={{ background: item.color }} />
            {item.name}
          </span>
        ))}
      </div>
    </>
  )
}

function ParallelPerformance({ report }: { report: BenchmarkReport }) {
  const results = report.results || []

  if (results.length === 0) {
    return <p className="bar-empty">O benchmark não retornou resultados.</p>
  }

  const best = results.reduce((top, item) =>
    item.processing_speedup > top.processing_speedup ? item : top,
  )

  return (
    <>
      <LineChart
        labels={results.map((item) => String(item.workers))}
        series={[
          {
            name: 'Ideal (linear)',
            color: '#9aa5b8',
            values: results.map((item) => item.workers),
            dashed: true,
          },
          {
            name: 'Processamento',
            color: '#2f9e6f',
            values: results.map((item) => item.processing_speedup),
          },
          {
            name: 'Total (com MySQL)',
            color: '#3472df',
            values: results.map((item) => item.total_speedup),
          },
        ]}
        ariaLabel="Speedup da indexação em função do número de workers"
      />
      <p className="chart-note">
        Eixo horizontal: número de workers. Melhor speedup de processamento:{' '}
        <strong>{best.processing_speedup.toFixed(2)}x</strong> com {best.workers}{' '}
        {best.workers === 1 ? 'worker' : 'workers'}.
      </p>
    </>
  )
}

function IndexProgress({ overview }: { overview: IndexingOverview }) {
  const segments = [
    { key: 'indexed', label: 'Indexados', value: overview.indexed },
    { key: 'processing', label: 'Em processamento', value: overview.processing },
    { key: 'pending', label: 'Pendentes', value: overview.pending },
    { key: 'error', label: 'Com erro', value: overview.errors },
  ]
  const total = segments.reduce((sum, segment) => sum + segment.value, 0)

  if (total === 0) {
    return <p className="bar-empty">Nenhum artigo cadastrado.</p>
  }

  const percent = Math.round((overview.indexed / total) * 100)

  return (
    <>
      <div className="index-progress-head">
        <strong>{percent}%</strong>
        <span>
          dos artigos estão indexados ({overview.indexed} de {total})
        </span>
      </div>

      <div className="progress-bar">
        {segments
          .filter((segment) => segment.value > 0)
          .map((segment) => (
            <div
              key={segment.key}
              className={`seg-${segment.key}`}
              style={{ width: `${(segment.value / total) * 100}%` }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))}
      </div>

      <div className="progress-legend">
        {segments.map((segment) => (
          <span key={segment.key}>
            <i className={`seg-${segment.key}`} />
            {segment.label}: <strong>{segment.value}</strong>
          </span>
        ))}
      </div>
    </>
  )
}

function BarList({
  items,
  emptyText,
}: {
  items: { label: string; value: number }[]
  emptyText: string
}) {
  if (items.length === 0) {
    return <p className="bar-empty">{emptyText}</p>
  }

  const max = Math.max(...items.map((item) => item.value))

  return (
    <ul className="bar-list">
      {items.map((item) => (
        <li key={item.label}>
          <span className="bar-label" title={item.label}>
            {item.label}
          </span>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${(item.value / max) * 100}%` }} />
          </div>
          <strong className="bar-value">{item.value}</strong>
        </li>
      ))}
    </ul>
  )
}

function formatarData(data: string) {
  if (!data) return '—'
  const [dataParte, horaParte] = data.split('T')
  const [ano, mes, dia] = dataParte.split('-')
  if (!ano || !mes || !dia) return '—'

  const dataFormatada = `${dia}/${mes}/${ano}`

  return horaParte
    ? `${dataFormatada} ${horaParte.substring(0, 5)}`
    : dataFormatada
}

function ArticleList({
  articles,
  isCurator,
  onOpen,
  onDelete,
  onExport,
  exportingId,
  articleLimit
}: {
  articles: ArticleSummary[]
  isCurator: boolean
  onOpen: (id: number) => void
  onDelete?: (id: number) => void
  onExport?: (id: number) => void
  exportingId?: number | null
  articleLimit?: number | null
}) {
  if (articles.length === 0) {
    return (
      <div className="empty-state">
        <strong>Nenhum artigo encontrado.</strong>
        <span>Importe um PDF ou ajuste sua pesquisa.</span>
      </div>
    )
  }

  return (
    <div className="article-list">
      {(articleLimit ? articles.slice(0, articleLimit) : articles).map((article) => (
        <article className="article-row" key={article.id}>
          <div className="article-main">
            <div className="article-badges">
              <span className="badge">{article.source_name || 'sem fonte'}</span>
              <span className={`status-badge ${article.index_status.toLowerCase()}`}>
                {article.index_status}
              </span>
              {'score' in article && typeof (article as any).score === 'number' && (
                <span className="score-badge">BM25 {(article as any).score.toFixed(3)}</span>
              )}
            </div>
            <h3>{article.title}</h3>
            <p style={{ marginTop: '1vh' }}>
              {article.authors || 'Autores não informados'}
              {article.publication_date ? ` • ${formatarData(article.publication_date)}` : ''}
              <br />
              {`Importado em: ${formatarData(article.created_at)}`}
            </p>
            {'matched_terms' in article && (article as any).matched_terms && (
              <small className="matched-terms">
                Termos: {(article as any).matched_terms}
              </small>
            )}
          </div>

          <div className="article-actions">
            {onExport && (
              <button
                className="secondary small"
                disabled={exportingId === article.id}
                onClick={() => onExport(article.id)}
              >
                {exportingId === article.id ? 'Exportando...' : 'Exportar'}
              </button>
            )}
            <button className="secondary small" onClick={() => onOpen(article.id)}>
              Detalhes
            </button>
            {isCurator && onDelete && (
              <button className="danger ghost small" onClick={() => onDelete(article.id)}>
                Excluir
              </button>
            )}
          </div>
        </article>
      ))}
    </div>
  )
}

type DbStatusProps = {
  online: boolean
  checking: boolean
  label: string
  onReconnect: () => void
  onSettings?: () => void // somente na tela de login
}

function DatabaseStatus({ online, checking, label, onReconnect, onSettings }: DbStatusProps) {
  return (
    <div className="database-status">
      <span className={`database-pill ${online ? 'online' : 'offline'}`}>
        <span />
        {label}
      </span>
      <button
        type="button"
        className={`database-refresh ${checking ? 'spinning' : ''}`}
        onClick={onReconnect}
        disabled={checking}
        title="Tentar reconectar ao banco"
        aria-label="Tentar reconectar ao banco"
      >
        ↻
      </button>
      {onSettings && (
        <button
          type="button"
          className="database-refresh"
          onClick={onSettings}
          disabled={checking}
          title="Configurar conexão com o banco"
          aria-label="Configurar conexão com o banco"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      )}
    </div>
  )
}

function ArticleForm({
  title,
  description,
  form,
  setForm,
  sources,
  selectedFile,
  onSelectPDF,
  onSubmit,
  loading,
  submitLabel,
  onCancel,
}: {
  title: string
  description: string
  form: typeof emptyArticleForm
  setForm: React.Dispatch<React.SetStateAction<typeof emptyArticleForm>>
  sources: ArticleSource[]
  selectedFile?: { name: string; size: number } | null
  onSelectPDF?: () => void
  onSubmit: (event: FormEvent) => void
  loading: boolean
  submitLabel: string
  onCancel?: () => void
}) {
  return (
    <section className="page-card">
      <div className="section-heading">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>

      <form className="article-form" onSubmit={onSubmit}>
        {onSelectPDF && (
          <div className="file-picker">
            <div>
              <strong>{selectedFile?.name || 'Nenhum PDF selecionado'}</strong>
              <span>
                {selectedFile
                  ? formatBytes(selectedFile.size)
                  : 'Selecione um arquivo PDF local'}
              </span>
            </div>
            <button className="secondary" type="button" onClick={onSelectPDF}>
              Selecionar PDF
            </button>
          </div>
        )}

        <div className="form-grid two">
          <label>
            Título *
            <input
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="Título do artigo"
            />
          </label>

          <label>
            Fonte *
            <select
              value={form.sourceId || ''}
              onChange={(event) =>
                setForm({ ...form, sourceId: Number(event.target.value) })
              }
            >
              <option value="">Selecione...</option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label>
          Autores
          <input
            value={form.authors}
            onChange={(event) => setForm({ ...form, authors: event.target.value })}
            placeholder="João Silva, Maria Santos"
          />
          <small>Separe os autores por vírgulas.</small>
        </label>

        <label>
          Descrição
          <textarea
            rows={4}
            value={form.description}
            onChange={(event) =>
              setForm({ ...form, description: event.target.value })
            }
            placeholder="Resumo curto ou descrição do documento"
          />
        </label>

        <div className="form-grid three">
          <label>
            Idioma
            <input
              value={form.languageCode}
              onChange={(event) =>
                setForm({ ...form, languageCode: event.target.value })
              }
              placeholder="pt-BR"
            />
          </label>

          <label>
            Data de publicação
            <input
              type="date"
              value={form.publicationDate}
              onChange={(event) =>
                setForm({ ...form, publicationDate: event.target.value })
              }
            />
          </label>

          <label>
            DOI
            <input
              value={form.doi}
              onChange={(event) => setForm({ ...form, doi: event.target.value })}
              placeholder="10.xxxx/..."
            />
          </label>
        </div>

        <label>
          ID externo
          <input
            value={form.externalId}
            onChange={(event) =>
              setForm({ ...form, externalId: event.target.value })
            }
            placeholder="arXiv:..., PMID..., OpenAlex..."
          />
        </label>

        <div className="form-actions">
          {onCancel && (
            <button className="secondary" type="button" onClick={onCancel}>
              Cancelar
            </button>
          )}
          <button className="primary compact" disabled={loading}>
            {loading ? 'Aguarde...' : submitLabel}
          </button>
        </div>
      </form>
    </section>
  )
}

type PendingUserAction =
  | { type: 'role'; target: User; newRole: string }
  | { type: 'delete'; target: User }

const roleLabels: Record<string, string> = {
  ADMIN: 'Administrador',
  CURADOR: 'Curador',
  PESQUISADOR: 'Pesquisador',
}

function normalizeText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function formatUserDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

function UserManagement({ currentUserId }: { currentUserId: number }) {
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<PendingUserAction | null>(null)
  const [busy, setBusy] = useState(false)

  async function loadUsers(showSpinner = true) {
    if (showSpinner) setLoading(true)
    try {
      setUsers(((await ListUsers()) || []) as User[])
    } catch {
      setMessage('Não foi possível carregar os usuários.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadUsers()
  }, [])

  const filtered = useMemo(() => {
    const terms = normalizeText(query).split(/\s+/).filter(Boolean)
    if (terms.length === 0) return users

    return users.filter((u) => {
      const haystack = normalizeText(
        [
          u.id,
          u.name,
          u.email,
          formatUserDate(u.created_at),
          roleLabels[u.role] ?? '',
          u.role,
        ].join(' '),
      )
      return terms.every((term) => haystack.includes(term))
    })
  }, [users, query])

  async function runPending() {
    if (!pending) return
    setBusy(true)
    setMessage('')

    try {
      const response =
        pending.type === 'role'
          ? await UpdateUserRole(pending.target.id, pending.newRole)
          : await DeleteUser(pending.target.id)

      setMessage(response.message)
      if (response.success) await loadUsers(false)
    } catch {
      setMessage('Não foi possível concluir a operação.')
    } finally {
      setBusy(false)
      setPending(null)
    }
  }

  return (
    <section className="page-card">

      <input
        className="users-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Buscar por id, nome, email, data ou função..."
      />
      <small className="users-count">
        {filtered.length} de {users.length} usuário(s)
      </small>

      {message && <div className="workspace-message">{message}</div>}

      {loading ? (
        <div className="empty-state">
          <strong>Carregando usuários...</strong>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <div>
            <strong>Nenhum usuário encontrado.</strong>
            <span>Ajuste os termos da busca.</span>
          </div>
        </div>
      ) : (
        <div className="users-table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Nome</th>
                <th>Email</th>
                <th>Criado em</th>
                <th>Função</th>
                <th className="users-actions-col">Ações</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => {
                const isProtected = u.role === 'ADMIN'

                return (
                  <tr key={u.id}>
                    <td>{u.id}</td>
                    <td>
                      <strong>{u.name}</strong>
                      {u.id === currentUserId && <span className="users-you">você</span>}
                    </td>
                    <td>{u.email}</td>
                    <td>{formatUserDate(u.created_at)}</td>
                    <td className='users-role-col'>
                      {isProtected ? (
                        <span className="badge admin">Administrador</span>
                      ) : (
                        <select
                          value={u.role}
                          disabled={busy}
                          aria-label={`Função de ${u.name}`}
                          onChange={(event) =>
                            setPending({
                              type: 'role',
                              target: u,
                              newRole: event.target.value,
                            })
                          }
                        >
                          <option value="PESQUISADOR">Pesquisador</option>
                          <option value="CURADOR">Curador</option>
                        </select>
                      )}
                    </td>
                    <td className="users-actions-col">
                      {isProtected ? (
                        <button className="secondary ghost small" style={{ cursor: 'not-allowed' }} disabled>Protegido</button>
                      ) : (
                        <button
                          className="danger ghost small"
                          disabled={busy}
                          onClick={() => setPending({ type: 'delete', target: u })}
                        >
                          Excluir
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {pending && (
        <div className="admin-setup-overlay confirm">
          <div className="admin-setup-card small" role="alertdialog" aria-modal="true">
            {pending.type === 'role' ? (
              <>
                <h2>Alterar função?</h2>
                <p>
                  A função de <strong>{pending.target.name}</strong> passará de{' '}
                  <strong>{roleLabels[pending.target.role] ?? pending.target.role}</strong>{' '}
                  para <strong>{roleLabels[pending.newRole] ?? pending.newRole}</strong>.
                </p>
              </>
            ) : (
              <>
                <h2>Excluir usuário?</h2>
                <p>
                  A conta de <strong>{pending.target.name}</strong> ({pending.target.email})
                  será excluída permanentemente. Os artigos que ela importou continuam no
                  acervo, apenas sem responsável. Esta ação não pode ser desfeita.
                </p>
              </>
            )}

            <div className="admin-setup-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setPending(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={pending.type === 'delete' ? 'danger' : 'primary'}
                disabled={busy}
                onClick={runPending}
              >
                {busy
                  ? 'Aguarde...'
                  : pending.type === 'delete'
                    ? 'Excluir'
                    : 'Confirmar alteração'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="detail-item">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function screenTitle(screen: Screen) {
  const titles: Record<Screen, string> = {
    dashboard: 'Visão geral',
    search: 'Pesquisa',
    articles: 'Artigos',
    import: 'Importar artigo',
    indexing: 'Indexação',
    metrics: 'Métricas',
    logs: 'Histórico',
    edit: 'Editar artigo',
    users: 'Gestão de Usuários'
  }
  return titles[screen]
}

function screenSubtitle(screen: Screen, role: string) {
  if (screen === 'dashboard') return `Olá. Perfil ativo: ${role}.`
  if (screen === 'search') return 'Consulte o acervo científico do Concordia.'
  if (screen === 'articles') return 'Gerencie documentos, fontes e metadados.'
  if (screen === 'import') return 'Adicione PDFs ao acervo de forma controlada.'
  if (screen === 'edit') return 'Atualize os metadados persistidos no MySQL.'
  if (screen === 'indexing') return 'Prepare o acervo para o motor de busca paralelo.'
  if (screen === 'logs') return 'Acompanhe as operações registradas no sistema.'
  if (screen === 'users') return 'Consulte quem tem acesso ao Concordia, altere perfis e remova contas.'
  return 'Indicadores do acervo e da indexação.'
}

function formatBytes(value: number) {
  if (!value) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(
    Math.floor(Math.log(value) / Math.log(1024)),
    units.length - 1,
  )
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

export default App
