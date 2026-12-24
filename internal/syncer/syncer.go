package syncer

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/gorilla/websocket"
	"nomadlink/internal/config"
	"nomadlink/internal/files"
	"nomadlink/internal/sysmon"
)

type Status struct {
	Enabled       bool            `json:"enabled"`
	Role          string          `json:"role"`
	Connected     bool            `json:"connected"`
	State         string          `json:"state"` // "idle" | "syncing" | "offline" | "error"
	LastSyncAt    int64           `json:"lastSyncAt"`
	FilesSynced   int             `json:"filesSynced"`
	TotalFiles    int             `json:"totalFiles"`
	LastMessage   string          `json:"lastMessage"`
	RemoteURL     string          `json:"remoteUrl"`
	RemoteMetrics *sysmon.Metrics `json:"remoteMetrics,omitempty"`
	RemoteAlerts  []sysmon.Alert  `json:"remoteAlerts,omitempty"`
}

type SyncSnapshot map[string]files.ManifestItem

type Engine struct {
	cfgMgr        *config.Manager
	onFileChanged func(path string)
	onStatus      func(Status)

	mu            sync.RWMutex
	status        Status
	triggerCh     chan struct{}
	watchKey      string
	watchRoots    []config.SharedFolder
	watcher       *fsnotify.Watcher
	applyingLocal atomic.Bool
	statePath     string
}

func NewEngine(cfgMgr *config.Manager, onFileChanged func(string), onStatus func(Status)) *Engine {
	stateFile := filepath.Join(filepath.Dir(config.DefaultPath()), "sync-state.json")
	return &Engine{
		cfgMgr:        cfgMgr,
		onFileChanged: onFileChanged,
		onStatus:      onStatus,
		triggerCh:     make(chan struct{}, 2),
		statePath:     stateFile,
		status: Status{
			State:       "idle",
			LastMessage: "Esperando configuración",
		},
	}
}

func (e *Engine) Start() {
	go e.watchLoop()
	go e.towerSyncLoop()
	go e.towerWSLoop()
	go e.remoteMetricsLoop()
}

func (e *Engine) TriggerSyncNow() {
	select {
	case e.triggerCh <- struct{}{}:
	default:
	}
}

func (e *Engine) GetStatus() Status {
	e.mu.RLock()
	defer e.mu.RUnlock()
	st := e.status
	if e.status.RemoteAlerts != nil {
		st.RemoteAlerts = make([]sysmon.Alert, len(e.status.RemoteAlerts))
		copy(st.RemoteAlerts, e.status.RemoteAlerts)
	}
	return st
}

func (e *Engine) updateStatus(fn func(*Status)) {
	e.mu.Lock()
	fn(&e.status)
	snap := e.status
	e.mu.Unlock()
	if e.onStatus != nil {
		e.onStatus(snap)
	}
}

func (e *Engine) loadSnapshot() SyncSnapshot {
	snap := make(SyncSnapshot)
	data, err := os.ReadFile(e.statePath)
	if err == nil {
		_ = json.Unmarshal(data, &snap)
	}
	return snap
}

func (e *Engine) saveSnapshot(snap SyncSnapshot) {
	_ = os.MkdirAll(filepath.Dir(e.statePath), 0755)
	if data, err := json.Marshal(snap); err == nil {
		_ = os.WriteFile(e.statePath, data, 0600)
	}
}

