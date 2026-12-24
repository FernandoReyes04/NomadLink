import React, { useCallback, useEffect, useState } from 'react'
import { Activity, FolderOpen, LogOut, Moon, Settings, Sun, Wifi } from 'lucide-react'
import { apiFetch, getToken, setToken } from './api'
import { DashboardMonitor } from './components/DashboardMonitor'
import { FilePortal } from './components/FilePortal'
import { SetupWizard } from './components/SetupWizard'
import { Alert, Metrics, PublicConfig, SyncStatus, TailscaleStatus } from './types'

export default function App() {
  const [loading, setLoading] = useState(true)
  const [config, setConfig] = useState<PublicConfig | null>(null)
  const [authenticated, setAuthenticated] = useState(false)
  const [driveMounted, setDriveMounted] = useState(false)
  const [tab, setTab] = useState<'monitor' | 'files' | 'setup'>('monitor')

  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [sync, setSync] = useState<SyncStatus | null>(null)
  const [tailscale, setTailscale] = useState<TailscaleStatus | null>(null)
  const [wsConnected, setWsConnected] = useState(false)
  const [lastFileEvent, setLastFileEvent] = useState(0)
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('p2p_theme') === 'dark')

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode)
    localStorage.setItem('p2p_theme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  // Login
  const [loginUser, setLoginUser] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [loginErr, setLoginErr] = useState('')

  const loadStatus = useCallback(async () => {
    try {
      const st = await apiFetch<{
        config: PublicConfig
        authenticated: boolean
        driveMounted: boolean
      }>('/api/status')
      setConfig(st.config)
      setAuthenticated(st.authenticated)
      setDriveMounted(st.driveMounted)
      if (st.config.username) setLoginUser(st.config.username)

      const ts = await apiFetch<TailscaleStatus>('/api/tailscale').catch(() => null)
      setTailscale(ts)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  // WebSocket en tiempo real
  useEffect(() => {
    if (!config?.configured || !authenticated) return

    let ws: WebSocket | null = null
    let timer: number | null = null
    let closed = false

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const tok = encodeURIComponent(getToken())
      ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${tok}`)

      ws.onopen = () => setWsConnected(true)
      ws.onclose = () => {
        setWsConnected(false)
        if (!closed) {
          timer = window.setTimeout(connect, 3000)
        }
      }
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data)
          if (msg.type === 'metrics') setMetrics(msg.data)
          if (msg.type === 'alerts') setAlerts(msg.data || [])
          if (msg.type === 'alert') setAlerts((prev) => [msg.data, ...prev].slice(0, 50))
          if (msg.type === 'sync_status') {
            setSync(msg.data)
            if (msg.data?.filesSynced > 0) setLastFileEvent(Date.now())
          }
          if (msg.type === 'file_changed') setLastFileEvent(Date.now())
        } catch {
          // ignorar
        }
      }
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [config?.configured, authenticated])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginErr('')
    try {
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username: loginUser, password: loginPass }),
      })
      setToken(res.token)
      setAuthenticated(true)
      setConfig(res.config)
    } catch (err: any) {
      setLoginErr(err.message)
    }
  }

  if (loading || !config) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm font-medium">
        Iniciando P2P...
      </div>
    )
  }

  if (!config.configured || tab === 'setup') {
    return (
      <SetupWizard
        initialConfig={config}
        onComplete={(newCfg) => {
          setConfig(newCfg)
          setAuthenticated(true)
          setTab('monitor')
          loadStatus()
        }}
      />
    )
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <form onSubmit={handleLogin} className="w-full max-w-sm glass-modal rounded-3xl p-7 space-y-5">
          <div className="flex items-center gap-3.5">
            <img src="/icon.svg" alt="P2P" className="w-11 h-11 rounded-2xl shadow-md" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 tracking-tight leading-tight">P2P</h1>
              <p className="text-xs text-slate-500">Peer-to-Peer · {config.deviceName}</p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Usuario</label>
              <input
                value={loginUser}
                onChange={(e) => setLoginUser(e.target.value)}
                placeholder="Tu usuario"
                className="w-full px-4 py-2.5 rounded-2xl glass-input text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Contraseña</label>
              <input
                type="password"
                value={loginPass}
                onChange={(e) => setLoginPass(e.target.value)}
                autoFocus
                placeholder="••••••••"
                className="w-full px-4 py-2.5 rounded-2xl glass-input text-sm text-slate-900"
              />
            </div>
          </div>

          {loginErr && (
            <div className="px-3.5 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {loginErr}
            </div>
          )}

          <button type="submit" className="w-full py-2.5 rounded-full glass-btn-primary text-sm font-semibold">
            Iniciar Sesión
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Topbar Liquid Glass */}
      <header className="sticky top-0 z-30 bg-white/70 dark:bg-slate-900/75 backdrop-blur-2xl border-b border-slate-200/80 dark:border-slate-800 shadow-[0_1px_12px_rgba(15,23,42,0.04)]">
        <div className="w-full px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="P2P" className="w-9 h-9 rounded-xl shadow-sm" />
            <div>
              <div className="font-bold text-slate-900 dark:text-white text-sm tracking-tight leading-tight flex items-center gap-1.5">
                P2P
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                  Peer-to-Peer
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {config.role === 'server' ? 'Modo Servidor' : 'Modo Cliente + Respaldo'}
              </div>
            </div>
          </div>

          {/* Segmented Control estilo Tahoe */}
          <nav className="flex items-center gap-1 bg-slate-200/70 dark:bg-slate-800/80 p-1 rounded-full border border-slate-300/60 dark:border-slate-700 shadow-inner">
            <button
              onClick={() => setTab('monitor')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                tab === 'monitor'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm border border-slate-200/80 dark:border-slate-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Activity className="w-3.5 h-3.5 text-[#0066FF] dark:text-blue-400" /> Monitor y Alertas
            </button>
            <button
              onClick={() => setTab('files')}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                tab === 'files'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm border border-slate-200/80 dark:border-slate-600'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#0066FF] dark:text-blue-400" /> Archivos
            </button>
          </nav>

          <div className="flex items-center gap-2">
            {tailscale?.running && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> {tailscale.selfIp}
              </span>
            )}

            {/* Switch Modo Claro / Oscuro */}
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full glass-btn-secondary text-xs font-semibold"
              title={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            >
              {darkMode ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Claro</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-700" />
                  <span className="hidden sm:inline">Oscuro</span>
                </>
              )}
            </button>

            <button
              onClick={() => setTab('setup')}
              className="p-2 rounded-full glass-btn-secondary text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              title="Configuración y Enlace"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setToken('')
                setAuthenticated(false)
              }}
              className="p-2 rounded-full glass-btn-secondary text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400"
              title="Cerrar sesión"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full px-6 py-6">
        {tab === 'monitor' ? (
          <DashboardMonitor
            config={config}
            metrics={metrics}
            alerts={alerts}
            sync={sync}
            tailscale={tailscale}
            driveMounted={driveMounted}
            onRefreshStatus={loadStatus}
          />
        ) : (
          <FilePortal lastFileEvent={lastFileEvent} sharedDir={config.sharedDir} />
        )}
      </main>
    </div>
  )
}
