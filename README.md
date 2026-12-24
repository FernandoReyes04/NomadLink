# P2P — Peer-to-Peer Sync & Remote Access (Windows 11)

**P2P** es una aplicación nativa de escritorio para Windows 11 que convierte cualquier equipo en un **Servidor personal** seguro accesible desde cualquier red del mundo vía **Tailscale**, sincronizado en tiempo real con uno o más equipos **Cliente**.

## Descarga Directa (Windows 11)
👉 **[Descargar P2P.exe (v1.0.0)](https://github.com/FernandoReyes04/NomadLink/releases/download/v1.0.0/P2P.exe)**

*(Un único ejecutable portátil de ~9.3 MB con ícono de escritorio propio, sin instaladores, sin consola y sin abrir navegadores externos. El mismo `.exe` funciona tanto en modo **Servidor** como en modo **Cliente**.)*

---

## Características principales

- **Aplicación 100% nativa de escritorio (Win32 + WebView2):** se ejecuta en su propia ventana maximizada de Windows 11 con su propio proceso e ícono `P2P` (sin abrir Edge ni Chrome) y permanece activa en segundo plano desde la bandeja del sistema.
- **Diseño Liquid Glass con Modo Claro y Modo Oscuro:** interfaz formal, limpia y minimalista inspirada en macOS Tahoe / iOS Liquid Glass, con switch rápido **Claro / Oscuro** en la barra superior y modales propios integrados.
- **Roles flexibles (`Servidor` y `Cliente`):** elige libremente qué equipo aloja las carpetas principales (**Servidor**) y cuál se conecta para trabajar y respaldar (**Cliente**).
- **Enlace de múltiples carpetas o todo el equipo:** enlaza una o varias carpetas con un clic (**Escritorio / Desktop**, **Documentos**, **Descargas**, **Imágenes**, **Todo mi Usuario**, discos completos) o cualquier ruta mediante el **selector nativo de carpetas de Windows 11**. Excluye automáticamente carpetas del sistema (`AppData`, `Windows`, `Program Files`, `$Recycle.Bin`, etc.).
- **Abrir y editar archivos directamente sin descargar:** haz clic en cualquier Excel, Word, PowerPoint, PDF o archivo desde el programa para abrirlo directo en su aplicación nativa de Windows; al guardar y cerrar se sincroniza solo.
- **Menú `+ Nuevo ▾` al estilo Windows 11:** crea ahí mismo carpetas y documentos válidos listos para abrir (**Microsoft Excel `.xlsx`**, **Word `.docx`**, **PowerPoint `.pptx`**, **Texto `.txt`**, **CSV `.csv`**, **ZIP `.zip`** o extensión libre), además de subir archivos pesados por streaming.
- **Sincronización bidireccional instantánea de 3 vías:** propaga creaciones, modificaciones y **eliminaciones** en ambos sentidos en segundos (con copias de seguridad automáticas en `.historial` y `.papelera`).
- **Unidad de Red `Z:\` (WebDAV + Modo Híbrido):** monta el almacenamiento como disco `Z:\` en el Cliente (vía WebDAV nativo de Windows 11 o en Modo Híbrido local sincronizado automáticamente si `WebClient` no está activo).
- **Monitorización y Alertas en tiempo real (WebSocket + HTTP):**
  - En el **Cliente**, el monitor muestra en vivo los datos y alertas del **Servidor** (batería, cargador, CPU, RAM, almacenamiento y tráfico de red) junto a una franja compacta con el resumen mínimo de *Mi Equipo*.
  - En el **Servidor**, se muestra únicamente el panel normal de control y métricas del propio Servidor.
- **Modo Híbrido de Energía para laptops (Windows 11):** con un clic configura Windows para que al cerrar la tapa con cargador se mantenga encendida 24/7, y con batería suspenda automáticamente.

---

## Guía rápida paso a paso

### 1. Instalar Tailscale en ambos equipos
1. Descarga e instala Tailscale para Windows en el **Servidor** y en el **Cliente**: https://tailscale.com/download/windows
2. Inicia sesión en Tailscale con el **mismo correo** (Gmail, Outlook, GitHub, etc. — es independiente de la cuenta de Windows) en ambos equipos.

### 2. Configurar el equipo Servidor
1. Descarga y ejecuta **`P2P.exe`**.
2. **Paso 1:** Verifica que Tailscale aparezca como **Conectado**.
3. **Paso 2:** Elige **Servidor (Principal)**.
4. **Paso 3:** Agrega las carpetas que deseas enlazar (**`+ Escritorio`**, **`+ Documentos`**, **`+ Todo mi Usuario`**, o **`Examinar y agregar...`**), crea tu usuario y contraseña de acceso, y guarda.

### 3. Configurar el equipo Cliente
1. Descarga y ejecuta el mismo **`P2P.exe`** en el segundo equipo.
2. **Paso 1:** Verifica Tailscale.
3. **Paso 2:** Elige **Cliente (Acceso + Respaldo)**.
4. **Paso 3:** Selecciona tu **Servidor** de la lista Tailscale, escribe el usuario y contraseña del Servidor, elige la carpeta local con **Examinar** y guarda.

---

## Compilar desde código fuente

Requisitos: **Node.js 20+** y **Go 1.24+** en Windows.

```powershell
.\build.ps1
```

Esto compila el frontend (React + Vite + Tailwind CSS), lo embebe en Go junto con la ventana nativa WebView2 y el ícono de escritorio (`rsrc_windows_amd64.syso`), y genera **`P2P.exe`**.
