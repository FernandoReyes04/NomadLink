# NomadLink — Servidor Personal Híbrido (Laptop + Torre Windows 11)

**NomadLink** convierte una laptop portátil en un servidor personal seguro accesible desde cualquier red del mundo vía **Tailscale**, con:

- **Un solo ejecutable (`NomadLink.exe`)** sin dependencias, siempre activo en la bandeja del sistema de Windows 11.
- **Portal Web moderno** para subir archivos pesados por streaming, descargar, crear carpetas, buscar, previsualizar **PDF/imágenes** y editar archivos de texto (`.txt`, `.csv`, `.md`, `.json`, etc.) en línea.
- **Unidad de Red Remota (`Z:\`) vía WebDAV** integrada para abrir y guardar Excel/PDF directamente desde el Explorador de Windows.
- **Sincronización instantánea y Respaldo Híbrido en la Torre** (con carpeta `.historial` y `.papelera` para evitar pérdida de datos).
- **Monitorización y Alertas en tiempo real** (batería, cargador, CPU, RAM, disco de 480 GB, red).
- **Modo Híbrido de Energía en Windows 11**: con cargador y tapa cerrada se mantiene encendida 24/7; con batería suspende al cerrar la tapa para no sobrecalentarse en la mochila.

---

## Guía rápida para Iván (Paso a Paso)

### 1. Instalar Tailscale en ambos equipos
1. Descarga Tailscale para Windows en la **Laptop** y en la **Torre**: https://tailscale.com/download/windows
2. Inicia sesión en Tailscale con el **mismo correo** (ej. tu Gmail personal — no necesita ser la cuenta de Windows) en ambos equipos.

### 2. Configurar la Laptop (Servidor Principal)
1. Descarga `NomadLink.exe` desde la sección **Releases** de GitHub y ejecútalo (doble clic).
2. En el asistente:
   - **Paso 1:** Verifica que Tailscale aparezca como **Conectado** (anota tu IP `100.x.y.z`).
   - **Paso 2:** Elige **Laptop (Servidor Principal)**.
   - **Paso 3:** Elige tu carpeta de documentos, crea tu usuario y contraseña, deja marcadas las opciones de **Modo Híbrido de Energía** e **Iniciar con Windows**, y guarda.

### 3. Configurar la Torre (Cliente + Respaldo Automático)
1. Descarga el mismo `NomadLink.exe` en tu Torre y ejecútalo.
2. En el asistente:
   - **Paso 1:** Verifica Tailscale.
   - **Paso 2:** Elige **Torre / PC (Cliente + Respaldo)**.
   - **Paso 3:** Haz clic en tu Laptop en la lista de equipos Tailscale detectados, escribe el mismo usuario/contraseña que pusiste en la laptop, elige la carpeta de respaldo y guarda.
3. En el Panel de la Torre:
   - Haz clic una sola vez en **Preparar Windows para WebDAV** (acepta el permiso de Administrador para habilitar el disco `Z:\` hasta 4 GB).
   - Luego haz clic en **Montar Unidad Z:**. ¡Listo! Ya verás tus archivos de la laptop como un disco más en Windows, y además se respaldarán automáticamente en la Torre.

---

## Compilar localmente (Desarrollador)

```powershell
.\build.ps1
```

Esto compila el frontend React/Vite, lo embebe dentro de Go y genera `NomadLink.exe` listo para compartir o subir a GitHub Releases.
