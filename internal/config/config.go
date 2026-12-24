package config

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

type SharedFolder struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type Config struct {
	Configured      bool           `json:"configured"`
	Role            string         `json:"role"` // "server" | "client"
	DeviceName      string         `json:"deviceName"`
	Port            int            `json:"port"`
	Username        string         `json:"username"`
	PasswordHash    string         `json:"passwordHash,omitempty"`
	AuthSecret      string         `json:"authSecret,omitempty"`
	SharedDir       string         `json:"sharedDir"`
	SharedFolders   []SharedFolder `json:"sharedFolders,omitempty"`
	RemoteURL       string         `json:"remoteUrl"`
	RemoteUser      string         `json:"remoteUser"`
	RemotePassword  string         `json:"remotePassword,omitempty"`
	DriveLetter     string         `json:"driveLetter"`
	SyncEnabled     bool           `json:"syncEnabled"`
	SyncIntervalSec int            `json:"syncIntervalSec"`
	AlertBatteryPct int            `json:"alertBatteryPct"`
	AlertDiskPct    int            `json:"alertDiskPct"`
	HybridPowerSet  bool           `json:"hybridPowerSet"`
	AutoStartSet    bool           `json:"autoStartSet"`
}

// PublicConfig es la vista segura que se devuelve al frontend (sin secretos).
type PublicConfig struct {
	Configured      bool           `json:"configured"`
	Role            string         `json:"role"`
	DeviceName      string         `json:"deviceName"`
	Port            int            `json:"port"`
	Username        string         `json:"username"`
	SharedDir       string         `json:"sharedDir"`
	SharedFolders   []SharedFolder `json:"sharedFolders"`
	RemoteURL       string         `json:"remoteUrl"`
	RemoteUser      string         `json:"remoteUser"`
	HasRemotePass   bool           `json:"hasRemotePass"`
	DriveLetter     string         `json:"driveLetter"`
	SyncEnabled     bool           `json:"syncEnabled"`
	SyncIntervalSec int            `json:"syncIntervalSec"`
	AlertBatteryPct int            `json:"alertBatteryPct"`
	AlertDiskPct    int            `json:"alertDiskPct"`
	HybridPowerSet  bool           `json:"hybridPowerSet"`
	AutoStartSet    bool           `json:"autoStartSet"`
}

// GetRoots devuelve todas las carpetas enlazadas activas (soporta 1 o múltiples carpetas).
func (c Config) GetRoots() []SharedFolder {
	if c.Role == "server" && len(c.SharedFolders) > 0 {
		out := make([]SharedFolder, 0, len(c.SharedFolders))
		seen := make(map[string]bool)
		for _, f := range c.SharedFolders {
			p := filepath.Clean(f.Path)
			if p == "" || p == "." {
				continue
			}
			name := f.Name
			if name == "" {
				name = filepath.Base(p)
				if name == "" || name == `\` || name == "/" {
					name = "Disco_" + string(p[0])
				}
			}
			if seen[name] {
				continue
			}
			seen[name] = true
			out = append(out, SharedFolder{Name: name, Path: p})
		}
		if len(out) > 0 {
			return out
		}
	}
	if c.SharedDir != "" {
		return []SharedFolder{{Name: filepath.Base(c.SharedDir), Path: filepath.Clean(c.SharedDir)}}
	}
	return nil
}

type Manager struct {
	mu   sync.RWMutex
	path string
	cfg  Config
}

func DefaultPath() string {
	appData := os.Getenv("APPDATA")
	if appData == "" {
		home, _ := os.UserHomeDir()
		appData = home
	}
	return filepath.Join(appData, "NomadLink", "config.json")
}

func NormalizeRole(role string) string {
	switch role {
	case "tower", "client":
		return "client"
	default:
		return "server"
	}
}

func DefaultSharedDir(role string) string {
	home, _ := os.UserHomeDir()
	if home == "" {
		home = `C:\`
	}
	if NormalizeRole(role) == "client" {
		return filepath.Join(home, "NomadLink", "Respaldo")
	}
	return filepath.Join(home, "NomadLink", "Archivos")
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func Load(path string) (*Manager, error) {
	if path == "" {
		path = DefaultPath()
	}
	host, _ := os.Hostname()
	if host == "" {
		host = "NomadLink-PC"
	}

	m := &Manager{
		path: path,
		cfg: Config{
			Configured:      false,
			Role:            "server",
			DeviceName:      host,
			Port:            8443,
			Username:        "",
			AuthSecret:      randomHex(32),
			SharedDir:       DefaultSharedDir("server"),
			DriveLetter:     "Z:",
			SyncEnabled:     true,
			SyncIntervalSec: 30,
			AlertBatteryPct: 20,
			AlertDiskPct:    85,
		},
	}

	data, err := os.ReadFile(path)
	if err == nil {
		_ = json.Unmarshal(data, &m.cfg)
		m.cfg.Role = NormalizeRole(m.cfg.Role)
		if m.cfg.AuthSecret == "" {
			m.cfg.AuthSecret = randomHex(32)
		}
		if m.cfg.Port == 0 {
			m.cfg.Port = 8443
		}
		if m.cfg.DriveLetter == "" {
			m.cfg.DriveLetter = "Z:"
		}
		if m.cfg.SyncIntervalSec < 5 {
			m.cfg.SyncIntervalSec = 30
		}
		if m.cfg.AlertBatteryPct <= 0 {
			m.cfg.AlertBatteryPct = 20
		}
		if m.cfg.AlertDiskPct <= 0 {
			m.cfg.AlertDiskPct = 85
		}
	}

	return m, nil
}

func (m *Manager) Get() Config {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.cfg
}

func (m *Manager) Public() PublicConfig {
	c := m.Get()
	return PublicConfig{
		Configured:      c.Configured,
		Role:            c.Role,
		DeviceName:      c.DeviceName,
		Port:            c.Port,
		Username:        c.Username,
		SharedDir:       c.SharedDir,
		SharedFolders:   c.GetRoots(),
		RemoteURL:       c.RemoteURL,
		RemoteUser:      c.RemoteUser,
		HasRemotePass:   c.RemotePassword != "",
		DriveLetter:     c.DriveLetter,
		SyncEnabled:     c.SyncEnabled,
		SyncIntervalSec: c.SyncIntervalSec,
		AlertBatteryPct: c.AlertBatteryPct,
		AlertDiskPct:    c.AlertDiskPct,
		HybridPowerSet:  c.HybridPowerSet,
		AutoStartSet:    c.AutoStartSet,
	}
}

func (m *Manager) Update(fn func(*Config)) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	fn(&m.cfg)
	if m.cfg.SharedDir != "" {
		_ = os.MkdirAll(m.cfg.SharedDir, 0755)
	}
	return m.saveLocked()
}

func (m *Manager) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(m.path), 0755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(m.cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(m.path, data, 0600)
}
