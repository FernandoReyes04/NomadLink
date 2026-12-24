package server

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
	"nomadlink/internal/auth"
	"nomadlink/internal/config"
	"nomadlink/internal/dav"
	"nomadlink/internal/files"
	"nomadlink/internal/syncer"
	"nomadlink/internal/sysmon"
	"nomadlink/internal/tailscale"
	"nomadlink/web"
)

type WSMessage struct {
	Type string `json:"type"`
	Data any    `json:"data"`
}

type Hub struct {
	mu      sync.Mutex
	clients map[*websocket.Conn]bool
}

func NewHub() *Hub {
	return &Hub{clients: make(map[*websocket.Conn]bool)}
}

func (h *Hub) Add(c *websocket.Conn) {
	h.mu.Lock()
	h.clients[c] = true
	h.mu.Unlock()
}

func (h *Hub) Remove(c *websocket.Conn) {
	h.mu.Lock()
	delete(h.clients, c)
	_ = c.Close()
	h.mu.Unlock()
}

func (h *Hub) Broadcast(msg WSMessage) {
	payload, err := json.Marshal(msg)
	if err != nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		_ = c.SetWriteDeadline(time.Now().Add(4 * time.Second))
		if err := c.WriteMessage(websocket.TextMessage, payload); err != nil {
			delete(h.clients, c)
			_ = c.Close()
		}
	}
}

type Server struct {
	cfgMgr  *config.Manager
	monitor *sysmon.Monitor
	syncEng *syncer.Engine
	hub     *Hub
	mux     *http.ServeMux
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func New(cfgMgr *config.Manager, monitor *sysmon.Monitor) *Server {
	s := &Server{
		cfgMgr:  cfgMgr,
		monitor: monitor,
		hub:     NewHub(),
		mux:     http.NewServeMux(),
	}
	s.syncEng = syncer.NewEngine(
		cfgMgr,
		func(changedPath string) {
			s.hub.Broadcast(WSMessage{
				Type: "file_changed",
				Data: map[string]any{"path": changedPath, "timestamp": time.Now().UnixMilli()},
			})
		},
		func(st syncer.Status) {
			s.hub.Broadcast(WSMessage{Type: "sync_status", Data: st})
		},
	)
	s.routes()
	return s
}

func (s *Server) StartBackground() {
	s.syncEng.Start()

	// Recolección de métricas cada 2 segundos y broadcast a todos los clientes WebSocket
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			cfg := s.cfgMgr.Get()
			m, newAlerts := s.monitor.Collect(cfg.SharedDir, cfg.AlertBatteryPct, cfg.AlertDiskPct)
			s.hub.Broadcast(WSMessage{Type: "metrics", Data: m})
			for _, a := range newAlerts {
				s.hub.Broadcast(WSMessage{Type: "alert", Data: a})
			}
		}
	}()
}

func (s *Server) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		s.mux.ServeHTTP(w, r)
	})
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !auth.VerifyRequest(s.cfgMgr.Get(), r) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "No autorizado"})
			return
		}
		next(w, r)
	}
}

func (s *Server) notifyLocalChange(path, action string) {
	s.hub.Broadcast(WSMessage{
		Type: "file_changed",
		Data: map[string]any{"path": path, "action": action, "timestamp": time.Now().UnixMilli()},
	})
	if s.cfgMgr.Get().Role == "client" {
		s.syncEng.TriggerSyncNow()
	}
}

