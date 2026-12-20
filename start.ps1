# Starts the optional AI backend (127.0.0.1:8765) and the web app (http://localhost:5173). Ctrl+C stops both.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Test-Path node_modules)) { throw 'Run .\setup.ps1 first.' }
$backend = $null
if (Test-Path backend\.venv\Scripts\python.exe) {
  $backend = Start-Process -PassThru -NoNewWindow -WorkingDirectory backend -FilePath (Resolve-Path backend\.venv\Scripts\python.exe).Path -ArgumentList '-m', 'app'
  # report a backend that fails to start (e.g. port 8765 in use) instead of silently running browser-only
  $up = $false
  for ($i = 0; $i -lt 30 -and -not $up -and -not $backend.HasExited; $i++) {
    Start-Sleep -Milliseconds 500
    try { $up = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8765/api/v1/health).StatusCode -eq 200 } catch { $up = $false }
  }
  if ($up) { Write-Host 'AI backend running on http://127.0.0.1:8765' }
  elseif ($backend.HasExited) { Write-Warning "The AI backend exited (code $($backend.ExitCode)). Is port 8765 already in use? Continuing in browser-only mode." }
  else { Write-Warning 'The AI backend did not answer within 15 s; Song Studio will retry the connection.' }
} else { Write-Host 'AI backend not installed: starting in browser-only mode (.\setup.ps1 installs it).' }
# --strictPort: the backend only accepts the default dev origin (5173), so never move to another port silently
try { npm run dev -- --host 127.0.0.1 --strictPort }
finally { if ($backend -and -not $backend.HasExited) { Stop-Process -Id $backend.Id } }
