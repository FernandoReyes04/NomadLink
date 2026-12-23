package sysmon

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/mem"
	"github.com/shirou/gopsutil/v4/net"
	"golang.org/x/sys/windows/registry"
)

type SystemPowerStatus struct {
	ACLineStatus        byte
	BatteryFlag         byte
	BatteryLifePercent  byte
	SystemStatusFlag    byte
	BatteryLifeTime     uint32
	BatteryFullLifeTime uint32
}

var (
	kernel32               = syscall.NewLazyDLL("kernel32.dll")
	procGetSystemPowerStat = kernel32.NewProc("GetSystemPowerStatus")
)

type BatteryStats struct {
	HasBattery bool `json:"hasBattery"`
	Percent    int  `json:"percent"`
	ACPlugged  bool `json:"acPlugged"`
	Charging   bool `json:"charging"`
}

type Metrics struct {
	Timestamp   int64        `json:"timestamp"`
	CPUPercent  float64      `json:"cpuPercent"`
	MemUsedGB   float64      `json:"memUsedGb"`
	MemTotalGB  float64      `json:"memTotalGb"`
	MemPercent  float64      `json:"memPercent"`
	DiskPath    string       `json:"diskPath"`
	DiskUsedGB  float64      `json:"diskUsedGb"`
	DiskFreeGB  float64      `json:"diskFreeGb"`
	DiskTotalGB float64      `json:"diskTotalGb"`
	DiskPercent float64      `json:"diskPercent"`
	NetUpKBs    float64      `json:"netUpKbs"`
	NetDownKBs  float64      `json:"netDownKbs"`
	UptimeSec   uint64       `json:"uptimeSec"`
	Battery     BatteryStats `json:"battery"`
}

type Alert struct {
	ID        string `json:"id"`
	Level     string `json:"level"` // "info" | "warning" | "critical"
	Title     string `json:"title"`
	Message   string `json:"message"`
	Timestamp int64  `json:"timestamp"`
}

type Monitor struct {
	mu           sync.RWMutex
	lastMetrics  Metrics
	alerts       []Alert
	lastSent     uint64
	lastRecv     uint64
	lastNetTime  time.Time
	lastACState  *bool
	lastAlertMap map[string]time.Time
}

func NewMonitor() *Monitor {
	return &Monitor{
		alerts:       make([]Alert, 0, 50),
		lastAlertMap: make(map[string]time.Time),
	}
}

func readBattery() BatteryStats {
	var sps SystemPowerStatus
	r1, _, _ := procGetSystemPowerStat.Call(uintptr(unsafe.Pointer(&sps)))
	if r1 == 0 {
		return BatteryStats{HasBattery: false, ACPlugged: true}
	}
	hasBat := (sps.BatteryFlag&128) == 0 && sps.BatteryFlag != 255
	pct := int(sps.BatteryLifePercent)
	if pct > 100 {
		pct = 100
	}
	return BatteryStats{
		HasBattery: hasBat,
		Percent:    pct,
		ACPlugged:  sps.ACLineStatus == 1,
		Charging:   (sps.BatteryFlag & 8) != 0,
	}
}

