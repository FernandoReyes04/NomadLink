import React, { useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Battery,
  BatteryCharging,
  Bell,
  CheckCircle2,
  Cpu,
  Folder,
  FolderOpen,
  HardDrive,
  Lock,
  Moon,
  Network,
  Plus,
  Power,
  RefreshCw,
  Shield,
  Trash2,
  Unplug,
  Wrench,
} from 'lucide-react'
import { apiFetch, formatUptime } from '../api'
import { Alert, Metrics, PublicConfig, SharedFolder, SyncStatus, TailscaleStatus } from '../types'

interface Props {
  config: PublicConfig
  metrics: Metrics | null
  alerts: Alert[]
  sync: SyncStatus | null
  tailscale: TailscaleStatus | null
  driveMounted: boolean
  onRefreshStatus: () => void
}

export const DashboardMonitor: React.FC<Props> = ({
  config,
  metrics,
  alerts,
  sync,
  tailscale,
  driveMounted,
  onRefreshStatus,
}) => {
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [monitorTarget, setMonitorTarget] = useState<'remote' | 'local'>('remote')
  const [quickFolders, setQuickFolders] = useState<SharedFolder[]>([])

  useEffect(() => {
    if (config.role === 'server') {
      apiFetch<{ folders: SharedFolder[] }>('/api/system/quick-folders')
        .then((res) => setQuickFolders(res.folders || []))
        .catch(() => {})
    }
  }, [config.role])

  const saveSharedFolders = async (next: SharedFolder[]) => {
    if (next.length === 0) {
      setActionMsg({ type: 'err', text: 'Debe quedar al menos una carpeta enlazada.' })
      return
    }
    setBusy(true)
    setActionMsg(null)
    try {
      await apiFetch('/api/config', {
        method: 'POST',
        body: JSON.stringify({ sharedFolders: next }),
      })
      setActionMsg({ type: 'ok', text: 'Carpetas enlazadas actualizadas.' })
      onRefreshStatus()
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  const addQuickFolder = (qf: SharedFolder) => {
    const cur = config.sharedFolders || []
    if (cur.some((f) => f.path.toLowerCase() === qf.path.toLowerCase())) return
    saveSharedFolders([...cur, qf])
  }

  const pickAndAddFolder = async () => {
    setBusy(true)
    try {
      const res = await apiFetch<{ cancelled: boolean; path: string }>('/api/system/pick-folder', { method: 'POST' })
      if (!res.cancelled && res.path) {
        const cur = config.sharedFolders || []
        if (!cur.some((f) => f.path.toLowerCase() === res.path.toLowerCase())) {
          const base = res.path.split(/[\\/]/).filter(Boolean).pop() || `Disco_${res.path[0]}`
          let name = base
          if (cur.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
            name = `${base}_${cur.length + 1}`
          }
          await saveSharedFolders([...cur, { name, path: res.path }])
        }
      }
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  // En modo Cliente, el usuario puede alternar entre monitorear el Servidor remoto o Este Equipo (Cliente)
  const canViewRemote = config.role === 'client' && !!sync?.remoteMetrics
  const showingRemote = canViewRemote && monitorTarget === 'remote'
  const activeMetrics = showingRemote ? sync!.remoteMetrics! : metrics
  const activeAlerts = showingRemote && sync?.remoteAlerts?.length ? sync.remoteAlerts : alerts

  const runAction = async (url: string, body?: any, okText?: string) => {
    setBusy(true)
    setActionMsg(null)
    try {
      const res = await apiFetch(url, { method: 'POST', body: body ? JSON.stringify(body) : undefined })
      setActionMsg({ type: 'ok', text: res.message || okText || 'Acción ejecutada correctamente' })
      onRefreshStatus()
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err.message })
    } finally {
      setBusy(false)
    }
  }

  const davAddress = tailscale?.selfIp
    ? `http://${tailscale.selfIp}:${config.port}/dav`
    : `http://127.0.0.1:${config.port}/dav`

  return (
    <div className="space-y-6">
      {/* Banner superior */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-indigo-400 font-semibold">
            {showingRemote
              ? 'Monitoreando Servidor Remoto en Tiempo Real'
              : config.role === 'server'
              ? 'Equipo Servidor Principal (Tiempo Real)'
              : 'Este Equipo — Modo Cliente (Tiempo Real)'}
          </div>
          <div className="text-sm text-slate-400 mt-0.5 flex flex-wrap items-center gap-3">
            <span>
              Equipo: <strong className="text-slate-200">{showingRemote ? config.remoteUrl : config.deviceName}</strong>
            </span>
            {tailscale?.selfIp && (
              <span>
                Tailscale IP: <code className="bg-slate-800 px-1.5 py-0.5 rounded text-emerald-300">{tailscale.selfIp}</code>
              </span>
            )}
            {activeMetrics && <span>Encendido hace: {formatUptime(activeMetrics.uptimeSec)}</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {config.role === 'client' && (
            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
              <button
                onClick={() => setMonitorTarget('remote')}
                disabled={!canViewRemote}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  showingRemote
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white disabled:opacity-40'
                }`}
              >
                Servidor Remoto
              </button>
              <button
                onClick={() => setMonitorTarget('local')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  !showingRemote ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Este Equipo (Cliente)
              </button>
            </div>
          )}

          {config.role === 'client' && (
            <button
              onClick={() => runAction('/api/sync/now', undefined, 'Sincronización iniciada')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sync?.state === 'syncing' ? 'animate-spin' : ''}`} />
              Sincronizar Ahora
            </button>
          )}
        </div>
      </div>

      {actionMsg && (
        <div
          className={`p-3.5 rounded-xl text-sm border ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {/* Tarjetas de métricas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Batería */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Batería y Energía</span>
            {activeMetrics?.battery.acPlugged ? (
              <BatteryCharging className="w-5 h-5 text-emerald-400" />
            ) : (
              <Battery className="w-5 h-5 text-amber-400" />
            )}
          </div>
          {activeMetrics?.battery.hasBattery ? (
            <>
              <div className="text-2xl font-bold text-white">{activeMetrics.battery.percent}%</div>
              <div className="text-xs text-slate-400">
                {activeMetrics.battery.acPlugged ? 'Conectada a corriente (Modo 24/7)' : 'Usando batería'}
              </div>
            </>
          ) : (
            <>
              <div className="text-xl font-bold text-white">Corriente AC</div>
              <div className="text-xs text-slate-400">Sin batería detectada</div>
            </>
          )}
        </div>

        {/* Disco 480GB */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Almacenamiento ({activeMetrics?.diskPath || 'C:\\'})</span>
            <HardDrive className="w-5 h-5 text-indigo-400" />
          </div>
          <div className="text-2xl font-bold text-white">{activeMetrics ? `${activeMetrics.diskFreeGb} GB libres` : '--'}</div>
          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full ${
                (activeMetrics?.diskPercent || 0) > config.alertDiskPct ? 'bg-rose-500' : 'bg-indigo-500'
              }`}
              style={{ width: `${activeMetrics?.diskPercent || 0}%` }}
            />
          </div>
          <div className="text-xs text-slate-400">
            {activeMetrics
              ? `${activeMetrics.diskUsedGb} / ${activeMetrics.diskTotalGb} GB (${activeMetrics.diskPercent}%)`
              : '--'}
          </div>
        </div>

        {/* CPU y RAM */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>CPU y Memoria RAM</span>
            <Cpu className="w-5 h-5 text-sky-400" />
          </div>
          <div className="text-2xl font-bold text-white">{activeMetrics ? `${activeMetrics.cpuPercent}% CPU` : '--'}</div>
          <div className="text-xs text-slate-400">
            RAM: {activeMetrics ? `${activeMetrics.memUsedGb} / ${activeMetrics.memTotalGb} GB (${activeMetrics.memPercent}%)` : '--'}
          </div>
        </div>

        {/* Red en tiempo real */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-slate-400 text-xs">
            <span>Tráfico de Red</span>
            <Network className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="text-lg font-bold text-white">
            ↑ {activeMetrics ? `${activeMetrics.netUpKbs} KB/s` : '--'}
          </div>
          <div className="text-xs text-slate-400">
            ↓ {activeMetrics ? `${activeMetrics.netDownKbs} KB/s` : '--'}
          </div>
        </div>
      </div>

      {/* Panel de Unidad de Red Z:\ y Respaldo Híbrido (Modo Cliente) o Enlace (Modo Servidor) */}
      <div className="grid lg:grid-cols-2 gap-6">
        {config.role === 'client' ? (
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              Unidad de Red ({config.driveLetter}) y Sincronización
            </h3>

            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Estado de sincronización:</span>
                <span
                  className={`font-semibold ${
                    sync?.connected ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {sync?.state === 'syncing'
                    ? 'Sincronizando...'
                    : sync?.connected
                    ? 'Conectado en tiempo real'
                    : 'Modo offline (usando copia local)'}
                </span>
              </div>
              <div className="text-slate-300">{sync?.lastMessage || 'Esperando conexión...'}</div>
              {sync?.lastSyncAt ? (
                <div className="text-slate-500">
                  Último respaldo: {new Date(sync.lastSyncAt).toLocaleTimeString()} · Total archivos: {sync.totalFiles}
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runAction('/api/drive/mount')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
              >
                <HardDrive className="w-3.5 h-3.5" />
                {driveMounted ? `Reconectar ${config.driveLetter}` : `Montar Unidad ${config.driveLetter}`}
              </button>

              {driveMounted && (
                <button
                  onClick={() => runAction('/api/drive/unmount')}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition"
                >
                  <Unplug className="w-3.5 h-3.5" /> Desmontar
                </button>
              )}

              <button
                onClick={() => runAction('/api/drive/prepare-windows')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs transition"
                title="Configura WebClient en Windows 11 para montar WebDAV HTTP hasta 4 GB"
              >
                <Wrench className="w-3.5 h-3.5" /> Preparar Windows para WebDAV
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-indigo-400" />
              Datos de Enlace y Controles del Servidor
            </h3>

            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2 text-xs">
              <div>
                <span className="text-slate-400">URL para enlazar un Cliente / Celular:</span>
                <div className="font-mono text-emerald-300 mt-0.5 select-all">
                  {tailscale?.selfIp ? `http://${tailscale.selfIp}:${config.port}` : `http://127.0.0.1:${config.port}`}
                </div>
              </div>
              <div>
                <span className="text-slate-400">Dirección WebDAV (Unidad Z:\):</span>
                <div className="font-mono text-indigo-300 mt-0.5 select-all">{davAddress}</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runAction('/api/system/power-hybrid', undefined, 'Modo híbrido de tapa cerrada aplicado')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 text-xs font-medium"
              >
                <Power className="w-3.5 h-3.5" />
                {config.hybridPowerSet ? 'Plan Tapa Cerrada: Activo ✓' : 'Activar Plan Tapa Cerrada'}
              </button>

              <button
                onClick={() =>
                  runAction(
                    '/api/system/autostart',
                    { enable: !config.autoStartSet },
                    !config.autoStartSet ? 'Inicio automático activado' : 'Inicio automático desactivado'
                  )
                }
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                Auto-arranque: {config.autoStartSet ? 'ON' : 'OFF'}
              </button>

              <button
                onClick={() => runAction('/api/system/lock', undefined, 'Pantalla bloqueada')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
              >
                <Lock className="w-3.5 h-3.5" /> Bloquear
              </button>

              <button
                onClick={() => {
                  if (window.confirm('¿Suspender este equipo servidor ahora? Perderás acceso remoto hasta que vuelva a encenderse.')) {
                    runAction('/api/system/suspend')
                  }
                }}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs"
              >
                <Moon className="w-3.5 h-3.5" /> Suspender
              </button>
            </div>

            {/* Gestión en vivo de carpetas enlazadas */}
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-300">
                  Carpetas Enlazadas ({config.sharedFolders?.length || 0})
                </span>
                <button
                  onClick={pickAndAddFolder}
                  disabled={busy}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Agregar carpeta
                </button>
              </div>

              {quickFolders.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {quickFolders.map((qf) => {
                    const added = (config.sharedFolders || []).some((f) => f.path.toLowerCase() === qf.path.toLowerCase())
                    return (
                      <button
                        key={qf.path}
                        onClick={() => addQuickFolder(qf)}
                        disabled={busy || added}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border transition ${
                          added
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 opacity-70'
                            : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                        }`}
                      >
                        <Plus className="w-3 h-3" /> {qf.name}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                {(config.sharedFolders || []).map((f) => (
                  <div
                    key={f.path}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-semibold text-slate-200 shrink-0">{f.name}</span>
                      <span className="text-slate-500 font-mono truncate">{f.path}</span>
                    </div>
                    {(config.sharedFolders?.length || 0) > 1 && (
                      <button
                        onClick={() => saveSharedFolders((config.sharedFolders || []).filter((x) => x.path !== f.path))}
                        disabled={busy}
                        className="p-1 rounded hover:bg-rose-500/20 text-rose-400 shrink-0"
                        title="Quitar carpeta"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Alertas en tiempo real */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-400" />
            Alertas y Eventos en Tiempo Real
          </h3>

          {activeAlerts.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">
              Todo funciona con normalidad. Aquí aparecerán alertas de batería, cargador o espacio en disco.
            </div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {activeAlerts.map((a) => (
                <div
                  key={a.id}
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                    a.level === 'critical'
                      ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                      : a.level === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : 'bg-slate-950/70 border-slate-800 text-slate-300'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{a.title}</span>
                      <span className="text-[10px] opacity-70">{new Date(a.timestamp).toLocaleTimeString()}</span>
                    </div>
                    <p className="opacity-85 mt-0.5">{a.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
