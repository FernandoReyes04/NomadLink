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
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "3) Compilando ejecutable único P2P.exe con ícono de escritorio (Windows 11, sin consola)..." -ForegroundColor Cyan
$env:CGO_ENABLED = "0"
$env:GOOS = "windows"
$env:GOARCH = "amd64"
& $goExe build -ldflags="-H=windowsgui -s -w" -o "$PSScriptRoot\P2P.exe" ./cmd/nomadlink
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$sizeMB = [math]::Round((Get-Item "$PSScriptRoot\P2P.exe").Length / 1MB, 2)
Write-Host "LISTO: $PSScriptRoot\P2P.exe ($sizeMB MB)" -ForegroundColor Green
