# Starts the optional AI backend (127.0.0.1:8765) and the web app (http://localhost:5173). Ctrl+C stops both.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Test-Path node_modules)) { throw 'Run .\setup.ps1 first.' }
$backend = $null
if (Test-Path backend\.venv\Scripts\python.exe) {
  $backend = Start-Process -PassThru -NoNewWindow -WorkingDirectory backend -FilePath (Resolve-Path backend\.venv\Scripts\python.exe).Path -ArgumentList '-m', 'app'
} else { Write-Host 'AI backend not installed: starting in browser-only mode (.\setup.ps1 installs it).' }
try { npm run dev -- --host 127.0.0.1 }
finally { if ($backend -and -not $backend.HasExited) { Stop-Process -Id $backend.Id } }