// watchLoop vigila la carpeta compartida en la laptop y en la torre para detectar cambios al instante.
func (e *Engine) watchLoop() {
	var debounceTimer *time.Timer
	var lastChanged string
	var timerMu sync.Mutex

	for {
		cfg := e.cfgMgr.Get()
		roots := cfg.GetRoots()
		if !cfg.Configured || len(roots) == 0 {
			time.Sleep(1 * time.Second)
			continue
		}

		var keyParts []string
		for _, r := range roots {
			keyParts = append(keyParts, r.Name+"="+r.Path)
		}
		newKey := strings.Join(keyParts, "|")

		if e.watcher == nil || e.watchKey != newKey {
			if e.watcher != nil {
				_ = e.watcher.Close()
			}
			w, err := fsnotify.NewWatcher()
			if err != nil {
				time.Sleep(2 * time.Second)
				continue
			}
			e.watcher = w
			e.watchKey = newKey
			e.watchRoots = roots
			for _, r := range roots {
				_ = os.MkdirAll(r.Path, 0755)
				_ = addRecursiveWatches(w, r.Path)
			}
		}

		select {
		case ev, ok := <-e.watcher.Events:
			if !ok {
				e.watcher = nil
				continue
			}
			// Ignorar eventos generados mientras el propio syncer aplica descargas/borrados locales
			if e.applyingLocal.Load() {
				continue
			}

			var relSlash string
			for _, r := range e.watchRoots {
				rel, err := filepath.Rel(r.Path, ev.Name)
				if err == nil && !strings.HasPrefix(rel, "..") {
					rs := filepath.ToSlash(rel)
					if len(e.watchRoots) > 1 {
						relSlash = r.Name + "/" + rs
					} else {
						relSlash = rs
					}
					break
				}
			}
			if relSlash == "" || files.IsInternalPath(relSlash) {
				continue
			}
			if ev.Has(fsnotify.Create) {
				if info, err := os.Stat(ev.Name); err == nil && info.IsDir() {
					_ = addRecursiveWatches(e.watcher, ev.Name)
				}
			}

			timerMu.Lock()
			lastChanged = relSlash
			if debounceTimer != nil {
				debounceTimer.Stop()
			}
			debounceTimer = time.AfterFunc(250*time.Millisecond, func() {
				if e.onFileChanged != nil {
					e.onFileChanged(lastChanged)
				}
				if e.cfgMgr.Get().Role == "client" {
					e.TriggerSyncNow()
				}
			})
			timerMu.Unlock()
		case <-time.After(3 * time.Second):
			// Verificar si cambió SharedDir
		}
	}
}

func addRecursiveWatches(w *fsnotify.Watcher, root string) error {
	return filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(root, path)
		if rel != "." && files.IsInternalPath(filepath.ToSlash(rel)) {
			return filepath.SkipDir
		}
		_ = w.Add(path)
		return nil
	})
}

// towerWSLoop mantiene conexión WebSocket desde la Torre hacia la Laptop para recibir métricas, alertas y eventos instantáneos.
func (e *Engine) towerWSLoop() {
	for {
		cfg := e.cfgMgr.Get()
		if !cfg.Configured || cfg.Role != "client" || cfg.RemoteURL == "" {
			time.Sleep(2 * time.Second)
			continue
		}

		wsURL := strings.Replace(strings.TrimSuffix(cfg.RemoteURL, "/"), "http://", "ws://", 1)
		wsURL = strings.Replace(wsURL, "https://", "wss://", 1) + "/ws"

		headers := http.Header{}
		if cfg.RemoteUser != "" && cfg.RemotePassword != "" {
			req, _ := http.NewRequest("GET", cfg.RemoteURL, nil)
			req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)
			headers.Set("Authorization", req.Header.Get("Authorization"))
		}

		dialer := websocket.Dialer{HandshakeTimeout: 10 * time.Second}
		conn, _, err := dialer.Dial(wsURL, headers)
		if err != nil {
			// No sobrescribir s.Connected aquí: remoteMetricsLoop y runHybridSync gobiernan el estado real por HTTP.
			time.Sleep(4 * time.Second)
			continue
		}

		e.updateStatus(func(s *Status) {
			s.Role = "client"
			s.Enabled = cfg.SyncEnabled
			s.Connected = true
			if s.State == "offline" {
				s.State = "idle"
			}
			s.RemoteURL = cfg.RemoteURL
			if s.LastMessage == "" || strings.Contains(s.LastMessage, "sin conexión") {
				s.LastMessage = "Conectado en tiempo real con el servidor"
			}
		})
		e.TriggerSyncNow()

		for {
			_, msg, err := conn.ReadMessage()
			if err != nil {
				_ = conn.Close()
				break
			}
			var envelope struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(msg, &envelope); err != nil {
				continue
			}
			switch envelope.Type {
			case "metrics":
				var m sysmon.Metrics
				if json.Unmarshal(envelope.Data, &m) == nil {
					e.updateStatus(func(s *Status) {
						s.Connected = true
						s.RemoteMetrics = &m
					})
				}
			case "alerts":
				var list []sysmon.Alert
				if json.Unmarshal(envelope.Data, &list) == nil {
					e.updateStatus(func(s *Status) {
						s.RemoteAlerts = list
					})
				}
			case "alert":
				var a sysmon.Alert
				if json.Unmarshal(envelope.Data, &a) == nil {
					e.updateStatus(func(s *Status) {
						s.RemoteAlerts = append([]sysmon.Alert{a}, s.RemoteAlerts...)
						if len(s.RemoteAlerts) > 50 {
							s.RemoteAlerts = s.RemoteAlerts[:50]
						}
					})
				}
			case "file_changed":
				if e.cfgMgr.Get().SyncEnabled {
					e.TriggerSyncNow()
				}
			}
		}
		time.Sleep(2 * time.Second)
	}
}

