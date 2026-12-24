import React, { useEffect, useRef, useState } from 'react'
import { AlertTriangle, HelpCircle, X } from 'lucide-react'

export interface PromptModalConfig {
  mode: 'prompt'
  title: string
  description?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  onConfirm: (value: string) => void | Promise<void>
}

export interface ConfirmModalConfig {
  mode: 'confirm'
  title: string
  description: string
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => void | Promise<void>
}

export type GlassModalConfig = PromptModalConfig | ConfirmModalConfig

interface Props {
  modal: GlassModalConfig | null
  onClose: () => void
}

export const GlassModal: React.FC<Props> = ({ modal, onClose }) => {
  const [value, setValue] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!modal) return
    setSubmitting(false)
    if (modal.mode === 'prompt') {
      setValue(modal.defaultValue || '')
      setTimeout(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      }, 30)
    }
  }, [modal])

  useEffect(() => {
    if (!modal) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, submitting, onClose])

  if (!modal) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    if (modal.mode === 'prompt' && !value.trim()) return
    setSubmitting(true)
    try {
      if (modal.mode === 'prompt') {
        await modal.onConfirm(value.trim())
      } else {
        await modal.onConfirm()
      }
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  const isDanger = modal.mode === 'confirm' && modal.danger

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/25 backdrop-blur-md animate-fadeIn"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md glass-modal rounded-3xl overflow-hidden transition-all"
      >
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
                isDanger
                  ? 'bg-red-50 border-red-200/80 text-red-600'
                  : 'bg-blue-50 border-blue-200/80 text-[#0066FF]'
              }`}
            >
              {isDanger ? <AlertTriangle className="w-5 h-5" /> : <HelpCircle className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 tracking-tight">{modal.title}</h3>
              {modal.description && (
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{modal.description}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-900/5 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {modal.mode === 'prompt' && (
          <div className="px-6 pb-4">
            <input
              ref={inputRef}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={modal.placeholder || 'Escribe aquí...'}
              className="w-full px-4 py-2.5 rounded-2xl glass-input text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>
        )}

        <div className="px-6 py-4 bg-slate-100/60 border-t border-slate-200/70 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-full glass-btn-secondary text-xs font-semibold"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting || (modal.mode === 'prompt' && !value.trim())}
            className={`px-5 py-2 rounded-full text-xs font-semibold text-white transition disabled:opacity-45 ${
              isDanger ? 'glass-btn-danger' : 'glass-btn-primary'
            }`}
          >
            {submitting ? 'Procesando...' : modal.confirmLabel || 'Aceptar'}
          </button>
        </div>
      </form>
    </div>
  )
}