func (s *Server) routes() {
	// WebDAV integrado
	s.mux.Handle("/dav/", dav.NewHandler(s.cfgMgr, func(p string) {
		s.notifyLocalChange(p, "webdav")
	}))
	s.mux.Handle("/dav", dav.NewHandler(s.cfgMgr, nil))

	// Endpoints públicos (estado inicial, Tailscale para wizard, login, explorador de carpetas local)
	s.mux.HandleFunc("/api/status", s.handleStatus)
	s.mux.HandleFunc("/api/tailscale", s.handleTailscale)
	s.mux.HandleFunc("/api/setup", s.handleSetup)
	s.mux.HandleFunc("/api/login", s.handleLogin)
	s.mux.HandleFunc("/api/system/browse-dirs", s.handleBrowseDirs)
	s.mux.HandleFunc("/api/system/pick-folder", s.handlePickFolder)
	s.mux.HandleFunc("/api/system/quick-folders", s.handleQuickFolders)

	// Endpoints autenticados
	s.mux.HandleFunc("/api/config", s.requireAuth(s.handleConfig))
	s.mux.HandleFunc("/api/metrics", s.requireAuth(s.handleMetrics))

	// Controles de Windows 11 y Unidad Z:
	s.mux.HandleFunc("/api/system/power-hybrid", s.requireAuth(s.handlePowerHybrid))
	s.mux.HandleFunc("/api/system/autostart", s.requireAuth(s.handleAutoStart))
	s.mux.HandleFunc("/api/system/lock", s.requireAuth(s.handleLock))
	s.mux.HandleFunc("/api/system/suspend", s.requireAuth(s.handleSuspend))
	s.mux.HandleFunc("/api/drive/mount", s.requireAuth(s.handleMountDrive))
	s.mux.HandleFunc("/api/drive/unmount", s.requireAuth(s.handleUnmountDrive))
	s.mux.HandleFunc("/api/drive/prepare-windows", s.requireAuth(s.handlePrepareWebDAV))

	// Portal de archivos
	s.mux.HandleFunc("/api/files/list", s.requireAuth(s.handleFilesList))
	s.mux.HandleFunc("/api/files/search", s.requireAuth(s.handleFilesSearch))
	s.mux.HandleFunc("/api/files/upload", s.requireAuth(s.handleFilesUpload))
	s.mux.HandleFunc("/api/files/download", s.requireAuth(s.handleFilesDownload))
	s.mux.HandleFunc("/api/files/text", s.requireAuth(s.handleFilesText))
	s.mux.HandleFunc("/api/files/mkdir", s.requireAuth(s.handleFilesMkdir))
	s.mux.HandleFunc("/api/files/create", s.requireAuth(s.handleFilesCreate))
	s.mux.HandleFunc("/api/files/rename", s.requireAuth(s.handleFilesRename))
	s.mux.HandleFunc("/api/files/delete", s.requireAuth(s.handleFilesDelete))
	s.mux.HandleFunc("/api/files/open", s.requireAuth(s.handleFilesOpen))
	s.mux.HandleFunc("/api/files/reveal", s.requireAuth(s.handleFilesReveal))

	// Sincronización híbrida
	s.mux.HandleFunc("/api/sync/manifest", s.requireAuth(s.handleSyncManifest))
	s.mux.HandleFunc("/api/sync/status", s.requireAuth(s.handleSyncStatus))
	s.mux.HandleFunc("/api/sync/now", s.requireAuth(s.handleSyncNow))

	// WebSocket
	s.mux.HandleFunc("/ws", s.handleWS)

	// Frontend embebido (SPA)
	dist, err := web.DistFS()
	if err == nil {
		fileServer := http.FileServer(http.FS(dist))
		s.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			path := strings.TrimPrefix(r.URL.Path, "/")
			if path == "" {
				path = "index.html"
			}
			if _, err := fs.Stat(dist, path); err != nil {
				r.URL.Path = "/"
			}
			fileServer.ServeHTTP(w, r)
		})
	}
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	cfg := s.cfgMgr.Public()
	writeJSON(w, http.StatusOK, map[string]any{
		"version":       "1.0.0",
		"config":        cfg,
		"authenticated": auth.VerifyRequest(s.cfgMgr.Get(), r),
		"driveMounted":  dav.IsDriveMounted(cfg.DriveLetter),
	})
}

func (s *Server) handleTailscale(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, tailscale.GetStatus())
}

// handlePickFolder abre el selector de carpetas nativo de Windows 11 siempre al frente.
func (s *Server) handlePickFolder(w http.ResponseWriter, r *http.Request) {
	cur := s.cfgMgr.Get()
	if cur.Configured && !auth.VerifyRequest(cur, r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "No autorizado"})
		return
	}

	psScript := `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Show()
$owner.Activate()
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Selecciona la carpeta para NomadLink'
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $true
$res = $dlg.ShowDialog($owner)
$owner.Close()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.SelectedPath
}
`
	cmd := exec.Command("powershell", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", psScript)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "No se pudo abrir el selector de carpetas de Windows"})
		return
	}
	selected := strings.TrimSpace(string(out))
	writeJSON(w, http.StatusOK, map[string]any{
		"cancelled": selected == "",
		"path":      selected,
	})
}

