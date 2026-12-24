import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  Folder,
  FolderOpen,
  HardDrive,
  Monitor,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  AlertTriangle,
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
      ? [{ name: initialConfig.sharedDir.split(/[\\/]/).filter(Boolean).pop() || 'Archivos', path: initialConfig.sharedDir }]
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
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950">
      <div className="w-full max-w-2xl bg-slate-900/90 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-white flex items-center gap-2">
              <HardDrive className="w-6 h-6 text-indigo-400" />
              NomadLink — Asistente de Enlace
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Configura tu servidor personal híbrido en menos de 2 minutos
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={`w-7 h-7 rounded-full flex items-center justify-center font-semibold ${
                  step === n
                    ? 'bg-indigo-500 text-white'
                    : step > n
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {n}
              </span>
            ))}
          </div>
        </div>

        <div className="p-6">
          {/* PASO 1: TAILSCALE */}
          {step === 1 && (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-indigo-500/15 text-indigo-400">
                  <Wifi className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-white">Paso 1: Red Privada Global (Tailscale)</h2>
                  <p className="text-sm text-slate-400 mt-0.5">
                    Tailscale conecta tu Servidor y tus Clientes desde cualquier red del mundo de forma cifrada, sin abrir puertos.
                    Solo inicia sesión con el <strong>mismo correo</strong> (Gmail, Outlook, etc.) en ambos equipos.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-300">Estado detectado en este equipo:</span>
                  <button
                    onClick={checkTailscale}
                    disabled={checkingTs}
                    className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingTs ? 'animate-spin' : ''}`} />
                    Verificar de nuevo
                  </button>
                </div>

                {ts?.running ? (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-sm flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="font-semibold">Tailscale conectado y listo</div>
                      <div className="text-xs text-emerald-200/80 mt-0.5">
                        IP Privada: <code className="bg-emerald-950/60 px-1.5 py-0.5 rounded">{ts.selfIp}</code>
                        {ts.hostName && (
                          <> · Nombre: <code className="bg-emerald-950/60 px-1.5 py-0.5 rounded">{ts.hostName}</code></>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-sm space-y-2">
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      {ts?.installed ? 'Tailscale instalado, pero aún no conectado' : 'Tailscale no detectado en este Windows'}
                    </div>
                    <ol className="list-decimal list-inside text-xs text-amber-100/80 space-y-1">
                      <li>Descarga e instala Tailscale para Windows.</li>
                      <li>Inicia sesión con el mismo correo en tu equipo Servidor y en tu equipo Cliente.</li>
                      <li>Pulsa <strong>Verificar de nuevo</strong> aquí arriba.</li>
                    </ol>
                    <a
                      href="https://tailscale.com/download/windows"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 mt-2 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition"
                    >
                      Descargar Tailscale para Windows <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  onClick={() => setStep(2)}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm transition"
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
                <h2 className="text-lg font-semibold text-white">Paso 2: ¿Cómo funcionará este equipo?</h2>
                <p className="text-sm text-slate-400 mt-0.5">
                  El mismo programa funciona en ambos equipos: elige si este equipo será el Servidor o el Cliente.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setRole('server')}
                  className={`p-5 rounded-2xl border text-left transition ${
                    role === 'server'
                      ? 'bg-indigo-500/15 border-indigo-500 ring-2 ring-indigo-500/30'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <Server className="w-8 h-8 text-indigo-400 mb-3" />
                  <div className="font-semibold text-white">Servidor (Principal)</div>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                    Aloja los documentos principales, activa el portal, WebDAV, alertas de energía y modo híbrido con tapa cerrada.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRole('client')}
                  className={`p-5 rounded-2xl border text-left transition ${
                    role === 'client'
                      ? 'bg-emerald-500/15 border-emerald-500 ring-2 ring-emerald-500/30'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <Monitor className="w-8 h-8 text-emerald-400 mb-3" />
                  <div className="font-semibold text-white">Cliente (Acceso + Respaldo)</div>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                    Se enlaza al Servidor, monta la unidad de red Z:\ y sincroniza una copia bidireccional instantánea en este equipo.
                  </p>
                </button>
              </div>

              <div className="flex justify-between pt-2">
                <button
                  onClick={() => setStep(1)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm transition"
                >
                  ← Atrás
                </button>
                <button
                  onClick={() => setStep(3)}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm transition"
                >
                  Siguiente →
                </button>
              </div>
            </div>
          )}

          {/* PASO 3: CONFIGURACIÓN */}
          {step === 3 && (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-400" />
                <h2 className="text-lg font-semibold text-white">
                  Paso 3: Configurar {role === 'server' ? 'Equipo Servidor' : 'Equipo Cliente'}
                </h2>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Nombre de este equipo</label>
                  <input
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder={role === 'server' ? 'Mi-Servidor' : 'Mi-Cliente'}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                {role === 'client' && (
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Carpeta local sincronizada en este Cliente
                    </label>
                    <div className="flex gap-2">
                      <input
                        value={sharedDir}
                        onChange={(e) => setSharedDir(e.target.value)}
                        placeholder="Selecciona carpeta local..."
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => openFolderPicker(false)}
                        disabled={pickingFolder}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-xs font-semibold text-slate-200 shrink-0 transition"
                      >
                        <FolderOpen className="w-4 h-4 text-amber-400" />
                        {pickingFolder ? 'Abriendo...' : 'Examinar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {role === 'server' && (
                <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-indigo-300 uppercase tracking-wider">
                      Carpetas enlazadas ({sharedFolders.length}) — puedes elegir varias o todo el equipo
                    </span>
                    <button
                      type="button"
                      onClick={() => openFolderPicker(true)}
                      disabled={pickingFolder}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition"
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
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border transition ${
                              added
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 opacity-75'
                                : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700 text-slate-200'
                            }`}
                          >
                            <Plus className="w-3 h-3" /> {qf.name}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {sharedFolders.length === 0 ? (
                    <div className="text-xs text-slate-500 py-2">
                      Haz clic en <strong>+ Escritorio</strong>, <strong>+ Documentos</strong> o <strong>Examinar y agregar...</strong>
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {sharedFolders.map((f) => (
                        <div
                          key={f.path}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                            <span className="font-semibold text-white shrink-0">{f.name}</span>
                            <span className="text-slate-500 font-mono truncate">{f.path}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeFolder(f.path)}
                            className="p-1 rounded hover:bg-rose-500/20 text-rose-400 shrink-0"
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

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Usuario de acceso</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Elige tu usuario"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Contraseña de acceso</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 4 caracteres"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {role === 'client' && (
                <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                  <div className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                    Enlace con el Servidor (Tailscale)
                  </div>

                  {ts?.peers && ts.peers.length > 0 && (
                    <div>
                      <div className="text-xs text-slate-400 mb-1.5">Equipos detectados en tu red Tailscale (haz clic para elegir el Servidor):</div>
                      <div className="flex flex-wrap gap-2">
                        {ts.peers.map((p) => (
                          <button
                            type="button"
                            key={p.ip}
                            onClick={() => setRemoteUrl(`http://${p.ip}:8443`)}
                            className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-indigo-600/40 border border-slate-700 text-slate-200 flex items-center gap-1.5"
                          >
                            <span className={`w-2 h-2 rounded-full ${p.online ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                            {p.hostName} ({p.ip})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-400 mb-1">URL del Servidor</label>
                      <input
                        value={remoteUrl}
                        onChange={(e) => setRemoteUrl(e.target.value)}
                        placeholder="http://100.x.y.z:8443"
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Unidad de Red</label>
                      <input
                        value={driveLetter}
                        onChange={(e) => setDriveLetter(e.target.value)}
                        placeholder="Z:"
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Usuario del Servidor</label>
                      <input
                        value={remoteUser}
                        onChange={(e) => setRemoteUser(e.target.value)}
                        placeholder="Usuario configurado en el servidor"
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Contraseña del Servidor</label>
                      <input
                        type="password"
                        value={remotePassword}
                        onChange={(e) => setRemotePassword(e.target.value)}
                        placeholder="La misma que pusiste en el servidor"
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncEnabled}
                      onChange={(e) => setSyncEnabled(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-emerald-500"
                    />
                    Activar sincronización y respaldo bidireccional instantáneo en este Cliente
                  </label>
                </div>
              )}

              <div className="space-y-2 pt-1">
                {role === 'server' && (
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyHybridPower}
                      onChange={(e) => setApplyHybridPower(e.target.checked)}
                      className="mt-0.5 rounded border-slate-700 text-indigo-500"
                    />
                    <span className="text-xs text-slate-200">
                      <strong>Activar Modo Híbrido de Energía en Windows 11:</strong> Al cerrar la tapa con cargador se mantiene encendido 24/7; con batería suspende automáticamente para evitar sobrecalentamiento.
                    </span>
                  </label>
                )}

                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableAutoStart}
                    onChange={(e) => setEnableAutoStart(e.target.checked)}
                    className="rounded border-slate-700 text-indigo-500"
                  />
                  <span className="text-xs text-slate-300">
                    Iniciar NomadLink automáticamente al encender Windows (siempre activo en segundo plano)
                  </span>
                </label>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs">
                  {error}
                </div>
              )}

              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm transition"
                >
                  ← Atrás
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-sm transition"
                >
                  {saving ? 'Guardando...' : 'Finalizar y Abrir Panel'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