// remoteMetricsLoop consulta /api/metrics del Servidor cada 3 segundos por HTTP para garantizar
// telemetría y estado de conexión siempre actualizados aunque el WebSocket se reconecte.
func (e *Engine) remoteMetricsLoop() {
	client := &http.Client{Timeout: 5 * time.Second}
	for {
		cfg := e.cfgMgr.Get()
		if !cfg.Configured || cfg.Role != "client" || cfg.RemoteURL == "" {
			time.Sleep(2 * time.Second)
			continue
		}

		baseURL := strings.TrimSuffix(cfg.RemoteURL, "/")
		req, err := http.NewRequest("GET", baseURL+"/api/metrics", nil)
		if err == nil {
			req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)
			resp, err := client.Do(req)
			if err != nil {
				e.updateStatus(func(s *Status) {
					s.Role = "client"
					s.Enabled = cfg.SyncEnabled
					s.Connected = false
					s.State = "offline"
					s.RemoteURL = cfg.RemoteURL
					s.LastMessage = "Servidor sin conexión o suspendido. Reintentando..."
				})
			} else {
				if resp.StatusCode == http.StatusOK {
					var payload struct {
						Metrics sysmon.Metrics `json:"metrics"`
						Alerts  []sysmon.Alert `json:"alerts"`
					}
					if json.NewDecoder(resp.Body).Decode(&payload) == nil {
						m := payload.Metrics
						e.updateStatus(func(s *Status) {
							s.Role = "client"
							s.Enabled = cfg.SyncEnabled
							s.Connected = true
							if s.State == "offline" {
								s.State = "idle"
							}
							s.RemoteURL = cfg.RemoteURL
							s.RemoteMetrics = &m
							s.RemoteAlerts = payload.Alerts
							if s.LastMessage == "" || strings.Contains(s.LastMessage, "sin conexión") {
								s.LastMessage = "Conectado en tiempo real con el servidor"
							}
						})
					}
				} else if resp.StatusCode == http.StatusUnauthorized {
					e.updateStatus(func(s *Status) {
						s.Role = "client"
						s.Connected = false
						s.State = "error"
						s.LastMessage = "Usuario o contraseña del servidor incorrectos"
					})
				}
				_ = resp.Body.Close()
			}
		}
		time.Sleep(3 * time.Second)
	}
}

func (e *Engine) towerSyncLoop() {
	for {
		cfg := e.cfgMgr.Get()
		interval := time.Duration(cfg.SyncIntervalSec) * time.Second
		if interval <= 0 || interval > 10*time.Second {
			interval = 10 * time.Second
		}

		select {
		case <-e.triggerCh:
		case <-time.After(interval):
		}

		cfg = e.cfgMgr.Get()
		if !cfg.Configured || cfg.Role != "client" || !cfg.SyncEnabled || cfg.RemoteURL == "" {
			continue
		}
		e.runHybridSync(cfg)
	}
}

func itemChanged(a, b files.ManifestItem) bool {
	if a.IsDir != b.IsDir {
		return true
	}
	if a.IsDir {
		return false
	}
	if a.Size != b.Size {
		return true
	}
	diff := a.ModTime - b.ModTime
	if diff < 0 {
		diff = -diff
	}
	return diff > 1000 // > 1 segundo de diferencia
}