// handleQuickFolders devuelve accesos rápidos del equipo (Desktop, Documentos, Descargas, Usuario completo, Discos).
func (s *Server) handleQuickFolders(w http.ResponseWriter, r *http.Request) {
	cur := s.cfgMgr.Get()
	if cur.Configured && !auth.VerifyRequest(cur, r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "No autorizado"})
		return
	}
	home, _ := os.UserHomeDir()
	items := make([]config.SharedFolder, 0, 8)
	if home != "" {
		candidates := []config.SharedFolder{
			{Name: "Escritorio", Path: filepath.Join(home, "Desktop")},
			{Name: "Documentos", Path: filepath.Join(home, "Documents")},
			{Name: "Descargas", Path: filepath.Join(home, "Downloads")},
			{Name: "Imágenes", Path: filepath.Join(home, "Pictures")},
			{Name: "Todo mi Usuario", Path: home},
		}
		for _, c := range candidates {
			if info, err := os.Stat(c.Path); err == nil && info.IsDir() {
				items = append(items, c)
			}
		}
	}
	for ch := 'C'; ch <= 'Z'; ch++ {
		root := fmt.Sprintf("%c:\\", ch)
		if _, err := os.Stat(root); err == nil {
			items = append(items, config.SharedFolder{
				Name: fmt.Sprintf("Disco_%c", ch),
				Path: root,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"folders": items})
}

// handleBrowseDirs permite navegar unidades y carpetas locales desde el asistente para elegir la carpeta a compartir.
func (s *Server) handleBrowseDirs(w http.ResponseWriter, r *http.Request) {
	cur := s.cfgMgr.Get()
	if cur.Configured && !auth.VerifyRequest(cur, r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "No autorizado"})
		return
	}

	reqPath := strings.TrimSpace(r.URL.Query().Get("path"))
	if reqPath != "" {
		if info, err := os.Stat(reqPath); err != nil || !info.IsDir() {
			reqPath = ""
		}
	}

	// Si está vacío (o no existe aún), devolver las unidades disponibles en Windows (C:\, D:\, ...) y accesos rápidos
	if reqPath == "" {
		drives := make([]map[string]string, 0, 8)
		for ch := 'A'; ch <= 'Z'; ch++ {
			root := fmt.Sprintf("%c:\\", ch)
			if _, err := os.Stat(root); err == nil {
				drives = append(drives, map[string]string{
					"name": fmt.Sprintf("Disco local (%c:)", ch),
					"path": root,
				})
			}
		}
		home, _ := os.UserHomeDir()
		quick := make([]map[string]string, 0, 3)
		if home != "" {
			for _, q := range []struct{ label, p string }{
				{"Usuario (" + filepath.Base(home) + ")", home},
				{"Escritorio", filepath.Join(home, "Desktop")},
				{"Documentos", filepath.Join(home, "Documents")},
			} {
				if _, err := os.Stat(q.p); err == nil {
					quick = append(quick, map[string]string{"name": q.label, "path": q.p})
				}
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"current": "",
			"parent":  "",
			"quick":   quick,
			"dirs":    drives,
		})
		return
	}

	cleanPath := filepath.Clean(reqPath)
	if len(cleanPath) == 2 && cleanPath[1] == ':' {
		cleanPath += `\`
	}
	entries, err := os.ReadDir(cleanPath)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No se puede acceder a esta carpeta: " + err.Error()})
		return
	}

	dirs := make([]map[string]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		name := e.Name()
		if strings.HasPrefix(name, "$") || strings.EqualFold(name, "System Volume Information") {
			continue
		}
		dirs = append(dirs, map[string]string{
			"name": name,
			"path": filepath.Join(cleanPath, name),
		})
	}

	parent := filepath.Dir(cleanPath)
	if parent == cleanPath {
		parent = "" // volver a la lista de discos
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"current": cleanPath,
		"parent":  parent,
		"dirs":    dirs,
	})
}

func (s *Server) handleSetup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Método no permitido"})
		return
	}
	cur := s.cfgMgr.Get()
	if cur.Configured && !auth.VerifyRequest(cur, r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Ya configurado; inicia sesión para modificar"})
		return
	}

	var req struct {
		Role            string                `json:"role"`
		DeviceName      string                `json:"deviceName"`
		Username        string                `json:"username"`
		Password        string                `json:"password"`
		SharedDir       string                `json:"sharedDir"`
		SharedFolders   []config.SharedFolder `json:"sharedFolders"`
		RemoteURL       string                `json:"remoteUrl"`
		RemoteUser      string                `json:"remoteUser"`
		RemotePassword  string                `json:"remotePassword"`
		DriveLetter     string                `json:"driveLetter"`
		SyncEnabled     bool                  `json:"syncEnabled"`
		ApplyHybridPwr  bool                  `json:"applyHybridPower"`
		EnableAutoStart bool                  `json:"enableAutoStart"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}

	req.Role = config.NormalizeRole(req.Role)
	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Debes escribir un usuario de acceso"})
		return
	}
	if req.SharedDir == "" && len(req.SharedFolders) > 0 {
		req.SharedDir = req.SharedFolders[0].Path
	}
	if req.SharedDir == "" {
		req.SharedDir = config.DefaultSharedDir(req.Role)
	}
	if req.DriveLetter == "" {
		req.DriveLetter = "Z:"
	}

	var passHash string
	if req.Password != "" {
		var err error
		passHash, err = auth.HashPassword(req.Password)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Error guardando contraseña"})
			return
		}
	} else if cur.PasswordHash != "" {
		passHash = cur.PasswordHash
	} else {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Debes definir una contraseña de acceso"})
		return
	}

	var warnings []string
	hybridOK := cur.HybridPowerSet
	if req.ApplyHybridPwr {
		if err := sysmon.ApplyHybridPowerPlan(); err != nil {
			warnings = append(warnings, "No se pudo aplicar plan de energía híbrido: "+err.Error())
		} else {
			hybridOK = true
		}
	}
	autoStartOK := cur.AutoStartSet
	if req.EnableAutoStart {
		if err := sysmon.SetAutoStart(true); err != nil {
			warnings = append(warnings, "No se pudo activar inicio automático: "+err.Error())
		} else {
			autoStartOK = true
		}
	}

	err := s.cfgMgr.Update(func(c *config.Config) {
		c.Configured = true
		c.Role = req.Role
		if req.DeviceName != "" {
			c.DeviceName = req.DeviceName
		}
		c.Username = req.Username
		c.PasswordHash = passHash
		c.SharedDir = req.SharedDir
		if req.Role == "server" {
			c.SharedFolders = req.SharedFolders
		} else {
			c.SharedFolders = nil
		}
		c.RemoteURL = strings.TrimSuffix(strings.TrimSpace(req.RemoteURL), "/")
		c.RemoteUser = req.RemoteUser
		if req.RemotePassword != "" {
			c.RemotePassword = req.RemotePassword
		}
		c.DriveLetter = req.DriveLetter
		c.SyncEnabled = req.SyncEnabled
		c.HybridPowerSet = hybridOK
		c.AutoStartSet = autoStartOK
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	updated := s.cfgMgr.Get()
	token := auth.CreateToken(updated.AuthSecret, updated.Username, 7*24*time.Hour)
	roleLabel := "Servidor"
	if updated.Role == "client" {
		roleLabel = "Cliente"
	}
	s.monitor.PushCustomAlert("info", "Configuración guardada", fmt.Sprintf("NomadLink configurado en modo %s.", roleLabel))
	if updated.Role == "client" {
		s.syncEng.TriggerSyncNow()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"token":    token,
		"config":   s.cfgMgr.Public(),
		"warnings": warnings,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Método no permitido"})
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	cfg := s.cfgMgr.Get()
	if !strings.EqualFold(req.Username, cfg.Username) || !auth.CheckPassword(cfg.PasswordHash, req.Password) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Usuario o contraseña incorrectos"})
		return
	}
	token := auth.CreateToken(cfg.AuthSecret, cfg.Username, 7*24*time.Hour)
	writeJSON(w, http.StatusOK, map[string]any{
		"token":  token,
		"config": s.cfgMgr.Public(),
	})
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, s.cfgMgr.Public())
		return
	}
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Método no permitido"})
		return
	}
	var req struct {
		DeviceName      string                `json:"deviceName"`
		SharedDir       string                `json:"sharedDir"`
		SharedFolders   []config.SharedFolder `json:"sharedFolders"`
		RemoteURL       string                `json:"remoteUrl"`
		RemoteUser      string                `json:"remoteUser"`
		RemotePassword  string                `json:"remotePassword"`
		DriveLetter     string                `json:"driveLetter"`
		SyncEnabled     *bool                 `json:"syncEnabled"`
		SyncIntervalSec int                   `json:"syncIntervalSec"`
		AlertBatteryPct int                   `json:"alertBatteryPct"`
		AlertDiskPct    int                   `json:"alertDiskPct"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	err := s.cfgMgr.Update(func(c *config.Config) {
		if req.DeviceName != "" {
			c.DeviceName = req.DeviceName
		}
		if req.SharedDir != "" {
			c.SharedDir = req.SharedDir
		}
		if req.SharedFolders != nil {
			c.SharedFolders = req.SharedFolders
			if len(req.SharedFolders) > 0 {
				c.SharedDir = req.SharedFolders[0].Path
			}
		}
		if req.RemoteURL != "" {
			c.RemoteURL = strings.TrimSuffix(strings.TrimSpace(req.RemoteURL), "/")
		}
		if req.RemoteUser != "" {
			c.RemoteUser = req.RemoteUser
		}
		if req.RemotePassword != "" {
			c.RemotePassword = req.RemotePassword
		}
		if req.DriveLetter != "" {
			c.DriveLetter = req.DriveLetter
		}
		if req.SyncEnabled != nil {
			c.SyncEnabled = *req.SyncEnabled
		}
		if req.SyncIntervalSec >= 5 {
			c.SyncIntervalSec = req.SyncIntervalSec
		}
		if req.AlertBatteryPct >= 5 && req.AlertBatteryPct <= 95 {
			c.AlertBatteryPct = req.AlertBatteryPct
		}
		if req.AlertDiskPct >= 50 && req.AlertDiskPct <= 99 {
			c.AlertDiskPct = req.AlertDiskPct
		}
	})
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, s.cfgMgr.Public())
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	m, alerts := s.monitor.Latest()
	if m.Timestamp == 0 {
		cfg := s.cfgMgr.Get()
		m, _ = s.monitor.Collect(cfg.SharedDir, cfg.AlertBatteryPct, cfg.AlertDiskPct)
		_, alerts = s.monitor.Latest()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"metrics":      m,
		"alerts":       alerts,
		"sync":         s.syncEng.GetStatus(),
		"driveMounted": dav.IsDriveMounted(s.cfgMgr.Get().DriveLetter),
	})
}

func (s *Server) handlePowerHybrid(w http.ResponseWriter, r *http.Request) {
	if err := sysmon.ApplyHybridPowerPlan(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_ = s.cfgMgr.Update(func(c *config.Config) { c.HybridPowerSet = true })
	a := s.monitor.PushCustomAlert("info", "Modo Híbrido Activado", "Tapa cerrada con cargador = Encendida. Con batería = Suspender.")
	s.hub.Broadcast(WSMessage{Type: "alert", Data: a})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAutoStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enable bool `json:"enable"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if err := sysmon.SetAutoStart(req.Enable); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_ = s.cfgMgr.Update(func(c *config.Config) { c.AutoStartSet = req.Enable })
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "enabled": req.Enable})
}