func (m *Monitor) Collect(sharedDir string, alertBatPct, alertDiskPct int) (Metrics, []Alert) {
	now := time.Now()
	metrics := Metrics{
		Timestamp: now.UnixMilli(),
		Battery:   readBattery(),
	}

	if pcts, err := cpu.Percent(0, false); err == nil && len(pcts) > 0 {
		metrics.CPUPercent = round1(pcts[0])
	}

	if vm, err := mem.VirtualMemory(); err == nil {
		metrics.MemUsedGB = round2(float64(vm.Used) / (1024 * 1024 * 1024))
		metrics.MemTotalGB = round2(float64(vm.Total) / (1024 * 1024 * 1024))
		metrics.MemPercent = round1(vm.UsedPercent)
	}

	diskTarget := sharedDir
	if diskTarget == "" {
		diskTarget = `C:\`
	} else {
		vol := filepath.VolumeName(diskTarget)
		if vol != "" {
			diskTarget = vol + `\`
		}
	}
	metrics.DiskPath = diskTarget
	if du, err := disk.Usage(diskTarget); err == nil {
		metrics.DiskUsedGB = round2(float64(du.Used) / (1024 * 1024 * 1024))
		metrics.DiskFreeGB = round2(float64(du.Free) / (1024 * 1024 * 1024))
		metrics.DiskTotalGB = round2(float64(du.Total) / (1024 * 1024 * 1024))
		metrics.DiskPercent = round1(du.UsedPercent)
	}

	if up, err := host.Uptime(); err == nil {
		metrics.UptimeSec = up
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	if ioStats, err := net.IOCounters(false); err == nil && len(ioStats) > 0 {
		sent := ioStats[0].BytesSent
		recv := ioStats[0].BytesRecv
		if !m.lastNetTime.IsZero() {
			dt := now.Sub(m.lastNetTime).Seconds()
			if dt > 0.2 {
				if sent >= m.lastSent {
					metrics.NetUpKBs = round1(float64(sent-m.lastSent) / 1024.0 / dt)
				}
				if recv >= m.lastRecv {
					metrics.NetDownKBs = round1(float64(recv-m.lastRecv) / 1024.0 / dt)
				}
			}
		}
		m.lastSent = sent
		m.lastRecv = recv
		m.lastNetTime = now
	}

	newAlerts := make([]Alert, 0)

	// Evaluar alertas
	if metrics.Battery.HasBattery {
		if m.lastACState != nil && *m.lastACState && !metrics.Battery.ACPlugged {
			a := m.pushAlertLocked("ac_unplugged", "warning", "Cargador desconectado",
				fmt.Sprintf("La laptop pasó a batería (%d%%). Si la llevas en mochila, asegúrate de que suspenda.", metrics.Battery.Percent),
				1*time.Minute)
			if a != nil {
				newAlerts = append(newAlerts, *a)
			}
		}
		ac := metrics.Battery.ACPlugged
		m.lastACState = &ac

		if !metrics.Battery.ACPlugged && metrics.Battery.Percent <= alertBatPct {
			a := m.pushAlertLocked("battery_low", "critical", "Batería baja",
				fmt.Sprintf("Batería al %d%% sin cargador. Conéctala pronto para no perder acceso remoto.", metrics.Battery.Percent),
				5*time.Minute)
			if a != nil {
				newAlerts = append(newAlerts, *a)
			}
		}
	}

	if metrics.DiskTotalGB > 0 && metrics.DiskPercent >= float64(alertDiskPct) {
		a := m.pushAlertLocked("disk_high", "warning", "Espacio en disco alto",
			fmt.Sprintf("El disco %s está al %.1f%% (%.1f GB libres).", metrics.DiskPath, metrics.DiskPercent, metrics.DiskFreeGB),
			15*time.Minute)
		if a != nil {
			newAlerts = append(newAlerts, *a)
		}
	}

	m.lastMetrics = metrics
	return metrics, newAlerts
}

func (m *Monitor) pushAlertLocked(key, level, title, msg string, cooldown time.Duration) *Alert {
	now := time.Now()
	if prev, ok := m.lastAlertMap[key]; ok && now.Sub(prev) < cooldown {
		return nil
	}
	m.lastAlertMap[key] = now
	a := Alert{
		ID:        fmt.Sprintf("%s-%d", key, now.UnixMilli()),
		Level:     level,
		Title:     title,
		Message:   msg,
		Timestamp: now.UnixMilli(),
	}
	m.alerts = append([]Alert{a}, m.alerts...)
	if len(m.alerts) > 50 {
		m.alerts = m.alerts[:50]
	}
	return &a
}

func (m *Monitor) PushCustomAlert(level, title, msg string) Alert {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	a := Alert{
		ID:        fmt.Sprintf("custom-%d", now.UnixMilli()),
		Level:     level,
		Title:     title,
		Message:   msg,
		Timestamp: now.UnixMilli(),
	}
	m.alerts = append([]Alert{a}, m.alerts...)
	if len(m.alerts) > 50 {
		m.alerts = m.alerts[:50]
	}
	return a
}

func (m *Monitor) Latest() (Metrics, []Alert) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	cp := make([]Alert, len(m.alerts))
	copy(cp, m.alerts)
	return m.lastMetrics, cp
}

func round1(v float64) float64 {
	return float64(int(v*10+0.5)) / 10
}

func round2(v float64) float64 {
	return float64(int(v*100+0.5)) / 100
}

func runHidden(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Run()
}

// ApplyHybridPowerPlan configura Windows 11:
// - Con cargador (AC): cerrar tapa = No hacer nada (0) y no suspender nunca (0).
// - Con batería (DC): cerrar tapa = Suspender (1) para proteger la laptop en mochila.
func ApplyHybridPowerPlan() error {
	cmds := [][]string{
		{"powercfg", "/setacvalueindex", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", "0"},
		{"powercfg", "/setdcvalueindex", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", "1"},
		{"powercfg", "/change", "standby-timeout-ac", "0"},
		{"powercfg", "/setactive", "SCHEME_CURRENT"},
	}
	for _, c := range cmds {
		if err := runHidden(c[0], c[1:]...); err != nil {
			return fmt.Errorf("error ejecutando %v: %w", c, err)
		}
	}
	return nil
}

// SetAutoStart agrega o quita NomadLink del inicio automático de Windows (HKCU).
func SetAutoStart(enable bool) error {
	exePath, err := os.Executable()
	if err != nil {
		return err
	}
	key, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Run`, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()

	if enable {
		return key.SetStringValue("NomadLink", fmt.Sprintf(`"%s" --minimized`, exePath))
	}
	err = key.DeleteValue("NomadLink")
	if err == registry.ErrNotExist {
		return nil
	}
	return err
}

func LockScreen() error {
	return runHidden("rundll32.exe", "user32.dll,LockWorkStation")
}

func SuspendSystem() error {
	return runHidden("rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0")
}
