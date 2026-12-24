# NomadLink — Servidor Personal Híbrido para Windows 11

**NomadLink** convierte cualquier equipo con Windows 11 (por ejemplo, una laptop portátil) en un **Servidor personal** seguro accesible desde cualquier red del mundo vía **Tailscale**, sincronizado en tiempo real con uno o más equipos **Cliente**.

## Descarga Directa (Windows 11)
👉 **[Descargar NomadLink.exe (v1.0.0)](https://github.com/FernandoReyes04/NomadLink/releases/download/v1.0.0/NomadLink.exe)**

*(Un único ejecutable portátil de ~9 MB, sin instaladores ni dependencias. El mismo `.exe` funciona tanto en modo **Servidor** como en modo **Cliente**.)*

---

## Características principales

- **Aplicación de escritorio nativa en pantalla completa:** se abre en su propia ventana maximizada (sin barra de navegador) y permanece siempre activo en segundo plano en la bandeja del sistema junto al reloj de Windows.
- **Roles flexibles (`Servidor` y `Cliente`):** elige libremente qué equipo aloja los archivos principales (**Servidor**) y cuál se conecta para trabajar y respaldar (**Cliente**).
- **Enlace de múltiples carpetas o todo el equipo:** enlaza una o varias carpetas con un clic (**Escritorio / Desktop**, **Documentos**, **Descargas**, **Imágenes**, **Todo mi Usuario**, discos completos) o cualquier ruta mediante el **selector nativo de carpetas de Windows 11**. Excluye automáticamente carpetas del sistema (`AppData`, `Windows`, `Program Files`, `$Recycle.Bin`, etc.).
- **Abrir y editar archivos directamente sin descargar:** haz clic en cualquier Excel, Word, PowerPoint, PDF o archivo desde el portal para abrirlo directo en su programa nativo de Windows; al guardar y cerrar se sincroniza solo.
- **Menú `+ Nuevo ▾` al estilo Windows 11:** crea ahí mismo carpetas y documentos válidos listos para abrir (**Microsoft Excel `.xlsx`**, **Word `.docx`**, **PowerPoint `.pptx`**, **Texto `.txt`**, **CSV `.csv`**, **ZIP `.zip`** o extensión libre), además de subir archivos pesados por streaming.
- **Sincronización bidireccional instantánea de 3 vías:** propaga creaciones, modificaciones y **eliminaciones** en ambos sentidos en segundos (con copias de seguridad automáticas en `.historial` y `.papelera`).
- **Unidad de Red `Z:\` (WebDAV + Modo Híbrido):** monta el almacenamiento como disco `Z:\` en el Cliente (vía WebDAV o en Modo Híbrido local sincronizado si `WebClient` no está activo).
- **Monitorización y Alertas en tiempo real:** visualiza batería, cargador, CPU, RAM, espacio en disco y tráfico de red tanto del **Servidor Remoto** como de **Este Equipo (Cliente)**.
- **Modo Híbrido de Energía para laptops (Windows 11):** con un clic configura Windows para que al cerrar la tapa con cargador se mantenga encendida 24/7, y con batería suspenda automáticamente para evitar sobrecalentamiento al transportarla.

---

## Guía rápida paso a paso

### 1. Instalar Tailscale en ambos equipos
1. Descarga e instala Tailscale para Windows en el **Servidor** y en el **Cliente**: https://tailscale.com/download/windows
2. Inicia sesión en Tailscale con el **mismo correo** (Gmail, Outlook, GitHub, etc. — es independiente de la cuenta de Windows) en ambos equipos.

### 2. Configurar el equipo Servidor
1. Descarga y ejecuta **`NomadLink.exe`**.
2. **Paso 1:** Verifica que Tailscale aparezca como **Conectado**.
3. **Paso 2:** Elige **Servidor (Principal)**.
4. **Paso 3:**
   - Agrega las carpetas que deseas enlazar (**`+ Escritorio`**, **`+ Documentos`**, **`+ Todo mi Usuario`**, o **`Examinar y agregar...`**).
   - Crea tu usuario y contraseña de acceso (libres, sin usuario predeterminado).
   - Deja activado el **Modo Híbrido de Energía** (si es laptop) e **Iniciar con Windows**.

### 3. Configurar el equipo Cliente
1. Descarga y ejecuta el mismo **`NomadLink.exe`** en el segundo equipo.
2. **Paso 1:** Verifica Tailscale.
3. **Paso 2:** Elige **Cliente (Acceso + Respaldo)**.
4. **Paso 3:**
   - Selecciona tu **Servidor** de la lista de equipos Tailscale detectados.
   - Escribe el usuario y contraseña que creaste en el Servidor y elige la carpeta local sincronizada con el botón **Examinar**.
   - Guarda y, si deseas trabajar desde el Explorador de Windows, pulsa **Montar Unidad Z:** en el panel del Cliente (y opcionalmente **Preparar Windows para WebDAV**).

---

## Compilar desde código fuente (Desarrolladores)

Requisitos: **Node.js 20+** y **Go 1.24+** en Windows.

```powershell
.\build.ps1
```

Esto compila el frontend (React + Vite + Tailwind CSS), lo embebe dentro del binario de Go y genera `NomadLink.exe` sin ventana de consola.