// runHybridSync ejecuta una sincronización bidireccional de 3 vías (prev vs Laptop vs Torre)
// propagando creaciones, modificaciones y ELIMINACIONES en ambos sentidos de forma inmediata.
func (e *Engine) runHybridSync(cfg config.Config) {
	e.updateStatus(func(s *Status) {
		s.Role = "client"
		s.Enabled = true
		s.State = "syncing"
		s.RemoteURL = cfg.RemoteURL
		s.LastMessage = "Sincronizando con el servidor..."
	})

	client := &http.Client{Timeout: 0}
	manifestClient := &http.Client{Timeout: 15 * time.Second}

	baseURL := strings.TrimSuffix(cfg.RemoteURL, "/")
	req, err := http.NewRequest("GET", baseURL+"/api/sync/manifest", nil)
	if err != nil {
		e.failSync(err.Error())
		return
	}
	req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)

	resp, err := manifestClient.Do(req)
	if err != nil {
		e.updateStatus(func(s *Status) {
			s.Connected = false
			s.State = "offline"
			s.LastMessage = "Servidor desconectado (usando copia local en este cliente)"
		})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		e.failSync(fmt.Sprintf("Error de autenticación o servidor (%d)", resp.StatusCode))
		return
	}

	var remoteItems []files.ManifestItem
	if err := json.NewDecoder(resp.Body).Decode(&remoteItems); err != nil {
		e.failSync("Respuesta de manifiesto inválida")
		return
	}

	localItems, err := files.BuildManifest(cfg.SharedDir)
	if err != nil {
		e.failSync("Error leyendo carpeta local de respaldo: " + err.Error())
		return
	}

	prevMap := e.loadSnapshot()
	remoteMap := make(map[string]files.ManifestItem, len(remoteItems))
	for _, it := range remoteItems {
		remoteMap[it.Path] = it
	}
	localMap := make(map[string]files.ManifestItem, len(localItems))
	for _, it := range localItems {
		localMap[it.Path] = it
	}

	allPathsSet := make(map[string]struct{})
	for p := range prevMap {
		allPathsSet[p] = struct{}{}
	}
	for p := range remoteMap {
		allPathsSet[p] = struct{}{}
	}
	for p := range localMap {
		allPathsSet[p] = struct{}{}
	}

	// Separar rutas para procesar primero carpetas/creaciones (más cortas primero) y borrados (más profundas primero)
	allPaths := make([]string, 0, len(allPathsSet))
	for p := range allPathsSet {
		allPaths = append(allPaths, p)
	}
	sort.Strings(allPaths)

	var deleteLocal []string
	var deleteRemote []string
	syncedCount := 0
	localTouched := false

	e.applyingLocal.Store(true)
	defer func() {
		// Breve pausa para que fsnotify drene eventos propios antes de re-habilitarlo
		time.Sleep(150 * time.Millisecond)
		e.applyingLocal.Store(false)
		if localTouched && e.onFileChanged != nil {
			e.onFileChanged("*")
		}
	}()

	for _, p := range allPaths {
		prev, hadPrev := prevMap[p]
		rem, hasRem := remoteMap[p]
		loc, hasLoc := localMap[p]

		switch {
		case hasRem && !hasLoc:
			if hadPrev {
				// Existía antes, sigue en la Laptop, pero fue BORRADO en la Torre -> borrar en Laptop
				deleteRemote = append(deleteRemote, p)
			} else {
				// Nuevo en la Laptop -> crear/descargar en la Torre
				if rem.IsDir {
					if full, _, err := files.ResolveSafe(cfg.SharedDir, p); err == nil {
						if os.MkdirAll(full, 0755) == nil {
							syncedCount++
							localTouched = true
						}
					}
				} else {
					if err := downloadFromLaptop(client, baseURL, cfg, rem); err == nil {
						syncedCount++
						localTouched = true
					}
				}
			}

		case !hasRem && hasLoc:
			if hadPrev {
				// Existía antes, sigue en la Torre, pero fue BORRADO en la Laptop -> borrar en Torre
				deleteLocal = append(deleteLocal, p)
			} else {
				// Nuevo en la Torre -> crear/subir a la Laptop
				if loc.IsDir {
					if err := mkdirOnLaptop(manifestClient, baseURL, cfg, p); err == nil {
						syncedCount++
					}
				} else {
					if err := uploadToLaptop(client, baseURL, cfg, loc); err == nil {
						syncedCount++
					}
				}
			}

		case hasRem && hasLoc:
			if rem.IsDir && loc.IsDir {
				continue
			}
			if !itemChanged(rem, loc) {
				continue
			}
			remChanged := !hadPrev || itemChanged(rem, prev)
			locChanged := !hadPrev || itemChanged(loc, prev)

			if remChanged && !locChanged {
				if err := downloadFromLaptop(client, baseURL, cfg, rem); err == nil {
					syncedCount++
					localTouched = true
				}
			} else if locChanged && !remChanged {
				if err := uploadToLaptop(client, baseURL, cfg, loc); err == nil {
					syncedCount++
				}
			} else {
				// Ambos cambiaron o es primer sync: gana el más reciente
				if rem.ModTime >= loc.ModTime {
					if err := downloadFromLaptop(client, baseURL, cfg, rem); err == nil {
						syncedCount++
						localTouched = true
					}
				} else {
					if err := uploadToLaptop(client, baseURL, cfg, loc); err == nil {
						syncedCount++
					}
				}
			}
		}
	}

	// Aplicar borrados de lo más profundo a lo más superficial para borrar archivos antes que carpetas padres
	sort.Slice(deleteLocal, func(i, j int) bool { return len(deleteLocal[i]) > len(deleteLocal[j]) })
	for _, p := range deleteLocal {
		if err := files.MoveToTrash(cfg.SharedDir, p); err == nil {
			syncedCount++
			localTouched = true
		}
	}

	sort.Slice(deleteRemote, func(i, j int) bool { return len(deleteRemote[i]) > len(deleteRemote[j]) })
	for _, p := range deleteRemote {
		if err := deleteOnLaptop(manifestClient, baseURL, cfg, p); err == nil {
			syncedCount++
		}
	}

	// Guardar nuevo snapshot tras reconciliar
	updatedLocal, err := files.BuildManifest(cfg.SharedDir)
	if err == nil {
		newSnap := make(SyncSnapshot, len(updatedLocal))
		for _, it := range updatedLocal {
			newSnap[it.Path] = it
		}
		e.saveSnapshot(newSnap)
	}

	msg := "Todo al día"
	if syncedCount > 0 {
		msg = fmt.Sprintf("Sincronizados %d cambio(s) al instante", syncedCount)
	}
	e.updateStatus(func(s *Status) {
		s.Connected = true
		s.State = "idle"
		s.LastSyncAt = time.Now().UnixMilli()
		s.FilesSynced = syncedCount
		s.TotalFiles = len(updatedLocal)
		s.LastMessage = msg
	})
}

