import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Folder,
  FolderOpen,
  Monitor,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react'
import { apiFetch, setToken } from '../api'
import { PublicConfig, SharedFolder, TailscaleStatus } from '../types'

interface Props {
  initialConfig: PublicConfig
  onComplete: (cfg: PublicConfig) => void
}

export const SetupWizard: React.FC<Props> = ({ initialConfig, onComplete }) => {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [ts, setTs] = useState<TailscaleStatus | null>(null)
  const [checkingTs, setCheckingTs] = useState(false)

  const [role, setRole] = useState<'server' | 'client'>(
    initialConfig.role === 'client' ? 'client' : 'server'
  )
  const [deviceName, setDeviceName] = useState(initialConfig.deviceName || '')
  const [username, setUsername] = useState(initialConfig.username || '')
  const [password, setPassword] = useState('')
  const [sharedDir, setSharedDir] = useState(initialConfig.sharedDir || '')
  const [sharedFolders, setSharedFolders] = useState<SharedFolder[]>(
    initialConfig.sharedFolders && initialConfig.sharedFolders.length > 0
      ? initialConfig.sharedFolders
      : initialConfig.sharedDir
      ? [
          {
            name: initialConfig.sharedDir.split(/[\\/]/).filter(Boolean).pop() || 'Archivos',
            path: initialConfig.sharedDir,
          },
        ]
      : []
  )
  const [quickFolders, setQuickFolders] = useState<SharedFolder[]>([])
  const [remoteUrl, setRemoteUrl] = useState(initialConfig.remoteUrl || '')
  const [remoteUser, setRemoteUser] = useState(initialConfig.remoteUser || '')
  const [remotePassword, setRemotePassword] = useState('')
  const [driveLetter, setDriveLetter] = useState(initialConfig.driveLetter || 'Z:')
  const [syncEnabled, setSyncEnabled] = useState(true)
  const [applyHybridPower, setApplyHybridPower] = useState(true)
  const [enableAutoStart, setEnableAutoStart] = useState(true)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [pickingFolder, setPickingFolder] = useState(false)

  const addFolder = (folder: SharedFolder) => {
    setSharedFolders((prev) => {
      if (prev.some((f) => f.path.toLowerCase() === folder.path.toLowerCase())) return prev
      let name = folder.name.trim() || folder.path.split(/[\\/]/).filter(Boolean).pop() || 'Carpeta'
      if (prev.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
        name = `${name}_${prev.length + 1}`
      }
      return [...prev, { name, path: folder.path }]
    })
  }

  const removeFolder = (path: string) => {
    setSharedFolders((prev) => prev.filter((f) => f.path !== path))
  }

  const openFolderPicker = async (appendToServerList = false) => {
    setPickingFolder(true)
    setError('')
    try {
      const res = await apiFetch<{ cancelled: boolean; path: string }>('/api/system/pick-folder', {
        method: 'POST',
      })
      if (!res.cancelled && res.path) {
        if (appendToServerList) {
          const base = res.path.split(/[\\/]/).filter(Boolean).pop() || `Disco_${res.path[0]}`
          addFolder({ name: base, path: res.path })
        } else {
          setSharedDir(res.path)
        }
      }
    } catch (err: any) {
      setError(err.message || 'No se pudo abrir el explorador de Windows')
    } finally {
      setPickingFolder(false)
    }
  }

  const checkTailscale = async () => {
    setCheckingTs(true)
    try {
      const data = await apiFetch<TailscaleStatus>('/api/tailscale')
      setTs(data)
    } catch {
      setTs(null)
    } finally {
      setCheckingTs(false)
    }
  }

  useEffect(() => {
    checkTailscale()
    apiFetch<{ folders: SharedFolder[] }>('/api/system/quick-folders')
      .then((res) => setQuickFolders(res.folders || []))
      .catch(() => {})
  }, [])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!username.trim()) {
      setError('Escribe un nombre de usuario para iniciar sesión.')
      return
    }
    if (!password && !initialConfig.configured) {
      setError('Crea una contraseña de acceso para proteger tus archivos.')
      return
    }
    if (role === 'server' && sharedFolders.length === 0) {
      setError('Agrega al menos una carpeta (ej. Escritorio) para compartir desde el Servidor.')
      return
    }
    if (role === 'client' && !remoteUrl.trim()) {
      setError('Indica la dirección Tailscale del servidor (ej. http://100.x.y.z:8443).')
      return
    }
    setSaving(true)
    try {
      const res = await apiFetch('/api/setup', {
        method: 'POST',
        body: JSON.stringify({
          role,
          deviceName,
          username,
          password,
          sharedDir: role === 'server' ? sharedFolders[0]?.path || sharedDir : sharedDir,
          sharedFolders: role === 'server' ? sharedFolders : [],
          remoteUrl: remoteUrl.trim(),
          remoteUser: remoteUser || username,
          remotePassword: remotePassword || password,
          driveLetter,
          syncEnabled,
          applyHybridPower: role === 'server' && applyHybridPower,
          enableAutoStart,
        }),
      })
      if (res.token) setToken(res.token)
      onComplete(res.config)
    } catch (err: any) {
      setError(err.message || 'Error guardando configuración')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="w-full max-w-2xl glass-modal rounded-3xl overflow-hidden">
        {/* Header */}
        <div className="px-7 py-5 border-b border-slate-200/80 bg-white/60 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img src="/icon.svg" alt="P2P" className="w-10 h-10 rounded-2xl shadow-sm" />
            <div>
              <h1 className="text-lg font-bold text-slate-900 tracking-tight">
                P2P — Asistente de Enlace
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Configura tu conexión Peer-to-Peer en pocos pasos
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={`w-8 h-8 rounded-full flex items-center justify-center font-semibold transition ${
                  step === n
                    ? 'bg-[#0066FF] text-white shadow-sm'
                    : step > n
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-slate-100 text-slate-400 border border-slate-200'
                }`}
              >
                {n}
              </span>
            ))}
          </div>
        </div>

        <div className="p-7">
          {/* PASO 1: TAILSCALE */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex items-start gap-3.5">
                <div className="p-2.5 rounded-2xl bg-blue-50 border border-blue-200/80 text-[#0066FF]">
                  <Wifi className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Paso 1: Red Privada Cifrada (Tailscale)
                  </h2>
                  <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                    Tailscale conecta tu Servidor y tus Clientes desde cualquier red del mundo de forma cifrada, sin abrir puertos.
                    Inicia sesión con el <strong>mismo correo</strong> en ambos equipos.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-2xl glass-subpanel space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Estado en este equipo
                  </span>
                  <button
                    onClick={checkTailscale}
                    disabled={checkingTs}
                    className="inline-flex items-center gap-1.5 text-xs px-3.5 py-1.5 rounded-full glass-btn-secondary font-semibold"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingTs ? 'animate-spin' : ''}`} />
                    Verificar
                  </button>
                </div>

                {ts?.running ? (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <div className="font-semibold">Tailscale conectado y listo</div>
                      <div className="text-xs text-emerald-700 mt-0.5">
                        IP Privada:{' '}
                        <code className="bg-white/80 px-1.5 py-0.5 rounded-md border border-emerald-200 font-semibold">
                          {ts.selfIp}
                        </code>
                        {ts.hostName && (
                          <>
                            {' '}
                            · Equipo:{' '}
                            <code className="bg-white/80 px-1.5 py-0.5 rounded-md border border-emerald-200 font-semibold">
                              {ts.hostName}
                            </code>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 text-sm space-y-2.5">
                    <div className="flex items-center gap-2 font-semibold text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      {ts?.installed ? 'Tailscale instalado, pendiente de iniciar sesión' : 'Tailscale no detectado en este equipo'}
                    </div>
                    <ol className="list-decimal list-inside text-xs text-amber-900/80 space-y-1">
                      <li>Descarga e instala Tailscale para Windows.</li>
                      <li>Inicia sesión con el mismo correo en tu equipo Servidor y en tu equipo Cliente.</li>
                      <li>Pulsa <strong>Verificar</strong> aquí arriba.</li>
                    </ol>
                    <a
                      href="https://tailscale.com/download/windows"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 mt-1 px-4 py-1.5 rounded-full glass-btn-primary text-xs font-semibold"
                    >
                      Descargar Tailscale <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={() => setStep(2)}
                  className="px-6 py-2.5 rounded-full glass-btn-primary font-semibold text-sm"
                >
                  {ts?.running ? 'Continuar →' : 'Continuar de todas formas →'}
                </button>
              </div>
            </div>
          )}

          {/* PASO 2: ELEGIR ROL */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-base font-bold text-slate-900">Paso 2: ¿Cómo funcionará este equipo?</h2>
                <p className="text-sm text-slate-600 mt-1">
                  El mismo programa funciona en ambos equipos: elige si este equipo será el <strong>Servidor</strong> o el <strong>Cliente</strong>.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setRole('server')}
                  className={`p-5 rounded-3xl border text-left transition ${
                    role === 'server'
                      ? 'bg-blue-50/90 border-[#0066FF] ring-2 ring-[#0066FF]/20 shadow-md'
                      : 'bg-white/80 border-slate-200 hover:border-slate-300 shadow-sm'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-blue-600 text-white flex items-center justify-center mb-3.5 shadow-sm">
                    <Server className="w-5 h-5" />
                  </div>
                  <div className="font-bold text-slate-900">Servidor (Principal)</div>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                    Aloja las carpetas enlazadas, activa el portal P2P, WebDAV, alertas de energía y modo híbrido con tapa cerrada.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRole('client')}
                  className={`p-5 rounded-3xl border text-left transition ${
                    role === 'client'
                      ? 'bg-emerald-50/90 border-emerald-600 ring-2 ring-emerald-600/20 shadow-md'
                      : 'bg-white/80 border-slate-200 hover:border-slate-300 shadow-sm'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mb-3.5 shadow-sm">
                    <Monitor className="w-5 h-5" />
                  </div>
                  <div className="font-bold text-slate-900">Cliente (Acceso + Respaldo)</div>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                    Se enlaza al Servidor, monta la unidad de red Z:\ y sincroniza una copia bidireccional instantánea en este equipo.
                  </p>
                </button>
              </div>

              <div className="flex justify-between pt-2">
                <button
                  onClick={() => setStep(1)}
                  className="px-5 py-2.5 rounded-full glass-btn-secondary text-sm font-semibold"
                >
                  ← Atrás
                </button>
                <button
                  onClick={() => setStep(3)}
                  className="px-6 py-2.5 rounded-full glass-btn-primary text-sm font-semibold"
                >
                  Siguiente →
                </button>
              </div>
            </div>
          )}

          {/* PASO 3: CONFIGURACIÓN */}
          {step === 3 && (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-[#0066FF]" />
                <h2 className="text-base font-bold text-slate-900">
                  Paso 3: Configurar {role === 'server' ? 'Equipo Servidor' : 'Equipo Cliente'}
                </h2>
              </div>

              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">Nombre de este equipo</label>
                  <input
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder={role === 'server' ? 'Mi-Servidor' : 'Mi-Cliente'}
                    className="w-full px-3.5 py-2.5 rounded-2xl glass-input text-sm text-slate-900"
                  />
                </div>
                {role === 'client' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Carpeta local sincronizada en este Cliente
                    </label>
                    <div className="flex gap-2">
                      <input
                        value={sharedDir}
                        onChange={(e) => setSharedDir(e.target.value)}
                        placeholder="Selecciona carpeta local..."
                        className="flex-1 min-w-0 px-3.5 py-2.5 rounded-2xl glass-input text-sm text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => openFolderPicker(false)}
                        disabled={pickingFolder}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full glass-btn-secondary text-xs font-semibold shrink-0 disabled:opacity-50"
                      >
                        <FolderOpen className="w-4 h-4 text-amber-600" />
                        {pickingFolder ? 'Abriendo...' : 'Examinar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {role === 'server' && (
                <div className="p-4 rounded-2xl glass-subpanel space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Carpetas enlazadas ({sharedFolders.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => openFolderPicker(true)}
                      disabled={pickingFolder}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full glass-btn-primary text-xs font-semibold disabled:opacity-50"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {pickingFolder ? 'Abriendo...' : 'Examinar y agregar...'}
                    </button>
                  </div>

                  {quickFolders.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {quickFolders.map((qf) => {
                        const added = sharedFolders.some((f) => f.path.toLowerCase() === qf.path.toLowerCase())
                        return (
                          <button
                            type="button"
                            key={qf.path}
                            onClick={() => addFolder(qf)}
                            disabled={added}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium border transition ${
                              added
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-white hover:bg-slate-50 border-slate-300/80 text-slate-700 shadow-xs'
                            }`}
                          >
                            <Plus className="w-3 h-3" /> {qf.name}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {sharedFolders.length === 0 ? (
                    <div className="text-xs text-slate-500 py-1.5">
                      Haz clic en <strong>+ Escritorio</strong>, <strong>+ Documentos</strong> o <strong>Examinar y agregar...</strong>
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {sharedFolders.map((f) => (
                        <div
                          key={f.path}
                          className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200/90 text-xs shadow-2xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                            <span className="font-semibold text-slate-900 shrink-0">{f.name}</span>
                            <span className="text-slate-500 font-mono truncate">{f.path}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeFolder(f.path)}
                            className="p-1 rounded-full hover:bg-red-50 text-red-600 shrink-0"
                            title="Quitar carpeta"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">Usuario de acceso</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Elige tu usuario"
                    className="w-full px-3.5 py-2.5 rounded-2xl glass-input text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">Contraseña de acceso</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 4 caracteres"
                    className="w-full px-3.5 py-2.5 rounded-2xl glass-input text-sm text-slate-900"
                  />
                </div>
              </div>

              {role === 'client' && (
                <div className="p-4 rounded-2xl glass-subpanel space-y-3">
                  <div className="text-xs font-bold text-emerald-700 uppercase tracking-wider">
                    Enlace con el Servidor (Tailscale)
                  </div>

                  {ts?.peers && ts.peers.length > 0 && (
                    <div>
                      <div className="text-xs text-slate-600 mb-1.5">
                        Equipos detectados en tu red Tailscale (haz clic para elegir el Servidor):
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {ts.peers.map((p) => (
                          <button
                            type="button"
                            key={p.ip}
                            onClick={() => setRemoteUrl(`http://${p.ip}:8443`)}
                            className="text-xs px-3 py-1.5 rounded-full glass-btn-secondary font-medium flex items-center gap-1.5"
                          >
                            <span className={`w-2 h-2 rounded-full ${p.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                            {p.hostName} ({p.ip})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 mb-1">URL del Servidor</label>
                      <input
                        value={remoteUrl}
                        onChange={(e) => setRemoteUrl(e.target.value)}
                        placeholder="http://100.x.y.z:8443"
                        className="w-full px-3.5 py-2 rounded-2xl glass-input text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Unidad de Red</label>
                      <input
                        value={driveLetter}
                        onChange={(e) => setDriveLetter(e.target.value)}
                        placeholder="Z:"
                        className="w-full px-3.5 py-2 rounded-2xl glass-input text-sm text-slate-900"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Usuario del Servidor</label>
                      <input
                        value={remoteUser}
                        onChange={(e) => setRemoteUser(e.target.value)}
                        placeholder="Usuario configurado en el servidor"
                        className="w-full px-3.5 py-2 rounded-2xl glass-input text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Contraseña del Servidor</label>
                      <input
                        type="password"
                        value={remotePassword}
                        onChange={(e) => setRemotePassword(e.target.value)}
                        placeholder="La misma que pusiste en el servidor"
                        className="w-full px-3.5 py-2 rounded-2xl glass-input text-sm text-slate-900"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncEnabled}
                      onChange={(e) => setSyncEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-[#0066FF]"
                    />
                    Activar sincronización y respaldo bidireccional instantáneo en este Cliente
                  </label>
                </div>
              )}

              <div className="space-y-2 pt-1">
                {role === 'server' && (
                  <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/80 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyHybridPower}
                      onChange={(e) => setApplyHybridPower(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-[#0066FF]"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      <strong className="text-slate-900">Activar Modo Híbrido de Energía (Windows 11):</strong> Con cargador y tapa cerrada se mantiene encendido 24/7; con batería suspende automáticamente.
                    </span>
                  </label>
                )}

                <label className="flex items-center gap-2.5 p-3.5 rounded-2xl glass-subpanel cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableAutoStart}
                    onChange={(e) => setEnableAutoStart(e.target.checked)}
                    className="rounded border-slate-300 text-[#0066FF]"
                  />
                  <span className="text-xs text-slate-700 font-medium">
                    Iniciar P2P automáticamente al encender Windows (siempre activo en segundo plano)
                  </span>
                </label>
              </div>

              {error && (
                <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                  {error}
                </div>
              )}

              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-5 py-2.5 rounded-full glass-btn-secondary text-sm font-semibold"
                >
                  ← Atrás
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-full glass-btn-primary text-sm font-semibold disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Finalizar y Abrir P2P'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
