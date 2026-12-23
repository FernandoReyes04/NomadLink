const TOKEN_KEY = 'nomadlink_token'

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(t: string) {
  if (t) {
    localStorage.setItem(TOKEN_KEY, t)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

export async function apiFetch<T = any>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {
    ...(opts.headers as Record<string, string> | undefined),
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  if (opts.body && !(opts.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(path, { ...opts, headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.error || `Error HTTP ${res.status}`)
  }
  return data as T
}

export function uploadFilesWithProgress(
  dir: string,
  files: FileList | File[],
  onProgress: (pct: number, loaded: number, total: number) => void
): Promise<any> {
  return new Promise((resolve, reject) => {
    const fd = new FormData()
    Array.from(files).forEach((f) => fd.append('file', f, f.name))

    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/files/upload?dir=${encodeURIComponent(dir)}`)
    const token = getToken()
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded, ev.total)
      }
    }
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || '{}')
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(json)
        } else {
          reject(new Error(json.error || `Error al subir (${xhr.status})`))
        }
      } catch {
        reject(new Error(`Error al subir (${xhr.status})`))
      }
    }
    xhr.onerror = () => reject(new Error('Error de red durante la subida'))
    xhr.send(fd)
  })
}

export function fileDownloadUrl(path: string, inline = false): string {
  const tok = encodeURIComponent(getToken())
  return `/api/files/download?path=${encodeURIComponent(path)}&inline=${inline ? '1' : '0'}&token=${tok}`
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`
}

export function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}