func (s *Server) handleLock(w http.ResponseWriter, r *http.Request) {
	if err := sysmon.LockScreen(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleSuspend(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Suspendiendo equipo..."})
	go func() {
		time.Sleep(1 * time.Second)
		_ = sysmon.SuspendSystem()
	}()
}

func (s *Server) handleMountDrive(w http.ResponseWriter, r *http.Request) {
	cfg := s.cfgMgr.Get()
	if cfg.RemoteURL == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Configura primero la dirección del servidor"})
		return
	}
	msg, err := dav.MountDrive(cfg.DriveLetter, cfg.RemoteURL, cfg.RemoteUser, cfg.RemotePassword, cfg.SharedDir)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": msg, "driveMounted": true})
}

func (s *Server) handleUnmountDrive(w http.ResponseWriter, r *http.Request) {
	cfg := s.cfgMgr.Get()
	msg, err := dav.UnmountDrive(cfg.DriveLetter)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": msg, "driveMounted": false})
}

func (s *Server) handlePrepareWebDAV(w http.ResponseWriter, r *http.Request) {
	if err := dav.EnableWindowsWebDAV(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Debes aceptar el permiso de Administrador (UAC) para habilitar WebDAV en Windows 11: " + err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Windows 11 preparado para montar unidades WebDAV hasta 4 GB."})
}

