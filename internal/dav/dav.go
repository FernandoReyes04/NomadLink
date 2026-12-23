package dav

import (
	"fmt"
	"net/http"
	"os"
	"os/exec"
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

// MountDrive monta el servidor WebDAV de la laptop como unidad de red (ej. Z:) en Windows 11.
func MountDrive(driveLetter, remoteURL, user, password string) (string, error) {
	drive := strings.TrimSpace(driveLetter)
	if !strings.HasSuffix(drive, ":") {
		drive += ":"
	}
	davURL := strings.TrimSuffix(remoteURL, "/") + "/dav"

	// Asegurar que el servicio WebClient esté iniciado si es posible
	_, _ = runHiddenOutput("sc", "start", "WebClient")
	// Desmontar si ya existía
	_, _ = runHiddenOutput("net", "use", drive, "/delete", "/y")

	args := []string{"use", drive, davURL, "/persistent:yes"}
	if user != "" && password != "" {
		args = []string{"use", drive, davURL, password, "/user:" + user, "/persistent:yes"}
	}
	out, err := runHiddenOutput("net", args...)
	if err != nil {
		return out, fmt.Errorf("no se pudo montar %s (%s). Nota: en Windows 11 puede requerir habilitar WebDAV HTTP (botón 'Preparar Windows para WebDAV'): %w", drive, out, err)
	}
	return fmt.Sprintf("Unidad %s montada correctamente en %s", drive, davURL), nil
}

func UnmountDrive(driveLetter string) (string, error) {
	drive := strings.TrimSpace(driveLetter)
	if !strings.HasSuffix(drive, ":") {
		drive += ":"
	}
	out, err := runHiddenOutput("net", "use", drive, "/delete", "/y")
	if err != nil {
		return out, err
	}
	return fmt.Sprintf("Unidad %s desmontada", drive), nil
}

func IsDriveMounted(driveLetter string) bool {
	drive := strings.TrimSpace(driveLetter)
	if !strings.HasSuffix(drive, ":") {
		drive += ":"
	}
	_, err := os.Stat(drive + `\`)
	return err == nil
}

// EnableWindowsWebDAV ejecuta un script elevado (UAC) que habilita WebClient + BasicAuthLevel=2 + límite 4GB en Windows 11.
func EnableWindowsWebDAV() error {
	ps := `Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\WebClient\Parameters' -Name 'BasicAuthLevel' -Value 2 -Type DWord; ` +
		`Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\WebClient\Parameters' -Name 'FileSizeLimitInBytes' -Value 4294967295 -Type DWord; ` +
		`Set-Service -Name WebClient -StartupType Automatic; ` +
		`Restart-Service -Name WebClient -Force`
	cmd := exec.Command("powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command",
		fmt.Sprintf(`Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -WindowStyle Hidden -Command "%s"'`, ps))
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Run()
}
