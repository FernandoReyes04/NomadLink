import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Image as ImageIcon,
  Plus,
  Presentation,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { apiFetch, fileDownloadUrl, formatBytes, uploadFilesWithProgress } from '../api'
import { FileEntry } from '../types'
import { GlassModal, GlassModalConfig } from './GlassModal'

interface Props {
  lastFileEvent: number
  sharedDir: string
}

export const FilePortal: React.FC<Props> = ({ lastFileEvent, sharedDir }) => {
  const [cwd, setCwd] = useState('')
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [searchQ, setSearchQ] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [newMenuOpen, setNewMenuOpen] = useState(false)

  const [uploadState, setUploadState] = useState<{ active: boolean; pct: number; loaded: number; total: number } | null>(null)
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null)
  const [modal, setModal] = useState<GlassModalConfig | null>(null)

  // Editor de texto
  const [editing, setEditing] = useState<{ path: string; name: string; content: string; saving: boolean } | null>(null)
  // Vista previa PDF / Imagen
  const [preview, setPreview] = useState<{ path: string; name: string; ext: string } | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const newMenuRef = useRef<HTMLDivElement>(null)
  const isLocalApp =
    window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost'

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 4000)
  }

  const openNativeFile = async (entry: FileEntry) => {
    try {
      const res = await apiFetch<{ message?: string }>('/api/files/open', {
        method: 'POST',
        body: JSON.stringify({ path: entry.path }),
      })
      showToast('ok', res.message || `Abriendo ${entry.name}...`)
    } catch (err: any) {
      showToast('err', err.message)
    }
  }

  const loadDir = useCallback(async (path: string) => {
    try {
      const res = await apiFetch<{ entries: FileEntry[] }>(`/api/files/list?path=${encodeURIComponent(path)}`)
      setEntries(res.entries || [])
      setIsSearching(false)
    } catch (e: any) {
      showToast('err', e.message)
    }
  }, [])

  useEffect(() => {
    loadDir(cwd)
  }, [cwd, lastFileEvent, loadDir])

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!searchQ.trim()) {
      loadDir(cwd)
      return
    }
    try {
      const res = await apiFetch<{ entries: FileEntry[] }>(`/api/files/search?q=${encodeURIComponent(searchQ)}`)
      setEntries(res.entries || [])
      setIsSearching(true)
    } catch (err: any) {
      showToast('err', err.message)
    }
  }

  const handleUpload = async (fileList: FileList | File[]) => {
    if (!fileList || fileList.length === 0) return
    setUploadState({ active: true, pct: 0, loaded: 0, total: 0 })
    try {
      await uploadFilesWithProgress(cwd, fileList, (pct, loaded, total) => {
        setUploadState({ active: true, pct, loaded, total })
      })
      showToast('ok', `Subido(s) ${fileList.length} archivo(s) correctamente`)
      loadDir(cwd)
    } catch (err: any) {
      showToast('err', err.message)
    } finally {
      setUploadState(null)
    }
  }

  const handleMkdir = () => {
    setNewMenuOpen(false)
    setModal({
      mode: 'prompt',
      title: 'Nueva Carpeta',
      description: 'Se creará en la ubicación actual y se sincronizará automáticamente.',
      placeholder: 'Nombre de la carpeta',
      defaultValue: 'Nueva carpeta',
      confirmLabel: 'Crear Carpeta',
      onConfirm: async (name) => {
        const target = cwd ? `${cwd}/${name}` : name
        try {
          await apiFetch('/api/files/mkdir', { method: 'POST', body: JSON.stringify({ path: target }) })
          showToast('ok', 'Carpeta creada y sincronizada')
          loadDir(cwd)
        } catch (err: any) {
          showToast('err', err.message)
        }
      },
    })
  }

  const handleCreateTemplate = (kind: string, label: string, defaultName: string) => {
    setNewMenuOpen(false)
    setModal({
      mode: 'prompt',
      title: `Crear ${label}`,
      description: 'El archivo se creará y se abrirá listo para trabajar.',
      placeholder: defaultName,
      defaultValue: defaultName,
      confirmLabel: 'Crear',
      onConfirm: async (name) => {
        try {
          const res = await apiFetch<{ path: string }>('/api/files/create', {
            method: 'POST',
            body: JSON.stringify({ dir: cwd, name, kind }),
          })
          showToast('ok', `Creado "${res.path}"`)
          await loadDir(cwd)
          if (isLocalApp && kind !== 'zip') {
            await apiFetch('/api/files/open', { method: 'POST', body: JSON.stringify({ path: res.path }) })
          }
        } catch (err: any) {
          showToast('err', err.message)
        }
      },
    })
  }

  const openEditor = async (entry: FileEntry) => {
    try {
      const res = await apiFetch<{ content: string }>(`/api/files/text?path=${encodeURIComponent(entry.path)}`)
      setEditing({ path: entry.path, name: entry.name, content: res.content, saving: false })
    } catch (err: any) {
      showToast('err', err.message)
    }
  }

  const saveEditor = async () => {
    if (!editing) return
    setEditing({ ...editing, saving: true })
    try {
      await apiFetch('/api/files/text', {
        method: 'POST',
        body: JSON.stringify({ path: editing.path, content: editing.content }),
      })
      showToast('ok', 'Cambios guardados y sincronizados')
      setEditing((prev) => (prev ? { ...prev, saving: false } : null))
      loadDir(cwd)
    } catch (err: any) {
      showToast('err', err.message)
      setEditing((prev) => (prev ? { ...prev, saving: false } : null))
    }
  }

  const handleRename = (entry: FileEntry) => {
    setModal({
      mode: 'prompt',
      title: 'Renombrar elemento',
      description: `Cambia el nombre de "${entry.name}".`,
      defaultValue: entry.name,
      confirmLabel: 'Renombrar',
      onConfirm: async (next) => {
        if (next === entry.name) return
        try {
          await apiFetch('/api/files/rename', {
            method: 'POST',
            body: JSON.stringify({ path: entry.path, newName: next }),
          })
          showToast('ok', 'Renombrado correctamente')
          loadDir(cwd)
        } catch (err: any) {
          showToast('err', err.message)
        }
      },
    })
  }

  const handleDelete = (entry: FileEntry) => {
    setModal({
      mode: 'confirm',
      title: 'Eliminar archivo',
      description: `¿Deseas mover "${entry.name}" a la papelera de seguridad? Se eliminará también en el equipo enlazado.`,
      confirmLabel: 'Eliminar',
      danger: true,
      onConfirm: async () => {
        try {
          await apiFetch('/api/files/delete', { method: 'POST', body: JSON.stringify({ path: entry.path }) })
          showToast('ok', `"${entry.name}" movido a .papelera`)
          loadDir(cwd)
        } catch (err: any) {
          showToast('err', err.message)
        }
      },
    })
  }

  const renderIcon = (entry: FileEntry) => {
    if (entry.isDir) return <Folder className="w-5 h-5 text-amber-500 shrink-0" />
    if (['.xls', '.xlsx', '.csv'].includes(entry.ext)) return <FileSpreadsheet className="w-5 h-5 text-emerald-600 shrink-0" />
    if (entry.ext === '.pdf') return <FileText className="w-5 h-5 text-red-600 shrink-0" />
    if (['.doc', '.docx'].includes(entry.ext)) return <FileText className="w-5 h-5 text-blue-600 shrink-0" />
    if (['.ppt', '.pptx'].includes(entry.ext)) return <Presentation className="w-5 h-5 text-orange-600 shrink-0" />
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(entry.ext))
      return <ImageIcon className="w-5 h-5 text-sky-600 shrink-0" />
    if (entry.editable) return <FileText className="w-5 h-5 text-slate-600 shrink-0" />
    return <File className="w-5 h-5 text-slate-400 shrink-0" />
  }

  const breadcrumbs = cwd ? cwd.split('/') : []

  return (
    <div
      className={`space-y-4 relative rounded-3xl transition ${
        dragActive ? 'ring-2 ring-[#0066FF] bg-blue-50/40 p-2' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragActive(false)
        if (e.dataTransfer.files?.length) handleUpload(e.dataTransfer.files)
      }}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 glass-panel rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full glass-btn-primary text-xs font-semibold"
          >
            <Upload className="w-4 h-4" /> Subir Archivos
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => e.target.files && handleUpload(e.target.files)}
          />

          {/* Menú desplegable "Nuevo" al estilo Windows 11 / Tahoe */}
          <div className="relative" ref={newMenuRef}>
            <button
              type="button"
              onClick={() => setNewMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full glass-btn-secondary text-xs font-semibold"
            >
              <Plus className="w-4 h-4 text-[#0066FF]" />
              Nuevo
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            </button>

            {newMenuOpen && (
              <div className="absolute left-0 mt-2 w-72 glass-modal rounded-2xl py-2 z-40 animate-fadeIn">
                <button
                  type="button"
                  onClick={handleMkdir}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <FolderPlus className="w-4 h-4 text-amber-500 shrink-0" />
                  Carpeta
                </button>
                <div className="my-1.5 border-t border-slate-200/80" />
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('xlsx', 'Hoja de cálculo de Excel', 'Nueva hoja de cálculo')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                  Hoja de cálculo de Microsoft Excel
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('docx', 'Documento de Word', 'Nuevo documento')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                  Documento de Microsoft Word
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('pptx', 'Presentación de PowerPoint', 'Nueva presentación')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <Presentation className="w-4 h-4 text-orange-600 shrink-0" />
                  Presentación de Microsoft PowerPoint
                </button>
                <div className="my-1.5 border-t border-slate-200/80" />
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('txt', 'Documento de texto', 'Nuevo documento de texto')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                  Documento de texto (.txt)
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('csv', 'Tabla CSV', 'datos')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <FileSpreadsheet className="w-4 h-4 text-teal-600 shrink-0" />
                  Tabla CSV (.csv)
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('zip', 'Archivo comprimido ZIP', 'Nuevo archivo')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-800 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <FileArchive className="w-4 h-4 text-amber-600 shrink-0" />
                  Archivo comprimido ZIP (.zip)
                </button>
                <div className="my-1.5 border-t border-slate-200/80" />
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('custom', 'Archivo personalizado', 'archivo.txt')}
                  className="w-full px-4 py-2 text-left text-xs font-medium text-slate-700 hover:bg-blue-600/8 flex items-center gap-2.5 transition"
                >
                  <File className="w-4 h-4 text-[#0066FF] shrink-0" />
                  Otro archivo (extensión libre)...
                </button>
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2 flex-1 sm:flex-initial">
          <div className="relative flex-1 sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Buscar Excel, PDF, TXT..."
              className="w-full pl-10 pr-4 py-2 rounded-full glass-input text-xs text-slate-900 placeholder:text-slate-400"
            />
          </div>
          {isSearching && (
            <button
              type="button"
              onClick={() => {
                setSearchQ('')
                loadDir(cwd)
              }}
              className="text-xs px-3 py-2 rounded-full glass-btn-secondary font-semibold"
            >
              Limpiar
            </button>
          )}
        </form>
      </div>

      {/* Progreso de subida */}
      {uploadState?.active && (
        <div className="p-4 rounded-2xl glass-panel border-blue-200 space-y-2">
          <div className="flex justify-between text-xs font-semibold text-slate-700">
            <span>Subiendo archivo(s) por streaming...</span>
            <span>
              {uploadState.pct}% ({formatBytes(uploadState.loaded)} / {formatBytes(uploadState.total)})
            </span>
          </div>
          <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
            <div className="h-full bg-[#0066FF] transition-all duration-150" style={{ width: `${uploadState.pct}%` }} />
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`px-4 py-2.5 rounded-2xl text-xs font-semibold border shadow-sm ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Breadcrumbs */}
      <div className="flex items-center justify-between text-xs text-slate-500 px-1">
        <div className="flex items-center gap-1 flex-wrap">
          <button
            onClick={() => setCwd('')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full hover:bg-white/80 text-slate-700 font-semibold transition"
          >
            <Home className="w-3.5 h-3.5 text-[#0066FF]" /> Inicio
          </button>
          {breadcrumbs.map((part, idx) => {
            const target = breadcrumbs.slice(0, idx + 1).join('/')
            return (
              <React.Fragment key={target}>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                <button
                  onClick={() => setCwd(target)}
                  className="px-3 py-1.5 rounded-full hover:bg-white/80 text-slate-700 font-semibold transition"
                >
                  {part}
                </button>
              </React.Fragment>
            )
          })}
        </div>
        <span className="hidden md:inline text-slate-400 font-mono truncate max-w-xs">{sharedDir}</span>
      </div>

      {/* Lista de archivos */}
      <div className="glass-panel rounded-3xl overflow-hidden">
        {entries.length === 0 ? (
          <div className="p-14 text-center text-slate-500 space-y-2">
            <Upload className="w-8 h-8 mx-auto text-slate-400" />
            <div className="text-sm font-semibold text-slate-700">
              {isSearching ? 'No se encontraron archivos' : 'Carpeta vacía'}
            </div>
            <p className="text-xs text-slate-500">
              Arrastra archivos aquí o utiliza <strong>Subir Archivos</strong> / <strong>Nuevo</strong>.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {entries.map((entry) => (
              <div
                key={entry.path}
                className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-white/70 dark:hover:bg-slate-800/50 transition group"
              >
                <button
                  onClick={() => {
                    if (entry.isDir) {
                      setCwd(entry.path)
                    } else if (isLocalApp) {
                      openNativeFile(entry)
                    } else if (entry.editable) {
                      openEditor(entry)
                    } else if (entry.previewable) {
                      setPreview({ path: entry.path, name: entry.name, ext: entry.ext })
                    } else {
                      window.open(fileDownloadUrl(entry.path, false), '_blank')
                    }
                  }}
                  className="flex items-center gap-3.5 min-w-0 flex-1 text-left"
                >
                  {renderIcon(entry)}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{entry.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                      <span>{entry.isDir ? 'Carpeta' : formatBytes(entry.size)}</span>
                      <span>·</span>
                      <span>{new Date(entry.modTime).toLocaleString()}</span>
                    </div>
                  </div>
                </button>

                {/* Rejilla fija de columnas para que todos los botones queden 100% alineados en todas las filas */}
                <div className="grid grid-cols-[84px_34px_34px_92px_34px] items-center gap-2 shrink-0">
                  <div className="flex justify-center">
                    {!entry.isDir && isLocalApp ? (
                      <button
                        onClick={() => openNativeFile(entry)}
                        className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full glass-btn-primary text-xs font-semibold"
                        title="Abrir directamente en Windows (sin descargar)"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Abrir
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>

                  <div className="flex justify-center">
                    {entry.editable ? (
                      <button
                        onClick={() => openEditor(entry)}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-full glass-btn-secondary text-slate-600 dark:text-slate-300 hover:text-[#0066FF]"
                        title="Editor rápido integrado"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    ) : !entry.isDir && entry.previewable ? (
                      <button
                        onClick={() => setPreview({ path: entry.path, name: entry.name, ext: entry.ext })}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-full glass-btn-secondary text-slate-600 dark:text-slate-300 hover:text-[#0066FF]"
                        title="Previsualizar"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <span className="w-8 h-8" />
                    )}
                  </div>

                  <div className="flex justify-center">
                    {!entry.isDir ? (
                      <a
                        href={fileDownloadUrl(entry.path, false)}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-full glass-btn-secondary text-slate-600 dark:text-slate-300 hover:text-emerald-600"
                        title="Descargar copia"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    ) : (
                      <span className="w-8 h-8" />
                    )}
                  </div>

                  <div className="flex justify-center">
                    <button
                      onClick={() => handleRename(entry)}
                      className="w-full py-1.5 text-xs font-semibold rounded-full glass-btn-secondary text-slate-700 dark:text-slate-200 text-center"
                      title="Renombrar"
                    >
                      Renombrar
                    </button>
                  </div>

                  <div className="flex justify-center">
                    <button
                      onClick={() => handleDelete(entry)}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-full glass-btn-secondary text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 hover:border-red-200"
                      title="Mover a papelera"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Editor de Texto Liquid Glass */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/25 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn">
          <div className="w-full max-w-4xl h-[82vh] glass-modal rounded-3xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/80 bg-white/70 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-slate-900 truncate">{editing.path}</div>
              <div className="flex items-center gap-2">
                <button
                  onClick={saveEditor}
                  disabled={editing.saving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full glass-btn-emerald text-xs font-semibold"
                >
                  <Save className="w-3.5 h-3.5" /> {editing.saving ? 'Guardando...' : 'Guardar y Sincronizar'}
                </button>
                <button
                  onClick={() => setEditing(null)}
                  className="p-1.5 rounded-full hover:bg-slate-200/70 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <textarea
              value={editing.content}
              onChange={(e) => setEditing({ ...editing, content: e.target.value })}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  saveEditor()
                }
              }}
              className="flex-1 w-full p-5 bg-white/95 text-slate-900 font-mono text-sm resize-none focus:outline-none"
              spellCheck={false}
            />
          </div>
        </div>
      )}

      {/* Modal Previsualización PDF / Imagen Liquid Glass */}
      {preview && (
        <div className="fixed inset-0 z-50 bg-slate-900/30 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn">
          <div className="w-full max-w-5xl h-[86vh] glass-modal rounded-3xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/80 bg-white/70 flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-slate-900 truncate">{preview.name}</div>
              <div className="flex items-center gap-2">
                <a
                  href={fileDownloadUrl(preview.path, false)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full glass-btn-primary text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Descargar
                </a>
                <button
                  onClick={() => setPreview(null)}
                  className="p-1.5 rounded-full hover:bg-slate-200/70 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100/80 flex items-center justify-center overflow-auto">
              {preview.ext === '.pdf' ? (
                <iframe
                  src={fileDownloadUrl(preview.path, true)}
                  className="w-full h-full border-0"
                  title={preview.name}
                />
              ) : (
                <img
                  src={fileDownloadUrl(preview.path, true)}
                  alt={preview.name}
                  className="max-w-full max-h-full object-contain p-4"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modales estéticos Liquid Glass para crear/renombrar/eliminar */}
      <GlassModal modal={modal} onClose={() => setModal(null)} />
    </div>
  )
}