func (s *Server) handleFilesList(w http.ResponseWriter, r *http.Request) {
	rel := r.URL.Query().Get("path")
	entries, err := files.ListMulti(s.cfgMgr.Get().GetRoots(), rel)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": rel, "entries": entries})
}

func (s *Server) handleFilesSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	entries, err := files.SearchMulti(s.cfgMgr.Get().GetRoots(), q)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"query": q, "entries": entries})
}

// handleFilesUpload usa MultipartReader en streaming para soportar archivos de varios GB sin consumir RAM.
func (s *Server) handleFilesUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Método no permitido"})
		return
	}
	dir := r.URL.Query().Get("dir")
	var mtimeMs int64
	if rawMt := r.URL.Query().Get("mtime"); rawMt != "" {
		mtimeMs, _ = strconv.ParseInt(rawMt, 10, 64)
	}
	roots := s.cfgMgr.Get().GetRoots()
	rootDir, subDir, _, _, err := files.ResolveMulti(roots, dir)
	if err != nil || rootDir == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Selecciona primero una carpeta enlazada para subir archivos"})
		return
	}

	mr, err := r.MultipartReader()
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Formato multipart inválido: " + err.Error()})
		return
	}

	uploaded := make([]map[string]any, 0)

	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Error leyendo archivo: " + err.Error()})
			return
		}
		filename := part.FileName()
		if filename == "" {
			_ = part.Close()
			continue
		}
		savedRel, size, err := files.SaveStream(rootDir, subDir, filename, part, mtimeMs)
		_ = part.Close()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		virtSaved := savedRel
		if len(roots) > 1 && dir != "" {
			virtSaved = strings.SplitN(strings.TrimPrefix(dir, "/"), "/", 2)[0] + "/" + savedRel
		}
		uploaded = append(uploaded, map[string]any{"path": virtSaved, "size": size})
		s.notifyLocalChange(virtSaved, "upload")
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "uploaded": uploaded})
}

