package dav

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/net/webdav"
	"nomadlink/internal/auth"
	"nomadlink/internal/config"
)

func NewHandler(cfgMgr *config.Manager, onChange func(path string)) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cfg := cfgMgr.Get()
		if !auth.VerifyRequest(cfg, r) {
			w.Header().Set("WWW-Authenticate", `Basic realm="NomadLink WebDAV"`)
			http.Error(w, "Autenticación requerida", http.StatusUnauthorized)
			return
		}

		_ = os.MkdirAll(cfg.SharedDir, 0755)
		h := &webdav.Handler{
			Prefix:     "/dav",
			FileSystem: webdav.Dir(cfg.SharedDir),
			LockSystem: webdav.NewMemLS(),
			Logger: func(req *http.Request, err error) {
				if err == nil && onChange != nil {
					switch req.Method {
					case http.MethodPut, http.MethodDelete, "MKCOL", "MOVE", "COPY":
						onChange(strings.TrimPrefix(req.URL.Path, "/dav/"))
					}
				}
			},
		}
		h.ServeHTTP(w, r)
	})
}

func runHiddenOutput(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func normalizeDrive(driveLetter string) string {
	drive := strings.ToUpper(strings.TrimSpace(driveLetter))
	drive = strings.TrimSuffix(drive, `\`)
	if !strings.HasSuffix(drive, ":") {
		drive += ":"
	}
	return drive
}

// buildWebDAVUNC convierte http://100.x.y.z:8443 en \\100.x.y.z@8443\DavWWWRoot\dav
// que es el formato más compatible con el servicio WebClient de Windows 11.
func buildWebDAVUNC(remoteURL string) string {
	u, err := url.Parse(strings.TrimSpace(remoteURL))
	if err != nil || u.Hostname() == "" {
		return strings.TrimSuffix(remoteURL, "/") + "/dav"
	}
	host := u.Hostname()
	port := u.Port()
	if port == "" {
		if u.Scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	if u.Scheme == "https" {
		return fmt.Sprintf(`\\%s@SSL@%s\DavWWWRoot\dav`, host, port)
	}
	return fmt.Sprintf(`\\%s@%s\DavWWWRoot\dav`, host, port)
}

// MountDrive intenta montar la unidad Z: vía WebDAV (UNC y HTTP). Si Windows 11 tiene WebClient bloqueado/detenido,
// monta automáticamente la unidad Z: en Modo Híbrido Local apuntando a la carpeta sincronizada en tiempo real.
func MountDrive(driveLetter, remoteURL, user, password, localSyncDir string) (string, error) {
	drive := normalizeDrive(driveLetter)

	// Limpiar montajes previos (tanto subst como net use)
	_, _ = runHiddenOutput("subst", drive, "/D")
	_, _ = runHiddenOutput("net", "use", drive, "/delete", "/y")
	_, _ = runHiddenOutput("sc", "start", "WebClient")

	// 1) Intentar formato UNC WebDAV nativo de Windows 11 (\\ip@puerto\DavWWWRoot\dav)
	targets := []string{
		buildWebDAVUNC(remoteURL),
		strings.TrimSuffix(remoteURL, "/") + "/dav",
	}

	var lastOut string
	var lastErr error
	for _, target := range targets {
		args := []string{"use", drive, target, "/persistent:yes"}
		if user != "" && password != "" {
			args = []string{"use", drive, target, password, "/user:" + user, "/persistent:yes"}
		}
		out, err := runHiddenOutput("net", args...)
		if err == nil {
			return fmt.Sprintf("Unidad %s montada por WebDAV en %s", drive, target), nil
		}
		lastOut, lastErr = out, err
	}

	// 2) Fallback automático en Modo Híbrido Local (subst -> carpeta sincronizada en tiempo real)
	if localSyncDir != "" {
		_ = os.MkdirAll(localSyncDir, 0755)
		if out, err := runHiddenOutput("subst", drive, localSyncDir); err == nil {
			return fmt.Sprintf("Unidad %s montada en Modo Híbrido (%s) con sincronización instantánea al servidor.", drive, localSyncDir), nil
		} else if lastErr == nil {
			lastOut, lastErr = out, err
		}
	}

	return lastOut, fmt.Errorf("no se pudo montar %s (%s): %w", drive, lastOut, lastErr)
}

func UnmountDrive(driveLetter string) (string, error) {
	drive := normalizeDrive(driveLetter)
	_, errSubst := runHiddenOutput("subst", drive, "/D")
	outNet, errNet := runHiddenOutput("net", "use", drive, "/delete", "/y")
	if errSubst != nil && errNet != nil {
		return outNet, errNet
	}
	return fmt.Sprintf("Unidad %s desmontada correctamente", drive), nil
}

func IsDriveMounted(driveLetter string) bool {
	drive := normalizeDrive(driveLetter)
	_, err := os.Stat(drive + `\`)
	return err == nil
}

// EnableWindowsWebDAV crea un script temporal .ps1 y lo ejecuta con elevación UAC limpia
// para habilitar WebClient + BasicAuthLevel=2 + límite de 4 GB en Windows 11.
func EnableWindowsWebDAV() error {
	scriptPath := filepath.Join(os.TempDir(), "nomadlink-enable-webdav.ps1")
	logPath := filepath.Join(os.TempDir(), "nomadlink-enable-webdav.log")
	_ = os.Remove(logPath)

	scriptContent := fmt.Sprintf(`$ErrorActionPreference = 'Stop'
try {
    $regPath = 'HKLM:\SYSTEM\CurrentControlSet\Services\WebClient\Parameters'
    if (-not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }
    Set-ItemProperty -Path $regPath -Name 'BasicAuthLevel' -Value 2 -Type DWord
    Set-ItemProperty -Path $regPath -Name 'FileSizeLimitInBytes' -Value 4294967295 -Type DWord
    sc.exe config WebClient start= auto | Out-Null
    $svc = Get-Service -Name WebClient -ErrorAction Stop
    if ($svc.Status -eq 'Running') {
        Restart-Service -Name WebClient -Force
    } else {
        Start-Service -Name WebClient
    }
    Set-Content -Path '%s' -Value 'OK'
} catch {
    Set-Content -Path '%s' -Value ("ERROR: " + $_.Exception.Message)
    exit 1
}
`, logPath, logPath)

	if err := os.WriteFile(scriptPath, []byte(scriptContent), 0600); err != nil {
		return err
	}
	defer os.Remove(scriptPath)

	psLaunch := fmt.Sprintf(
		`$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','%s'; exit $p.ExitCode`,
		scriptPath,
	)
	cmd := exec.Command("powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", psLaunch)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if out, err := cmd.CombinedOutput(); err != nil {
		if logBytes, rErr := os.ReadFile(logPath); rErr == nil && len(logBytes) > 0 {
			return fmt.Errorf("%s", strings.TrimSpace(string(logBytes)))
		}
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("permiso UAC cancelado o error al configurar WebClient: %s", msg)
	}
	return nil
}
