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

  const handleMkdir = async () => {
    setNewMenuOpen(false)
    const name = window.prompt('Nombre de la nueva carpeta:')
    if (!name?.trim()) return
    const target = cwd ? `${cwd}/${name.trim()}` : name.trim()
    try {
      await apiFetch('/api/files/mkdir', { method: 'POST', body: JSON.stringify({ path: target }) })
      showToast('ok', 'Carpeta creada y sincronizada')
      loadDir(cwd)
    } catch (err: any) {
      showToast('err', err.message)
    }
  }

  const handleCreateTemplate = async (kind: string, label: string, defaultName: string) => {
    setNewMenuOpen(false)
    const name = window.prompt(`Nombre para ${label}:`, defaultName)
    if (!name?.trim()) return
    try {
      const res = await apiFetch<{ path: string }>('/api/files/create', {
        method: 'POST',
        body: JSON.stringify({ dir: cwd, name: name.trim(), kind }),
      })
      showToast('ok', `Creado "${res.path}"`)
      await loadDir(cwd)
      if (isLocalApp && kind !== 'zip') {
        await apiFetch('/api/files/open', { method: 'POST', body: JSON.stringify({ path: res.path }) })
      }
    } catch (err: any) {
      showToast('err', err.message)
    }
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

  const handleRename = async (entry: FileEntry) => {
    const next = window.prompt('Nuevo nombre:', entry.name)
    if (!next?.trim() || next.trim() === entry.name) return
    try {
      await apiFetch('/api/files/rename', {
        method: 'POST',
        body: JSON.stringify({ path: entry.path, newName: next.trim() }),
      })
      showToast('ok', 'Renombrado correctamente')
      loadDir(cwd)
    } catch (err: any) {
      showToast('err', err.message)
    }
  }

  const handleDelete = async (entry: FileEntry) => {
    if (!window.confirm(`¿Mover "${entry.name}" a la papelera de seguridad?`)) return
    try {
      await apiFetch('/api/files/delete', { method: 'POST', body: JSON.stringify({ path: entry.path }) })
      showToast('ok', `"${entry.name}" movido a .papelera`)
      loadDir(cwd)
    } catch (err: any) {
      showToast('err', err.message)
    }
  }

  const renderIcon = (entry: FileEntry) => {
    if (entry.isDir) return <Folder className="w-5 h-5 text-amber-400 shrink-0" />
    if (['.xls', '.xlsx', '.csv'].includes(entry.ext)) return <FileSpreadsheet className="w-5 h-5 text-emerald-400 shrink-0" />
    if (entry.ext === '.pdf') return <FileText className="w-5 h-5 text-rose-400 shrink-0" />
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(entry.ext))
      return <ImageIcon className="w-5 h-5 text-sky-400 shrink-0" />
    if (entry.editable) return <FileText className="w-5 h-5 text-indigo-400 shrink-0" />
    return <File className="w-5 h-5 text-slate-400 shrink-0" />
  }

  const breadcrumbs = cwd ? cwd.split('/') : []

  return (
    <div
      className={`space-y-4 relative rounded-2xl transition ${dragActive ? 'ring-2 ring-indigo-500 bg-indigo-500/5' : ''}`}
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
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition"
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

          {/* Menú desplegable "Nuevo" al estilo Windows 11 */}
          <div className="relative" ref={newMenuRef}>
            <button
              type="button"
              onClick={() => setNewMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-sm font-semibold transition"
            >
              <Plus className="w-4 h-4 text-emerald-400" />
              Nuevo
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {newMenuOpen && (
              <div className="absolute left-0 mt-2 w-72 bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl py-1.5 z-40">
                <button
                  type="button"
                  onClick={handleMkdir}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FolderPlus className="w-4 h-4 text-amber-400 shrink-0" />
                  Carpeta
                </button>
                <div className="my-1 border-t border-slate-800" />
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('xlsx', 'Hoja de cálculo de Excel', 'Nueva hoja de cálculo')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                  Hoja de cálculo de Microsoft Excel
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('docx', 'Documento de Word', 'Nuevo documento')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FileText className="w-4 h-4 text-blue-400 shrink-0" />
                  Documento de Microsoft Word
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('pptx', 'Presentación de PowerPoint', 'Nueva presentación')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <Presentation className="w-4 h-4 text-orange-400 shrink-0" />
                  Presentación de Microsoft PowerPoint
                </button>
                <div className="my-1 border-t border-slate-800" />
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('txt', 'Documento de texto', 'Nuevo documento de texto')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FileText className="w-4 h-4 text-slate-300 shrink-0" />
                  Documento de texto (.txt)
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('csv', 'Archivo CSV', 'datos')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FileSpreadsheet className="w-4 h-4 text-teal-400 shrink-0" />
                  Tabla CSV (.csv)
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('zip', 'Archivo comprimido ZIP', 'Nuevo archivo')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <FileArchive className="w-4 h-4 text-amber-300 shrink-0" />
                  Archivo comprimido ZIP (.zip)
                </button>
                <div className="my-1 border-t border-slate-800" />
                <button
                  type="button"
                  onClick={() => handleCreateTemplate('custom', 'Archivo personalizado', 'archivo.txt')}
                  className="w-full px-3.5 py-2 text-left text-sm text-slate-300 hover:bg-slate-800 flex items-center gap-2.5"
                >
                  <File className="w-4 h-4 text-indigo-400 shrink-0" />
                  Otro archivo (extensión libre)...
                </button>
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2 flex-1 sm:flex-initial">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Buscar Excel, PDF, TXT..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
            />
          </div>
          {isSearching && (
            <button
              type="button"
              onClick={() => {
                setSearchQ('')
                loadDir(cwd)
              }}
              className="text-xs px-2.5 py-2 rounded-xl bg-slate-800 text-slate-300"
            >
              Limpiar
            </button>
          )}
        </form>
      </div>

      {/* Progreso de subida para archivos pesados */}
      {uploadState?.active && (
        <div className="p-4 rounded-2xl bg-indigo-950/60 border border-indigo-500/40 space-y-2">
          <div className="flex justify-between text-xs text-indigo-200">
            <span>Subiendo archivo(s) por streaming...</span>
            <span>
              {uploadState.pct}% ({formatBytes(uploadState.loaded)} / {formatBytes(uploadState.total)})
            </span>
          </div>
          <div className="h-2 bg-slate-900 rounded-full overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all duration-150" style={{ width: `${uploadState.pct}%` }} />
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`px-4 py-2.5 rounded-xl text-sm font-medium border ${
            toast.type === 'ok'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {/* Breadcrumbs */}
      <div className="flex items-center justify-between text-xs text-slate-400 px-1">
        <div className="flex items-center gap-1 flex-wrap">
          <button
            onClick={() => setCwd('')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-slate-800 text-slate-200"
          >
            <Home className="w-3.5 h-3.5" /> Inicio
          </button>
          {breadcrumbs.map((part, idx) => {
            const target = breadcrumbs.slice(0, idx + 1).join('/')
            return (
              <React.Fragment key={target}>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                <button
                  onClick={() => setCwd(target)}
                  className="px-2 py-1 rounded-lg hover:bg-slate-800 text-slate-200"
                >
                  {part}
                </button>
              </React.Fragment>
            )
          })}
        </div>
        <span className="hidden md:inline text-slate-500 font-mono truncate max-w-xs">{sharedDir}</span>
      </div>

      {/* Lista de archivos */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden">
        {entries.length === 0 ? (
          <div className="p-12 text-center text-slate-400 space-y-2">
            <Upload className="w-8 h-8 mx-auto text-slate-600" />
            <div className="text-sm font-medium text-slate-300">
              {isSearching ? 'No se encontraron archivos' : 'Carpeta vacía'}
            </div>
            <p className="text-xs text-slate-500">
              Arrastra y suelta aquí tus Excel, PDF, TXT o archivos pesados (sin límite de tamaño).
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {entries.map((entry) => (
              <div
                key={entry.path}
                className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-800/40 transition group"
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
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  {renderIcon(entry)}
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">{entry.name}</div>
                    <div className="text-xs text-slate-500 flex items-center gap-2">
                      <span>{entry.isDir ? 'Carpeta' : formatBytes(entry.size)}</span>
                      <span>·</span>
                      <span>{new Date(entry.modTime).toLocaleString()}</span>
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {!entry.isDir && isLocalApp && (
                    <button
                      onClick={() => openNativeFile(entry)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/40 border border-indigo-500/30 text-indigo-200 text-xs font-semibold transition"
                      title="Abrir directamente con su programa de Windows (sin descargar)"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Abrir
                    </button>
                  )}
                  {entry.editable && (
                    <button
                      onClick={() => openEditor(entry)}
                      className="p-2 rounded-lg hover:bg-indigo-500/20 text-indigo-300"
                      title="Editor rápido integrado"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  )}
                  {!entry.isDir && entry.previewable && !entry.editable && (
                    <button
                      onClick={() => setPreview({ path: entry.path, name: entry.name, ext: entry.ext })}
                      className="p-2 rounded-lg hover:bg-sky-500/20 text-sky-300"
                      title="Previsualizar"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                  {!entry.isDir && (
                    <a
                      href={fileDownloadUrl(entry.path, false)}
                      className="p-2 rounded-lg hover:bg-emerald-500/20 text-emerald-300"
                      title="Descargar"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  )}
                  <button
                    onClick={() => handleRename(entry)}
                    className="px-2 py-1 text-xs rounded-lg hover:bg-slate-700 text-slate-400 hover:text-slate-200"
                    title="Renombrar"
                  >
                    Renombrar
                  </button>
                  <button
                    onClick={() => handleDelete(entry)}
                    className="p-2 rounded-lg hover:bg-rose-500/20 text-rose-400"
                    title="Mover a papelera"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Editor de Texto */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl h-[80vh] bg-slate-900 border border-slate-700 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="text-sm font-semibold text-white truncate">{editing.path}</div>
              <div className="flex items-center gap-2">
                <button
                  onClick={saveEditor}
                  disabled={editing.saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  <Save className="w-3.5 h-3.5" /> {editing.saving ? 'Guardando...' : 'Guardar y Sincronizar'}
                </button>
                <button
                  onClick={() => setEditing(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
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
              className="flex-1 w-full p-4 bg-slate-950 text-slate-100 font-mono text-sm resize-none focus:outline-none"
              spellCheck={false}
            />
          </div>
        </div>
      )}

      {/* Modal Previsualización PDF / Imagen */}
      {preview && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-5xl h-[85vh] bg-slate-900 border border-slate-700 rounded-2xl flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="text-sm font-semibold text-white truncate">{preview.name}</div>
              <div className="flex items-center gap-2">
                <a
                  href={fileDownloadUrl(preview.path, false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Descargar
                </a>
                <button
                  onClick={() => setPreview(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-950 flex items-center justify-center overflow-auto">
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
    </div>
  )
}
