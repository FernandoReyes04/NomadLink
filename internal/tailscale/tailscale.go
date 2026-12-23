package tailscale

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

type PeerInfo struct {
	HostName string `json:"hostName"`
	DNSName  string `json:"dnsName"`
	IP       string `json:"ip"`
	Online   bool   `json:"online"`
	OS       string `json:"os"`
}

type Status struct {
	Installed    bool       `json:"installed"`
	Running      bool       `json:"running"`
	BackendState string     `json:"backendState"`
	SelfIP       string     `json:"selfIp"`
	HostName     string     `json:"hostName"`
	DNSName      string     `json:"dnsName"`
	Peers        []PeerInfo `json:"peers"`
	Error        string     `json:"error,omitempty"`
}

func findTailscaleExe() string {
	if p, err := exec.LookPath("tailscale"); err == nil {
		return p
	}
	candidates := []string{
		`C:\Program Files\Tailscale\tailscale.exe`,
		`C:\Program Files (x86)\Tailscale\tailscale.exe`,
		filepath.Join(os.Getenv("LOCALAPPDATA"), "Tailscale", "tailscale.exe"),
	}
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			return c
		}
	}
	return ""
}

type rawStatus struct {
	BackendState string `json:"BackendState"`
	Self         struct {
		HostName     string   `json:"HostName"`
		DNSName      string   `json:"DNSName"`
		TailscaleIPs []string `json:"TailscaleIPs"`
	} `json:"Self"`
	Peer map[string]struct {
		HostName     string   `json:"HostName"`
		DNSName      string   `json:"DNSName"`
		TailscaleIPs []string `json:"TailscaleIPs"`
		Online       bool     `json:"Online"`
		OS           string   `json:"OS"`
	} `json:"Peer"`
}

func pickIPv4(ips []string) string {
	for _, ip := range ips {
		if !strings.Contains(ip, ":") {
			return ip
		}
	}
	if len(ips) > 0 {
		return ips[0]
	}
	return ""
}

func GetStatus() Status {
	exe := findTailscaleExe()
	if exe == "" {
		return Status{
			Installed:    false,
			Running:      false,
			BackendState: "NotInstalled",
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, exe, "status", "--json")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		return Status{
			Installed:    true,
			Running:      false,
			BackendState: "Stopped",
			Error:        "Tailscale está instalado pero no conectado o detenido.",
		}
	}

	var raw rawStatus
	if err := json.Unmarshal(out, &raw); err != nil {
		return Status{
			Installed:    true,
			Running:      false,
			BackendState: "Error",
			Error:        err.Error(),
		}
	}

	st := Status{
		Installed:    true,
		Running:      raw.BackendState == "Running",
		BackendState: raw.BackendState,
		SelfIP:       pickIPv4(raw.Self.TailscaleIPs),
		HostName:     raw.Self.HostName,
		DNSName:      strings.TrimSuffix(raw.Self.DNSName, "."),
		Peers:        make([]PeerInfo, 0, len(raw.Peer)),
	}

	for _, p := range raw.Peer {
		st.Peers = append(st.Peers, PeerInfo{
			HostName: p.HostName,
			DNSName:  strings.TrimSuffix(p.DNSName, "."),
			IP:       pickIPv4(p.TailscaleIPs),
			Online:   p.Online,
			OS:       p.OS,
		})
	}
	return st
}
