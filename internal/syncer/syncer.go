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
	"strings"
	"sync"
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

type Engine struct {
	cfgMgr        *config.Manager
	onFileChanged func(path string)
	onStatus      func(Status)

	mu        sync.RWMutex
	status    Status
	triggerCh chan struct{}
	stopCh    chan struct{}
	watchDir  string
	watcher   *fsnotify.Watcher
}

func NewEngine(cfgMgr *config.Manager, onFileChanged func(string), onStatus func(Status)) *Engine {
	return &Engine{
		cfgMgr:        cfgMgr,
		onFileChanged: onFileChanged,
		onStatus:      onStatus,
		triggerCh:     make(chan struct{}, 1),
		stopCh:        make(chan struct{}),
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

// watchLoop vigila la carpeta compartida en la laptop (y en la torre) para detectar cambios en tiempo real.
func (e *Engine) watchLoop() {
	var debounceTimer *time.Timer
	var lastChanged string

	for {
		cfg := e.cfgMgr.Get()
		if !cfg.Configured || cfg.SharedDir == "" {
			time.Sleep(2 * time.Second)
			continue
		}

		if e.watcher == nil || e.watchDir != cfg.SharedDir {
			if e.watcher != nil {
				_ = e.watcher.Close()
			}
			_ = os.MkdirAll(cfg.SharedDir, 0755)
			w, err := fsnotify.NewWatcher()
			if err != nil {
				time.Sleep(3 * time.Second)
				continue
			}
			e.watcher = w
			e.watchDir = cfg.SharedDir
			_ = addRecursiveWatches(w, cfg.SharedDir)
		}

		select {
		case ev, ok := <-e.watcher.Events:
			if !ok {
				e.watcher = nil
				continue
			}
			rel, err := filepath.Rel(e.watchDir, ev.Name)
			if err != nil {
				continue
			}
			relSlash := filepath.ToSlash(rel)
			if files.IsInternalPath(relSlash) || strings.HasSuffix(relSlash, ".nomadtmp") {
				continue
			}
			if ev.Has(fsnotify.Create) {
				if info, err := os.Stat(ev.Name); err == nil && info.IsDir() {
					_ = addRecursiveWatches(e.watcher, ev.Name)
				}
			}
			lastChanged = relSlash
			if debounceTimer != nil {
				debounceTimer.Stop()
			}
			debounceTimer = time.AfterFunc(600*time.Millisecond, func() {
				if e.onFileChanged != nil {
					e.onFileChanged(lastChanged)
				}
				if e.cfgMgr.Get().Role == "tower" {
					e.TriggerSyncNow()
				}
			})
		case <-time.After(5 * time.Second):
			// Revisar si cambió la carpeta configurada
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
		if !cfg.Configured || cfg.Role != "tower" || cfg.RemoteURL == "" {
			time.Sleep(3 * time.Second)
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

		dialer := websocket.Dialer{HandshakeTimeout: 6 * time.Second}
		conn, _, err := dialer.Dial(wsURL, headers)
		if err != nil {
			e.updateStatus(func(s *Status) {
				s.Role = "tower"
				s.Enabled = cfg.SyncEnabled
				s.Connected = false
				s.State = "offline"
				s.RemoteURL = cfg.RemoteURL
				s.LastMessage = "Laptop sin conexión o suspendida. Reintentando..."
			})
			time.Sleep(5 * time.Second)
			continue
		}

		e.updateStatus(func(s *Status) {
			s.Role = "tower"
			s.Enabled = cfg.SyncEnabled
			s.Connected = true
			s.State = "idle"
			s.RemoteURL = cfg.RemoteURL
			s.LastMessage = "Conectado en tiempo real con la laptop"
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
		time.Sleep(3 * time.Second)
	}
}

func (e *Engine) towerSyncLoop() {
	for {
		cfg := e.cfgMgr.Get()
		interval := time.Duration(cfg.SyncIntervalSec) * time.Second
		if interval < 10*time.Second {
			interval = 30 * time.Second
		}

		select {
		case <-e.triggerCh:
		case <-time.After(interval):
		}

		cfg = e.cfgMgr.Get()
		if !cfg.Configured || cfg.Role != "tower" || !cfg.SyncEnabled || cfg.RemoteURL == "" {
			continue
		}
		e.runHybridSync(cfg)
	}
}

func (e *Engine) runHybridSync(cfg config.Config) {
	e.updateStatus(func(s *Status) {
		s.Role = "tower"
		s.Enabled = true
		s.State = "syncing"
		s.RemoteURL = cfg.RemoteURL
		s.LastMessage = "Sincronizando con la laptop..."
	})

	client := &http.Client{Timeout: 0} // Sin timeout fijo para soportar archivos pesados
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
			s.LastMessage = "Laptop desconectada (usando respaldo local en torre)"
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

	remoteMap := make(map[string]files.ManifestItem, len(remoteItems))
	for _, it := range remoteItems {
		remoteMap[it.Path] = it
	}
	localMap := make(map[string]files.ManifestItem, len(localItems))
	for _, it := range localItems {
		localMap[it.Path] = it
	}

	syncedCount := 0

	// 1. Laptop -> Torre (respaldo y actualización de cambios de la laptop)
	for _, rItem := range remoteItems {
		if rItem.IsDir {
			full, _, err := files.ResolveSafe(cfg.SharedDir, rItem.Path)
			if err == nil {
				_ = os.MkdirAll(full, 0755)
			}
			continue
		}
		lItem, exists := localMap[rItem.Path]
		// Descargar si no existe en torre, o si la laptop tiene una versión más nueva (>2s) o distinto tamaño con fecha >=
		if !exists || rItem.ModTime > lItem.ModTime+2 || (rItem.Size != lItem.Size && rItem.ModTime >= lItem.ModTime-2) {
			if err := downloadFromLaptop(client, baseURL, cfg, rItem); err == nil {
				syncedCount++
			}
		}
	}

	// 2. Torre -> Laptop (modo híbrido: si se creó o editó un archivo en la torre más recientemente que en la laptop)
	for _, lItem := range localItems {
		if lItem.IsDir {
			continue
		}
		rItem, exists := remoteMap[lItem.Path]
		if !exists || lItem.ModTime > rItem.ModTime+2 {
			if err := uploadToLaptop(client, baseURL, cfg, lItem); err == nil {
				syncedCount++
			}
		}
	}

	msg := "Todo al día"
	if syncedCount > 0 {
		msg = fmt.Sprintf("Sincronizados %d archivo(s) correctamente", syncedCount)
	}
	e.updateStatus(func(s *Status) {
		s.Connected = true
		s.State = "idle"
		s.LastSyncAt = time.Now().UnixMilli()
		s.FilesSynced = syncedCount
		s.TotalFiles = len(remoteItems)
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
	_, _, err = files.SaveStream(cfg.SharedDir, relDir, filepath.Base(item.Path), resp.Body)
	if err != nil {
		return err
	}
	if full, _, err := files.ResolveSafe(cfg.SharedDir, item.Path); err == nil {
		t := time.Unix(item.ModTime, 0)
		_ = os.Chtimes(full, t, t)
	}
	return nil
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
	upURL := fmt.Sprintf("%s/api/files/upload?dir=%s", baseURL, url.QueryEscape(relDir))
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