func (s *Server) handleFilesDownload(w http.ResponseWriter, r *http.Request) {
	rel := r.URL.Query().Get("path")
	_, _, full, _, err := files.ResolveMulti(s.cfgMgr.Get().GetRoots(), rel)
	if err != nil || full == "" {
		http.Error(w, "Archivo inválido", http.StatusBadRequest)
		return
	}
	info, err := os.Stat(full)
	if err != nil || info.IsDir() {
		http.Error(w, "Archivo no encontrado", http.StatusNotFound)
		return
	}
	if r.URL.Query().Get("inline") != "1" {
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filepath.Base(full)))
	}
	http.ServeFile(w, r, full)
}

func (s *Server) handleFilesText(w http.ResponseWriter, r *http.Request) {
	roots := s.cfgMgr.Get().GetRoots()
	if r.Method == http.MethodGet {
		rel := r.URL.Query().Get("path")
		rootDir, sub, _, _, err := files.ResolveMulti(roots, rel)
		if err != nil || rootDir == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Ruta inválida"})
			return
		}
		content, err := files.ReadText(rootDir, sub, 10*1024*1024)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"path": rel, "content": content})
		return
	}
	if r.Method == http.MethodPost {
		var req struct {
			Path    string `json:"path"`
			Content string `json:"content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
			return
		}
		rootDir, sub, _, _, err := files.ResolveMulti(roots, req.Path)
		if err != nil || rootDir == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Entra a una carpeta enlazada primero"})
			return
		}
		if err := files.WriteText(rootDir, sub, req.Content); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		s.notifyLocalChange(req.Path, "edit")
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Método no permitido"})
}

func (s *Server) handleFilesMkdir(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	_, _, full, cleanVirt, err := files.ResolveMulti(s.cfgMgr.Get().GetRoots(), req.Path)
	if err != nil || full == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Entra primero a una carpeta enlazada para crear subcarpetas"})
		return
	}
	if err := os.MkdirAll(full, 0755); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	s.notifyLocalChange(cleanVirt, "mkdir")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": cleanVirt})
}

func (s *Server) handleFilesCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Método no permitido"})
		return
	}
	var req struct {
		Dir  string `json:"dir"`
		Name string `json:"name"`
		Kind string `json:"kind"` // xlsx | docx | pptx | txt | csv | md | zip | custom
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	roots := s.cfgMgr.Get().GetRoots()
	rootDir, subDir, _, _, err := files.ResolveMulti(roots, req.Dir)
	if err != nil || rootDir == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Entra primero a una carpeta enlazada para crear archivos"})
		return
	}
	cleanRel, err := files.CreateTemplateFile(rootDir, subDir, req.Name, req.Kind)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	virtPath := cleanRel
	if len(roots) > 1 && req.Dir != "" {
		virtPath = strings.SplitN(strings.TrimPrefix(req.Dir, "/"), "/", 2)[0] + "/" + cleanRel
	}
	s.notifyLocalChange(virtPath, "create")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": virtPath})
}

func (s *Server) handleFilesRename(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		NewName string `json:"newName"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	roots := s.cfgMgr.Get().GetRoots()
	rootDir, sub, _, _, err := files.ResolveMulti(roots, req.Path)
	if err != nil || rootDir == "" || sub == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No se puede renombrar una carpeta raíz enlazada"})
		return
	}
	newRel, err := files.RenamePath(rootDir, sub, req.NewName)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	virtPath := newRel
	if len(roots) > 1 {
		virtPath = strings.SplitN(strings.TrimPrefix(req.Path, "/"), "/", 2)[0] + "/" + newRel
	}
	s.notifyLocalChange(virtPath, "rename")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": virtPath})
}

