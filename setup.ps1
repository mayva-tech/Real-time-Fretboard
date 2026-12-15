# Fretboard Live setup for Windows (PowerShell).
#   .\setup.ps1               web app + optional AI backend
#   .\setup.ps1 -Cpu          CPU-only PyTorch build (smaller download)
#   .\setup.ps1 -NoBackend    web app only (browser-only mode)
#   .\setup.ps1 -Model        also download the htdemucs_6s separation model
# Installs only into this folder. Changes no system settings.
param([switch]$Cpu, [switch]$NoBackend, [switch]$Model)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 20+ is required: https://nodejs.org/' }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 20) { throw "Node.js 20+ is required (found $(node --version))." }
Write-Host 'Installing web app dependencies...'
npm ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
if ($NoBackend) { Write-Host 'Done (browser-only mode). Start with: npm run dev'; exit 0 }

$py = $null
foreach ($v in '3.13', '3.12', '3.11', '3.10') {
  if (Get-Command py -ErrorAction SilentlyContinue) { & py "-$v" -c 'import sys' 2>$null; if ($LASTEXITCODE -eq 0) { $py = @('py', "-$v"); break } }
}
if (-not $py -and (Get-Command python -ErrorAction SilentlyContinue)) {
  & python -c 'import sys; sys.exit(0 if (3,10) <= sys.version_info[:2] <= (3,13) else 1)'
  if ($LASTEXITCODE -eq 0) { $py = @('python') }
}
if (-not $py) { throw 'Python 3.10-3.13 is required for the AI backend (https://www.python.org/), or run .\setup.ps1 -NoBackend' }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Write-Warning 'FFmpeg not found: M4A/AAC need it (winget install Gyan.FFmpeg). Other formats work.' }

Write-Host 'Creating backend\.venv...'
$pyArgs = @($py | Select-Object -Skip 1) + @('-m', 'venv', 'backend\.venv')
& $py[0] @pyArgs
$vpy = 'backend\.venv\Scripts\python.exe'
& $vpy -m pip install --upgrade pip | Out-Null
if ($Cpu) { & $vpy -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu }
& $vpy -m pip install -r backend\requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }
Push-Location backend
& .venv\Scripts\python.exe -m app.cli devices
if ($Model) { & .venv\Scripts\python.exe -m app.cli models download htdemucs_6s }
else { Write-Host 'Model not downloaded. Download it from the AI Song Studio page, or: cd backend; .venv\Scripts\python.exe -m app.cli models download htdemucs_6s' }
Pop-Location
Write-Host 'Done. Start everything with .\start.ps1'
