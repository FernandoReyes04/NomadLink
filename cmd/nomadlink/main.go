package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"github.com/getlantern/systray"
	"nomadlink/internal/config"
	"nomadlink/internal/server"
	"nomadlink/internal/sysmon"
)

// openAppWindow abre NomadLink como ventana de programa de escritorio (sin barra de navegador ni pestañas)
// usando Microsoft Edge WebView/App Mode incluido en Windows 11 (con fallback a Chrome o navegador).
func openAppWindow(url string) {
	profileDir := filepath.Join(os.Getenv("LOCALAPPDATA"), "NomadLink", "AppWindow")
	_ = os.MkdirAll(profileDir, 0755)

	candidates := []string{
		`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
		`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
		`C:\Program Files\Google\Chrome\Application\chrome.exe`,
		`C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`,
	}
	for _, exe := range candidates {
		if _, err := os.Stat(exe); err == nil {
			cmd := exec.Command(exe,
				"--app="+url,
				"--user-data-dir="+profileDir,
				"--window-size=1240,800",
				"--disable-extensions",
				"--no-first-run",
			)
			if err := cmd.Start(); err == nil {
				return
			}
		}
	}

	// Fallback si no se encuentra Edge/Chrome
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = cmd.Start()
}

func openFolder(path string) {
	_ = os.MkdirAll(path, 0755)
	cmd := exec.Command("explorer", path)
	_ = cmd.Start()
}

func main() {
	minimized := flag.Bool("minimized", false, "Iniciar minimizado en la bandeja del sistema")
	noTray := flag.Bool("no-tray", false, "Ejecutar sin ícono de bandeja (modo consola/pruebas)")
	cfgPath := flag.String("config", "", "Ruta alternativa para config.json")
	flag.Parse()

	cfgMgr, err := config.Load(*cfgPath)
	if err != nil {
		log.Fatalf("Error cargando configuración: %v", err)
	}

	monitor := sysmon.NewMonitor()
	srv := server.New(cfgMgr, monitor)
	srv.StartBackground()

	cfg := cfgMgr.Get()
	addr := fmt.Sprintf("0.0.0.0:%d", cfg.Port)
	localURL := fmt.Sprintf("http://127.0.0.1:%d", cfg.Port)

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 15 * time.Second,
	}

	go func() {
		log.Printf("NomadLink escuchando en %s", addr)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Printf("Error servidor HTTP: %v", err)
			// Si ya hay otra instancia corriendo en ese puerto, solo abrir la ventana del programa y salir
			openAppWindow(localURL)
			os.Exit(0)
		}
	}()

	if *noTray {
		select {}
	}

	systray.Run(func() {
		systray.SetIcon(generateTrayIconICO())
		systray.SetTitle("NomadLink")
		systray.SetTooltip("NomadLink — Servidor Personal Híbrido (Activo)")

		mOpen := systray.AddMenuItem("Abrir NomadLink", "Abrir la ventana principal de NomadLink")
		mFolder := systray.AddMenuItem("Abrir Carpeta de Archivos", "Abrir carpeta local sincronizada")
		systray.AddSeparator()
		mQuit := systray.AddMenuItem("Salir de NomadLink", "Detener el servidor")

		if !*minimized {
			go func() {
				time.Sleep(500 * time.Millisecond)
				openAppWindow(localURL)
			}()
		}

		go func() {
			for {
				select {
				case <-mOpen.ClickedCh:
					openAppWindow(localURL)
				case <-mFolder.ClickedCh:
					openFolder(cfgMgr.Get().SharedDir)
				case <-mQuit.ClickedCh:
					systray.Quit()
					return
				}
			}
		}()
	}, func() {
		_ = httpServer.Close()
		os.Exit(0)
	})
}