func (s *Server) handleFilesDelete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	roots := s.cfgMgr.Get().GetRoots()
	rootDir, sub, _, _, err := files.ResolveMulti(roots, req.Path)
	if err != nil || rootDir == "" || sub == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No se puede eliminar una carpeta raíz enlazada"})
		return
	}
	if err := files.MoveToTrash(rootDir, sub); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.notifyLocalChange(req.Path, "delete")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// handleFilesOpen abre el archivo directamente con su aplicación nativa de Windows (Excel, Word, PDF, etc.) sin descargarlo.
func (s *Server) handleFilesOpen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido"})
		return
	}
	_, _, full, _, err := files.ResolveMulti(s.cfgMgr.Get().GetRoots(), req.Path)
	if err != nil || full == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Ruta inválida"})
		return
	}
	if _, err := os.Stat(full); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Archivo no encontrado"})
		return
	}
	cmd := exec.Command("cmd", "/c", "start", "", full)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Start(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "No se pudo abrir el archivo: " + err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"message": fmt.Sprintf("Abriendo %s en Windows. Al guardar y cerrar se sincronizará solo.", filepath.Base(full)),
	})
}

// handleFilesReveal abre la carpeta actual en el Explorador de Windows.
func (s *Server) handleFilesReveal(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	_, _, full, _, err := files.ResolveMulti(s.cfgMgr.Get().GetRoots(), req.Path)
	if err != nil || full == "" {
		full = s.cfgMgr.Get().SharedDir
	}
	_ = os.MkdirAll(full, 0755)
	cmd := exec.Command("explorer", full)
	_ = cmd.Start()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleSyncManifest(w http.ResponseWriter, r *http.Request) {
	items, err := files.BuildManifestMulti(s.cfgMgr.Get().GetRoots())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleSyncStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.syncEng.GetStatus())
}

func (s *Server) handleSyncNow(w http.ResponseWriter, r *http.Request) {
	s.syncEng.TriggerSyncNow()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	if !auth.VerifyRequest(s.cfgMgr.Get(), r) {
		http.Error(w, "No autorizado", http.StatusUnauthorized)
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	// Enviar snapshot inicial ANTES de registrar en el Hub para evitar escrituras concurrentes en gorilla/websocket
	m, alerts := s.monitor.Latest()
	_ = conn.WriteJSON(WSMessage{Type: "metrics", Data: m})
	_ = conn.WriteJSON(WSMessage{Type: "alerts", Data: alerts})
	_ = conn.WriteJSON(WSMessage{Type: "sync_status", Data: s.syncEng.GetStatus()})

	s.hub.Add(conn)

	go func() {
		defer s.hub.Remove(conn)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
