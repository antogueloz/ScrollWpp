param(
  [string]$Message = "Actualizacion del sistema",
  [ValidateSet('patch', 'minor', 'major', 'none')]
  [string]$Bump = 'patch'
)

$ErrorActionPreference = 'Stop'

Write-Host "=== Publicando nueva version de ARM Scroll en GitHub ===" -ForegroundColor Cyan

Write-Host "[1/4] Compilando backend (server)..." -ForegroundColor Yellow
npm --prefix server run build
if ($LASTEXITCODE -ne 0) { throw "Fallo la compilacion de server" }

Write-Host "[2/4] Compilando frontend (web)..." -ForegroundColor Yellow
npm --prefix web run build
if ($LASTEXITCODE -ne 0) { throw "Fallo la compilacion de web" }

$verFile = Join-Path $PSScriptRoot 'VERSION'
$current = if (Test-Path $verFile) { (Get-Content $verFile -Raw).Trim() } else { '1.0.0' }
if ($Bump -ne 'none') {
  $parts = $current.Split('.')
  if ($parts.Count -ne 3) { $parts = @('1','0','0') }
  $maj = [int]$parts[0]; $min = [int]$parts[1]; $pat = [int]$parts[2]
  switch ($Bump) {
    'major' { $maj++; $min = 0; $pat = 0 }
    'minor' { $min++; $pat = 0 }
    'patch' { $pat++ }
  }
  $next = "$maj.$min.$pat"
} else {
  $next = $current
}

Set-Content -Path $verFile -Value $next -NoNewline -Encoding UTF8

Write-Host "[3/4] Creando commit y tag v$next..." -ForegroundColor Yellow
git add -A
git commit -m "v${next}: $Message"
if ($LASTEXITCODE -ne 0) { throw "No hay cambios para commitear o fallo git commit" }

$existingTag = git tag -l "v$next"
if (-not $existingTag) {
  git tag -a "v$next" -m "Release v$next - $Message"
}

$remote = git remote 2>$null
if ($remote -contains 'origin') {
  Write-Host "[4/4] Subiendo a GitHub (origin + tags)..." -ForegroundColor Yellow
  git push -u origin HEAD
  git push origin --tags
  Write-Host ""
  Write-Host "[OK] Version v$next publicada en GitHub." -ForegroundColor Green
  Write-Host "En tu celular Termux ahora solo escribe: scroll-update" -ForegroundColor Cyan
} else {
  Write-Host ""
  Write-Host "[OK] Commit y tag v$next creados localmente." -ForegroundColor Green
  Write-Host "Aun no has vinculado tu repositorio de GitHub. Ejecuta una sola vez:" -ForegroundColor Yellow
  Write-Host "  git remote add origin https://github.com/antogueloz/ScrollWpp.git"
  Write-Host "  git push -u origin main --tags"
}
