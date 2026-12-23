$ErrorActionPreference = "Stop"

Write-Host "1) Compilando Frontend React + Vite..." -ForegroundColor Cyan
Push-Location "$PSScriptRoot\frontend"
npm run build
Pop-Location

$goExe = "go"
if (-not (Get-Command go -ErrorAction SilentlyContinue) -and (Test-Path "C:\Program Files\Go\bin\go.exe")) {
    $goExe = "C:\Program Files\Go\bin\go.exe"
}

Write-Host "2) Descargando dependencias Go (go mod tidy)..." -ForegroundColor Cyan
& $goExe mod tidy

Write-Host "3) Compilando ejecutable único NomadLink.exe (Windows 11, sin consola)..." -ForegroundColor Cyan
$env:CGO_ENABLED = "0"
$env:GOOS = "windows"
$env:GOARCH = "amd64"
& $goExe build -ldflags="-H=windowsgui -s -w" -o "$PSScriptRoot\NomadLink.exe" ./cmd/nomadlink

$sizeMB = [math]::Round((Get-Item "$PSScriptRoot\NomadLink.exe").Length / 1MB, 2)
Write-Host "LISTO: $PSScriptRoot\NomadLink.exe ($sizeMB MB)" -ForegroundColor Green
