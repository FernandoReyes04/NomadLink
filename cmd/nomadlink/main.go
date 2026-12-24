package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"syscall"
	"time"

	"github.com/getlantern/systray"
	"github.com/jchv/go-webview2"
	"nomadlink/internal/config"
	"nomadlink/internal/server"
	"nomadlink/internal/sysmon"
)

var (
	user32               = syscall.NewLazyDLL("user32.dll")
	procShowWindow       = user32.NewProc("ShowWindow")
	procSetForegroundWnd = user32.NewProc("SetForegroundWindow")
)

const swMaximize = 3

var (
	windowMu   sync.Mutex
	activeHWND uintptr
)

// openNativeDesktopWindow abre la aplicación dentro de una ventana Win32 nativa de P2P.exe
// usando el control WebView2 embebido (sin abrir Edge, Chrome ni ningún navegador externo).
func openNativeDesktopWindow(url string) {
	windowMu.Lock()
	if activeHWND != 0 {
		hwnd := activeHWND
		windowMu.Unlock()
		_, _, _ = procShowWindow.Call(hwnd, swMaximize)
		_, _, _ = procSetForegroundWnd.Call(hwnd)
		return
	}
	windowMu.Unlock()

	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()

		dataPath := filepath.Join(os.Getenv("LOCALAPPDATA"), "P2P", "WebView2")
		_ = os.MkdirAll(dataPath, 0755)

		w := webview2.NewWithOptions(webview2.WebViewOptions{
			Debug:     false,
			AutoFocus: true,
			DataPath:  dataPath,
			WindowOptions: webview2.WindowOptions{
				Title:  "P2P — Peer-to-Peer Sync & Remote Access",
				IconId: 1,
				Width:  1280,
				Height: 800,
				Center: true,
			},
		})
		if w == nil {
			log.Printf("No se pudo inicializar WebView2 nativo")
			return
		}

		hwnd := uintptr(w.Window())
		windowMu.Lock()
		activeHWND = hwnd
		windowMu.Unlock()

		// Maximizar a toda la pantalla disponible inmediatamente
		_, _, _ = procShowWindow.Call(hwnd, swMaximize)
		_, _, _ = procSetForegroundWnd.Call(hwnd)

		w.Navigate(url)
		w.Run()
		w.Destroy()

		windowMu.Lock()
		activeHWND = 0
		windowMu.Unlock()
	}()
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
		log.Printf("P2P escuchando en %s", addr)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Printf("Ya existe una instancia activa de P2P; abriendo ventana cliente...")
			runtime.LockOSThread()
			dataPath := filepath.Join(os.Getenv("LOCALAPPDATA"), "P2P", "WebView2")
			_ = os.MkdirAll(dataPath, 0755)
			w := webview2.NewWithOptions(webview2.WebViewOptions{
				Debug:     false,
				AutoFocus: true,
				DataPath:  dataPath,
				WindowOptions: webview2.WindowOptions{
					Title:  "P2P — Peer-to-Peer Sync & Remote Access",
					IconId: 1,
					Width:  1280,
					Height: 800,
					Center: true,
				},
			})
			if w != nil {
				hwnd := uintptr(w.Window())
				_, _, _ = procShowWindow.Call(hwnd, swMaximize)
				_, _, _ = procSetForegroundWnd.Call(hwnd)
				w.Navigate(localURL)
				w.Run()
				w.Destroy()
			}
			os.Exit(0)
		}
	}()

	if *noTray {
		select {}
	}

	systray.Run(func() {
		systray.SetIcon(generateTrayIconICO())
		systray.SetTitle("P2P")
		systray.SetTooltip("P2P — Peer-to-Peer Sync & Remote Access (Activo)")

		mOpen := systray.AddMenuItem("Abrir P2P", "Abrir la ventana principal de P2P")
		mFolder := systray.AddMenuItem("Abrir Carpeta Sincronizada", "Abrir carpeta local sincronizada")
		systray.AddSeparator()
		mQuit := systray.AddMenuItem("Salir de P2P", "Detener el servicio P2P")

		if !*minimized {
			go func() {
				time.Sleep(350 * time.Millisecond)
				openNativeDesktopWindow(localURL)
			}()
		}

		go func() {
			for {
				select {
				case <-mOpen.ClickedCh:
					openNativeDesktopWindow(localURL)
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
