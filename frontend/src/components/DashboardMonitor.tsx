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
import { GlassModal, GlassModalConfig } from './GlassModal'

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
  const [quickFolders, setQuickFolders] = useState<SharedFolder[]>([])
  const [modal, setModal] = useState<GlassModalConfig | null>(null)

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

  // Regla del Monitor:
  // - En el Servidor: muestra únicamente su propio panel normal de Servidor.
  // - En el Cliente: las tarjetas principales SIEMPRE muestran los datos del Servidor remoto,
  //   y se muestra una barra compacta mínima con los datos de Mi Equipo (Cliente).
  const isClient = config.role === 'client'
  const serverOnline = isClient ? !!sync?.connected && !!sync?.remoteMetrics : true
  const activeMetrics = isClient ? (sync?.remoteMetrics || null) : metrics
  const activeAlerts = isClient ? (sync?.remoteAlerts || []) : alerts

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
      <div className="flex flex-wrap items-center justify-between gap-4 glass-panel rounded-3xl p-5">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-[#0066FF] dark:text-blue-400 font-bold flex items-center gap-2">
            <span>
              {isClient ? 'Estado del Equipo Servidor (En Vivo)' : 'Panel del Equipo Servidor (En Vivo)'}
            </span>
            {isClient && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] ${
                  serverOnline
                    ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                }`}
              >
                {serverOnline ? 'En línea' : 'Sin conexión'}
              </span>
            )}
          </div>
          <div className="text-sm text-slate-600 dark:text-slate-300 mt-1 flex flex-wrap items-center gap-3">
            <span>
              Servidor:{' '}
              <strong className="text-slate-900 dark:text-white">
                {isClient ? config.remoteUrl || 'No configurado' : config.deviceName}
              </strong>
            </span>
            {!isClient && tailscale?.selfIp && (
              <span>
                Tailscale IP:{' '}
                <code className="bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-xs">
                  {tailscale.selfIp}
                </code>
              </span>
            )}
            {activeMetrics && <span>Activo hace: {formatUptime(activeMetrics.uptimeSec)}</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isClient && (
            <button
              onClick={() => runAction('/api/sync/now', undefined, 'Sincronización iniciada')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full glass-btn-emerald text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sync?.state === 'syncing' ? 'animate-spin' : ''}`} />
              Sincronizar Ahora
            </button>
          )}
        </div>
      </div>

      {/* Franja mínima de Mi Equipo (solo visible en Cliente) */}
      {isClient && metrics && (
        <div className="px-5 py-2.5 rounded-2xl glass-panel flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
            <span className="w-2 h-2 rounded-full bg-[#0066FF]" />
            Mi Equipo ({config.deviceName})
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <span>CPU: <strong className="text-slate-900 dark:text-white">{metrics.cpuPercent}%</strong></span>
            <span>RAM: <strong className="text-slate-900 dark:text-white">{metrics.memUsedGb}/{metrics.memTotalGb} GB</strong></span>
            <span>Disco libre: <strong className="text-slate-900 dark:text-white">{metrics.diskFreeGb} GB</strong></span>
            {tailscale?.selfIp && (
              <span>IP: <code className="font-mono text-slate-800 dark:text-slate-200">{tailscale.selfIp}</code></span>
            )}
          </div>
        </div>
      )}

      {actionMsg && (
        <div
          className={`p-4 rounded-2xl text-xs font-semibold border shadow-xs ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {/* Tarjetas de métricas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Batería */}
        <div className="glass-panel rounded-3xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
            <span>Batería y Energía</span>
            {activeMetrics?.battery.acPlugged ? (
              <BatteryCharging className="w-5 h-5 text-emerald-600" />
            ) : (
              <Battery className="w-5 h-5 text-amber-600" />
            )}
          </div>
          {!activeMetrics ? (
            <>
              <div className="text-2xl font-bold text-slate-900 tracking-tight">--</div>
              <div className="text-xs text-slate-500">Esperando datos del servidor...</div>
            </>
          ) : activeMetrics.battery.hasBattery ? (
            <>
              <div className="text-2xl font-bold text-slate-900 tracking-tight">{activeMetrics.battery.percent}%</div>
              <div className="text-xs text-slate-600">
                {activeMetrics.battery.acPlugged ? 'Conectado a corriente (Modo 24/7)' : 'Usando batería'}
              </div>
            </>
          ) : (
            <>
              <div className="text-xl font-bold text-slate-900 tracking-tight">Corriente AC</div>
              <div className="text-xs text-slate-500">Alimentación directa</div>
            </>
          )}
        </div>

        {/* Almacenamiento */}
        <div className="glass-panel rounded-3xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
            <span>Almacenamiento ({activeMetrics?.diskPath || 'C:\\'})</span>
            <HardDrive className="w-5 h-5 text-[#0066FF]" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tracking-tight">
            {activeMetrics ? `${activeMetrics.diskFreeGb} GB libres` : '--'}
          </div>
          <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full ${
                (activeMetrics?.diskPercent || 0) > config.alertDiskPct ? 'bg-red-500' : 'bg-[#0066FF]'
              }`}
              style={{ width: `${activeMetrics?.diskPercent || 0}%` }}
            />
          </div>
          <div className="text-xs text-slate-500">
            {activeMetrics
              ? `${activeMetrics.diskUsedGb} / ${activeMetrics.diskTotalGb} GB (${activeMetrics.diskPercent}%)`
              : '--'}
          </div>
        </div>

        {/* CPU y RAM */}
        <div className="glass-panel rounded-3xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
            <span>CPU y Memoria RAM</span>
            <Cpu className="w-5 h-5 text-slate-700" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tracking-tight">
            {activeMetrics ? `${activeMetrics.cpuPercent}% CPU` : '--'}
          </div>
          <div className="text-xs text-slate-600">
            RAM:{' '}
            {activeMetrics
              ? `${activeMetrics.memUsedGb} / ${activeMetrics.memTotalGb} GB (${activeMetrics.memPercent}%)`
              : '--'}
          </div>
        </div>

        {/* Red en tiempo real */}
        <div className="glass-panel rounded-3xl p-5 space-y-2.5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold">
            <span>Tráfico de Red</span>
            <Network className="w-5 h-5 text-emerald-600" />
          </div>
          <div className="text-xl font-bold text-slate-900 tracking-tight">
            ↑ {activeMetrics ? `${activeMetrics.netUpKbs} KB/s` : '--'}
          </div>
          <div className="text-xs text-slate-600">
            ↓ {activeMetrics ? `${activeMetrics.netDownKbs} KB/s` : '--'}
          </div>
        </div>
      </div>

      {/* Panel de Unidad Z:\ (Cliente) o Enlace + Carpetas (Servidor) + Alertas */}
      <div className="grid lg:grid-cols-2 gap-6">
        {config.role === 'client' ? (
          <div className="glass-panel rounded-3xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-600" />
              Unidad de Red ({config.driveLetter}) y Sincronización
            </h3>

            <div className="p-4 rounded-2xl glass-subpanel space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-medium">Estado de sincronización:</span>
                <span
                  className={`font-bold ${sync?.connected ? 'text-emerald-700' : 'text-amber-700'}`}
                >
                  {sync?.state === 'syncing'
                    ? 'Sincronizando...'
                    : sync?.connected
                    ? 'Conectado en tiempo real'
                    : 'Modo offline (copia local)'}
                </span>
              </div>
              <div className="text-slate-800 font-medium">{sync?.lastMessage || 'Esperando conexión...'}</div>
              {sync?.lastSyncAt ? (
                <div className="text-slate-500">
                  Último respaldo: {new Date(sync.lastSyncAt).toLocaleTimeString()} · Archivos: {sync.totalFiles}
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runAction('/api/drive/mount')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full glass-btn-primary text-xs font-semibold"
              >
                <HardDrive className="w-3.5 h-3.5" />
                {driveMounted ? `Reconectar ${config.driveLetter}` : `Montar Unidad ${config.driveLetter}`}
              </button>

              {driveMounted && (
                <button
                  onClick={() => runAction('/api/drive/unmount')}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full glass-btn-secondary text-xs font-semibold"
                >
                  <Unplug className="w-3.5 h-3.5" /> Desmontar
                </button>
              )}

              <button
                onClick={() => runAction('/api/drive/prepare-windows')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full glass-btn-secondary text-xs font-semibold"
                title="Configura WebClient en Windows 11 para montar WebDAV HTTP hasta 4 GB"
              >
                <Wrench className="w-3.5 h-3.5 text-amber-600" /> Preparar Windows para WebDAV
              </button>
            </div>
          </div>
        ) : (
          <div className="glass-panel rounded-3xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#0066FF]" />
              Datos de Enlace y Controles del Servidor
            </h3>

            <div className="p-4 rounded-2xl glass-subpanel space-y-2.5 text-xs">
              <div>
                <span className="text-slate-500 font-medium">URL para enlazar un Cliente / Celular:</span>
                <div className="font-mono text-slate-900 font-semibold mt-0.5 select-all">
                  {tailscale?.selfIp ? `http://${tailscale.selfIp}:${config.port}` : `http://127.0.0.1:${config.port}`}
                </div>
              </div>
              <div>
                <span className="text-slate-500 font-medium">Dirección WebDAV (Unidad Z:\):</span>
                <div className="font-mono text-[#0066FF] font-semibold mt-0.5 select-all">{davAddress}</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runAction('/api/system/power-hybrid', undefined, 'Modo híbrido de tapa cerrada aplicado')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full glass-btn-primary text-xs font-semibold"
              >
                <Power className="w-3.5 h-3.5" />
                {config.hybridPowerSet ? 'Plan Tapa Cerrada: Activo' : 'Activar Plan Tapa Cerrada'}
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full glass-btn-secondary text-xs font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Auto-arranque: {config.autoStartSet ? 'ON' : 'OFF'}
              </button>

              <button
                onClick={() => runAction('/api/system/lock', undefined, 'Pantalla bloqueada')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full glass-btn-secondary text-xs font-semibold"
              >
                <Lock className="w-3.5 h-3.5" /> Bloquear
              </button>

              <button
                onClick={() =>
                  setModal({
                    mode: 'confirm',
                    title: 'Suspender Servidor',
                    description:
                      '¿Suspender este equipo servidor ahora? Perderás el acceso remoto hasta que vuelva a encenderse.',
                    confirmLabel: 'Suspender ahora',
                    danger: true,
                    onConfirm: () => runAction('/api/system/suspend'),
                  })
                }
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full glass-btn-danger text-xs font-semibold"
              >
                <Moon className="w-3.5 h-3.5" /> Suspender
              </button>
            </div>

            {/* Gestión en vivo de carpetas enlazadas */}
            <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Carpetas Enlazadas ({config.sharedFolders?.length || 0})
                </span>
                <button
                  onClick={pickAndAddFolder}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full glass-btn-primary text-xs font-semibold"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Agregar carpeta
                </button>
              </div>

              {quickFolders.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {quickFolders.map((qf) => {
                    const added = (config.sharedFolders || []).some(
                      (f) => f.path.toLowerCase() === qf.path.toLowerCase()
                    )
                    return (
                      <button
                        key={qf.path}
                        onClick={() => addQuickFolder(qf)}
                        disabled={busy || added}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                          added
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-white hover:bg-slate-50 border-slate-300/80 text-slate-700'
                        }`}
                      >
                        <Plus className="w-3 h-3" /> {qf.name}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {(config.sharedFolders || []).map((f) => (
                  <div
                    key={f.path}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200/90 text-xs shadow-2xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="font-semibold text-slate-900 shrink-0">{f.name}</span>
                      <span className="text-slate-500 font-mono truncate">{f.path}</span>
                    </div>
                    {(config.sharedFolders?.length || 0) > 1 && (
                      <button
                        onClick={() =>
                          saveSharedFolders((config.sharedFolders || []).filter((x) => x.path !== f.path))
                        }
                        disabled={busy}
                        className="p-1 rounded-full hover:bg-red-50 text-red-600 shrink-0"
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
        <div className="glass-panel rounded-3xl p-6 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600" />
            Alertas y Eventos en Tiempo Real
          </h3>

          {activeAlerts.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">
              Todo funciona con normalidad. Aquí aparecerán alertas de batería, cargador o espacio en disco.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {activeAlerts.map((a) => (
                <div
                  key={a.id}
                  className={`p-3.5 rounded-2xl border text-xs flex items-start gap-2.5 ${
                    a.level === 'critical'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : a.level === 'warning'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-white/90 border-slate-200 text-slate-700'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{a.title}</span>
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

      <GlassModal modal={modal} onClose={() => setModal(null)} />
    </div>
  )
}
