import React, { useCallback, useEffect, useState } from 'react'
import { Activity, FolderOpen, HardDrive, LogOut, Settings, Wifi } from 'lucide-react'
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
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Iniciando NomadLink...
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
      <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm bg-slate-900/90 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl"
        >
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-6 h-6 text-indigo-400" />
            <div>
              <h1 className="text-lg font-bold text-white">NomadLink</h1>
              <p className="text-xs text-slate-400">{config.deviceName}</p>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Usuario</label>
            <input
              value={loginUser}
              onChange={(e) => setLoginUser(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Contraseña</label>
            <input
              type="password"
              value={loginPass}
              onChange={(e) => setLoginPass(e.target.value)}
              autoFocus
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>

          {loginErr && <div className="text-xs text-rose-400">{loginErr}</div>}

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition"
          >
            Entrar al Portal
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Topbar */}
      <header className="sticky top-0 z-30 bg-slate-950/85 backdrop-blur border-b border-slate-800">
        <div className="w-full px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center">
              <HardDrive className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <div className="font-bold text-white text-sm leading-tight">NomadLink</div>
              <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                {config.role === 'laptop' ? 'Modo Laptop Servidor' : 'Modo Torre + Respaldo'}
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setTab('monitor')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === 'monitor' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Activity className="w-3.5 h-3.5" /> Monitor y Alertas
            </button>
            <button
              onClick={() => setTab('files')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                tab === 'files' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" /> Portal de Archivos
            </button>
          </nav>

          <div className="flex items-center gap-2">
            {tailscale?.running && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
                <Wifi className="w-3.5 h-3.5" /> {tailscale.selfIp}
              </span>
            )}
            <button
              onClick={() => setTab('setup')}
              className="p-2 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white"
              title="Reconfigurar asistente"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setToken('')
                setAuthenticated(false)
              }}
              className="p-2 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-rose-300"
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
