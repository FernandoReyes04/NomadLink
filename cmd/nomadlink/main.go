package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"syscall"
	"time"

	"github.com/getlantern/systray"
	"nomadlink/internal/config"
	"nomadlink/internal/server"
	"nomadlink/internal/sysmon"
)

func openBrowser(url string) {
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
			// Si ya hay otra instancia corriendo en ese puerto, solo abrir el panel y salir
			openBrowser(localURL)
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

		mOpen := systray.AddMenuItem("Abrir Panel Web", "Abrir el portal y monitor de NomadLink")
		mFolder := systray.AddMenuItem("Abrir Carpeta de Archivos", "Abrir carpeta local sincronizada")
		systray.AddSeparator()
		mQuit := systray.AddMenuItem("Salir de NomadLink", "Detener el servidor")

		if !*minimized {
			go func() {
				time.Sleep(600 * time.Millisecond)
				openBrowser(localURL)
			}()
		}

		go func() {
			for {
				select {
				case <-mOpen.ClickedCh:
					openBrowser(localURL)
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