func (e *Engine) failSync(msg string) {
	e.updateStatus(func(s *Status) {
		s.State = "error"
		s.LastMessage = msg
	})
}

func downloadFromLaptop(client *http.Client, baseURL string, cfg config.Config, item files.ManifestItem) error {
	dlURL := fmt.Sprintf("%s/api/files/download?path=%s", baseURL, url.QueryEscape(item.Path))
	req, err := http.NewRequest("GET", dlURL, nil)
	if err != nil {
		return err
	}
	req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("status %d", resp.StatusCode)
	}

	relDir := filepath.ToSlash(filepath.Dir(item.Path))
	if relDir == "." {
		relDir = ""
	}
	_, _, err = files.SaveStream(cfg.SharedDir, relDir, filepath.Base(item.Path), resp.Body, item.ModTime)
	return err
}

func uploadToLaptop(client *http.Client, baseURL string, cfg config.Config, item files.ManifestItem) error {
	full, _, err := files.ResolveSafe(cfg.SharedDir, item.Path)
	if err != nil {
		return err
	}
	f, err := os.Open(full)
	if err != nil {
		return err
	}
	defer f.Close()

	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	go func() {
		part, err := mw.CreateFormFile("file", filepath.Base(item.Path))
		if err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		if _, err := io.Copy(part, f); err != nil {
			_ = pw.CloseWithError(err)
			return
		}
		_ = mw.Close()
		_ = pw.Close()
	}()

	relDir := filepath.ToSlash(filepath.Dir(item.Path))
	if relDir == "." {
		relDir = ""
	}
	upURL := fmt.Sprintf("%s/api/files/upload?dir=%s&mtime=%d", baseURL, url.QueryEscape(relDir), item.ModTime)
	req, err := http.NewRequest("POST", upURL, pr)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("upload status %d: %s", resp.StatusCode, string(bytes.TrimSpace(b)))
	}
	return nil
}

func deleteOnLaptop(client *http.Client, baseURL string, cfg config.Config, relPath string) error {
	body, _ := json.Marshal(map[string]string{"path": relPath})
	req, err := http.NewRequest("POST", baseURL+"/api/files/delete", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusBadRequest {
		return fmt.Errorf("delete status %d", resp.StatusCode)
	}
	return nil
}

func mkdirOnLaptop(client *http.Client, baseURL string, cfg config.Config, relPath string) error {
	body, _ := json.Marshal(map[string]string{"path": relPath})
	req, err := http.NewRequest("POST", baseURL+"/api/files/mkdir", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(cfg.RemoteUser, cfg.RemotePassword)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("mkdir status %d", resp.StatusCode)
	}
	return nil
}
