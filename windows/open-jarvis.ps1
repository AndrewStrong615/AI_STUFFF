# The JARVIS shortcut: make sure JARVIS is running, then open it in your browser.
$ErrorActionPreference = 'SilentlyContinue'
$env:WSL_UTF8 = '1'
function Up { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:8080/healthz').StatusCode -eq 200 } catch { $false } }
if (-not (Up)) {
  Start-ScheduledTask -TaskName 'JARVIS'
  for ($i = 0; $i -lt 60 -and -not (Up); $i++) { Start-Sleep -Milliseconds 500 }
}
if (-not (Up)) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("JARVIS didn't start. Run 'Set up JARVIS' again, or check the log with: wsl -d JARVIS -- tail ~/.jarvis/logs/server.log", 'JARVIS') | Out-Null
  exit 1
}
$url = (& wsl.exe -d JARVIS -u jarvis -- bash -c "grep -E '^JARVIS_PUBLIC_URL=' ~/.jarvis/jarvis.env | cut -d= -f2-" | Out-String).Trim()
if (-not $url) { $url = 'http://localhost:8080' }
Start-Process $url
