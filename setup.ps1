# Fretboard Live setup for Windows (PowerShell 5.1 or 7).
#   .\setup.ps1               web app + optional AI backend
#   .\setup.ps1 -Cpu          CPU-only PyTorch build (smaller download)
#   .\setup.ps1 -NoBackend    web app only (browser-only mode)
#   .\setup.ps1 -Model        also download the htdemucs_6s separation model
#   .\setup.ps1 -Check        only check prerequisites (Node, Python, FFmpeg, GPU); installs nothing
#   .\setup.ps1 -BackendOnly  (re)install only the AI backend; leaves node_modules alone
# If scripts are blocked: powershell -ExecutionPolicy Bypass -File .\setup.ps1
# Installs only into this folder. Changes no system settings.
param([switch]$Cpu, [switch]$NoBackend, [switch]$Model, [switch]$Check, [switch]$BackendOnly)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Runs a native command and reports success by exit code. In Windows PowerShell 5.1, redirected
# stderr of a native program becomes an error record, which 'Stop' would turn into a crash.
function Test-Native([string]$Exe, [string[]]$Arguments) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Exe @Arguments 2>&1 | Out-Null; return ($LASTEXITCODE -eq 0) }
  catch { return $false }
  finally { $ErrorActionPreference = $old }
}
function Invoke-Checked([string]$What, [string]$Exe, [string[]]$Arguments) {
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

function Find-Python {
  if (Get-Command py -ErrorAction SilentlyContinue) {
    foreach ($v in '3.13', '3.12', '3.11', '3.10') {
      if (Test-Native 'py' @("-$v", '-c', 'import sys')) { return @('py', "-$v") }
    }
  }
  if (Get-Command python -ErrorAction SilentlyContinue) {
    if (Test-Native 'python' @('-c', 'import sys; sys.exit(0 if (3,10) <= sys.version_info[:2] <= (3,13) else 1)')) { return @('python') }
  }
  return $null
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 20+ is required: https://nodejs.org/' }
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 20) { throw "Node.js 20+ is required (found $(node --version))." }

if ($Check) {
  Write-Host "PowerShell: $($PSVersionTable.PSVersion)"
  Write-Host "Node.js:    $(node --version)"
  $py = Find-Python
  if ($py) { $pyRest = @($py | Select-Object -Skip 1); Write-Host "Python:     $(& $py[0] @pyRest --version 2>&1) (via '$($py -join ' ')')" }
  else { Write-Host 'Python:     none of 3.10-3.13 found (needed only for the AI backend)' }
  if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { Write-Host 'FFmpeg:     found' } else { Write-Host 'FFmpeg:     not found (M4A/AAC need it: winget install Gyan.FFmpeg)' }
  if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) { Write-Host "NVIDIA GPU: $((nvidia-smi --query-gpu=name --format=csv,noheader) -join ', ')" } else { Write-Host 'NVIDIA GPU: none detected (separation runs on the CPU)' }
  if (Test-Path backend\.venv\Scripts\python.exe) { Write-Host 'Backend:    backend\.venv present' } else { Write-Host 'Backend:    not installed' }
  exit 0
}

if (-not $BackendOnly) {
  Write-Host 'Installing web app dependencies...'
  Invoke-Checked 'npm ci' 'npm' @('ci')
}
if ($NoBackend) { Write-Host 'Done (browser-only mode). Start with: npm run dev'; exit 0 }

$py = Find-Python
if (-not $py) { throw 'Python 3.10-3.13 is required for the AI backend (https://www.python.org/), or run .\setup.ps1 -NoBackend' }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Write-Warning 'FFmpeg not found: M4A/AAC need it (winget install Gyan.FFmpeg). Other formats work.' }

Write-Host "Creating backend\.venv with $($py -join ' ')..."
$pyArgs = @($py | Select-Object -Skip 1) + @('-m', 'venv', 'backend\.venv')
Invoke-Checked 'Creating the virtual environment' $py[0] $pyArgs
$vpy = 'backend\.venv\Scripts\python.exe'
Invoke-Checked 'Upgrading pip' $vpy @('-m', 'pip', 'install', '--upgrade', 'pip')
if ($Cpu) { Invoke-Checked 'Installing CPU PyTorch' $vpy @('-m', 'pip', 'install', 'torch', 'torchaudio', '--index-url', 'https://download.pytorch.org/whl/cpu') }
Invoke-Checked 'pip install -r backend\requirements.txt' $vpy @('-m', 'pip', 'install', '-r', 'backend\requirements.txt')
Push-Location backend
try {
  Invoke-Checked 'Device check' '.venv\Scripts\python.exe' @('-m', 'app.cli', 'devices')
  if ($Model) { Invoke-Checked 'Model download' '.venv\Scripts\python.exe' @('-m', 'app.cli', 'models', 'download', 'htdemucs_6s') }
  else { Write-Host 'Model not downloaded. Download it from the AI Song Studio page, or: cd backend; .venv\Scripts\python.exe -m app.cli models download htdemucs_6s' }
} finally { Pop-Location }
Write-Host 'Done. Start everything with .\start.ps1'
