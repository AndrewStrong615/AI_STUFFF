# JARVIS for Windows. Sets up JARVIS on this PC, as you:
#   - its own private Ubuntu inside WSL (Windows' free built-in Linux), named "JARVIS"
#   - JARVIS inside it (windows/install-wsl.sh), with Claude Code signed in to your plan
#   - a "JARVIS" background task that starts when you log in, restarts JARVIS if it stops, and keeps
#     the PC from going to sleep on its own while it runs
#   - JARVIS shortcuts in the Start menu and on the desktop
# Re-running is safe: it updates JARVIS and keeps your settings and secrets.
# "Set up JARVIS.cmd" runs this. Windows PowerShell 5.1 compatible; keep this file ASCII.
param(
  [switch]$NonInteractive,   # never prompt (CI); answers come from environment variables
  [int]$WslVersion = 2,      # 1 only for CI runners without virtualization
  [switch]$NoOpen
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:WSL_UTF8 = '1'
$Distro = 'JARVIS'
$Root = Join-Path $env:LOCALAPPDATA 'JARVIS'
$Payload = Split-Path -Parent $PSScriptRoot
$Port = 8080
$Steps = 8

function Say($m) { Write-Host ''; Write-Host $m -ForegroundColor Cyan }
function Note($m) { Write-Host "  $m" }
function Die($m) { Write-Host ''; Write-Host "JARVIS setup stopped: $m" -ForegroundColor Red; exit 1 }
function WslPath($p) {
  $full = (Resolve-Path $p).Path
  return '/mnt/' + $full.Substring(0, 1).ToLower() + ($full.Substring(2) -replace '\\', '/')
}
function Wsl { & wsl.exe @args; if ($LASTEXITCODE -ne 0) { Die "wsl $($args -join ' ') failed ($LASTEXITCODE)" } }

if ([Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY', 'User') -or [Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY', 'Machine') -or $env:ANTHROPIC_API_KEY) {
  Die 'ANTHROPIC_API_KEY is set in Windows. Remove it first (Settings > System > About > Advanced system settings > Environment Variables): Claude Code would bill the API instead of your plan.'
}
New-Item -ItemType Directory -Force -Path $Root | Out-Null

Say "1/$Steps WSL (Windows' built-in Linux)"
& wsl.exe --status *> $null
$wslOk = ($LASTEXITCODE -eq 0) -or ($WslVersion -eq 1)   # WSL 1 needs no kernel (CI runners)
if (-not $wslOk) {
  if ($NonInteractive) { Die 'WSL is not installed' }
  Note 'WSL is not turned on yet. Windows will ask for permission to install it (free, from Microsoft).'
  Note 'When it finishes, restart your PC, then open "Set up JARVIS" again.'
  Read-Host '  Press Enter to install WSL' | Out-Null
  Start-Process wsl.exe -ArgumentList '--install', '--no-distribution' -Verb RunAs -Wait
  Write-Host ''
  Write-Host 'Restart your PC now, then open "Set up JARVIS" again to finish.' -ForegroundColor Yellow
  exit 2
}
Note 'WSL is on.'

Say "2/$Steps Copying the installer"
$Setup = Join-Path $Root 'setup'
$Bin = Join-Path $Root 'bin'
if (Test-Path $Setup) { Remove-Item -Recurse -Force $Setup }
Copy-Item -Recurse -Force $Payload $Setup
New-Item -ItemType Directory -Force -Path $Bin | Out-Null
Copy-Item -Force (Join-Path $Setup 'windows\jarvis-task.ps1'), (Join-Path $Setup 'windows\open-jarvis.ps1'), (Join-Path $Setup 'windows\uninstall-windows.ps1'), (Join-Path $Setup 'windows\JARVIS.ico') $Bin
Get-ChildItem -Recurse $Setup, $Bin | Unblock-File
$SetupWsl = WslPath $Setup

Say "3/$Steps JARVIS's own Ubuntu"
$have = (& wsl.exe -l -q) -replace "`0", '' | ForEach-Object { $_.Trim() } | Where-Object { $_ -eq $Distro }
if (-not $have) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
  $base = 'https://cloud-images.ubuntu.com/wsl/releases/24.04/current'
  $file = "ubuntu-noble-wsl-$arch-wsl.rootfs.tar.gz"
  $tar = Join-Path $Root $file
  Note "Downloading Ubuntu 24.04 (about 350 MB, free from Canonical)..."
  Invoke-WebRequest -UseBasicParsing "$base/$file" -OutFile $tar
  # Saved to a file: the server sends no content type, so .Content would be bytes in PowerShell 5.1.
  $sumsFile = Join-Path $Root 'SHA256SUMS'
  Invoke-WebRequest -UseBasicParsing "$base/SHA256SUMS" -OutFile $sumsFile
  $want = (Get-Content $sumsFile | Where-Object { $_ -match ('[ *]' + [regex]::Escape($file) + '\s*$') } | Select-Object -First 1) -replace '\s.*$', ''
  Remove-Item $sumsFile
  $got = (Get-FileHash -Algorithm SHA256 $tar).Hash.ToLower()
  if (-not $want -or $got -ne $want.ToLower()) { Remove-Item $tar; Die 'the Ubuntu download failed its checksum' }
  Wsl --import $Distro (Join-Path $Root 'distro') $tar --version $WslVersion
  Remove-Item $tar
  Note "Created the JARVIS Ubuntu (WSL $WslVersion)."
} else {
  Note 'The JARVIS Ubuntu is already there.'
}
Wsl -d $Distro -u root -- bash "$SetupWsl/windows/setup-root.sh"
& wsl.exe --terminate $Distro | Out-Null

Say "4/$Steps Tailscale (optional, for your phone)"
$Ts = @("$env:ProgramFiles\Tailscale\tailscale.exe", "${env:ProgramFiles(x86)}\Tailscale\tailscale.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$PublicUrl = $env:JARVIS_PUBLIC_URL
$TsName = ''
if (-not $PublicUrl -and $Ts) {
  try { $TsName = ((& $Ts status --json | Out-String | ConvertFrom-Json).Self.DNSName).TrimEnd('.') } catch { $TsName = '' }
  if ($TsName) { $PublicUrl = "https://$TsName" }
}
if ($TsName) { Note "Tailscale found: $PublicUrl" } else { Note 'No Tailscale. JARVIS will be at http://localhost:8080 on this PC.' }

Say "5/$Steps Setting up JARVIS inside Ubuntu (it asks a few questions)"
$env:JARVIS_SRC = $SetupWsl
if ($PublicUrl) { $env:JARVIS_PUBLIC_URL = $PublicUrl }
$pass = @('JARVIS_SRC', 'JARVIS_PUBLIC_URL', 'JARVIS_NONINTERACTIVE', 'JARVIS_PASSPHRASE', 'GITHUB_TOKEN', 'JARVIS_PLAN', 'AUTO_CONFIRM_DEV_CHANNEL', 'USER_NAME', 'NTFY_URL') |
  Where-Object { Test-Path "env:$_" }
if ($NonInteractive) { $env:JARVIS_NONINTERACTIVE = '1'; $pass += 'JARVIS_NONINTERACTIVE' }
$env:WSLENV = (($pass | Select-Object -Unique) -join ':')
& wsl.exe -d $Distro -u jarvis --cd '~' -- bash "$SetupWsl/windows/install-wsl.sh"
$code = $LASTEXITCODE
$env:WSLENV = ''
if ($code -ne 0) { Die 'the Ubuntu part of the setup did not finish (see above)' }

Say "6/$Steps Background task (starts JARVIS when you log in, keeps the PC awake)"
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Bin\jarvis-task.ps1`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'JARVIS' -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Runs JARVIS in its WSL Ubuntu and keeps this PC awake while it runs.' -Force | Out-Null
Stop-ScheduledTask -TaskName 'JARVIS' -ErrorAction SilentlyContinue
& wsl.exe -d $Distro -u jarvis -- bash -c 'pkill -f "server/dist/index.js" 2>/dev/null; pkill -f run-server.sh 2>/dev/null; true' | Out-Null
Start-ScheduledTask -TaskName 'JARVIS'
$ok = $false
for ($i = 0; $i -lt 90; $i++) {
  try { $h = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/healthz"; if ($h.StatusCode -eq 200) { $ok = $true; break } } catch { }
  Start-Sleep -Milliseconds 700
}
if (-not $ok) {
  & wsl.exe -d $Distro -u jarvis -- bash -c 'tail -20 ~/.jarvis/logs/server.log'
  Die 'JARVIS did not start (log above).'
}
Note "JARVIS is running: $($h.Content)"
if ($Ts -and $TsName) {
  & $Ts serve --bg $Port *> $null
  if ($LASTEXITCODE -eq 0) { Note "Tailscale is serving JARVIS at $PublicUrl" } else { Note "Could not turn on tailscale serve. Run: tailscale serve --bg $Port" }
}

Say "7/$Steps Shortcuts"
$shell = New-Object -ComObject WScript.Shell
$targets = @((Join-Path ([Environment]::GetFolderPath('Programs')) 'JARVIS.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'JARVIS.lnk'))
foreach ($t in $targets) {
  $s = $shell.CreateShortcut($t)
  $s.TargetPath = $ps
  $s.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Bin\open-jarvis.ps1`""
  $s.IconLocation = "$Bin\JARVIS.ico"
  $s.Description = 'Open JARVIS'
  $s.WindowStyle = 7
  $s.Save()
}
Note 'Added JARVIS to the Start menu and the desktop.'

Say "8/$Steps Done"
$url = if ($PublicUrl) { $PublicUrl } else { "http://localhost:$Port" }
Copy-Item -Force (Join-Path $Setup 'VERSION') (Join-Path $Root 'installed-version') -ErrorAction SilentlyContinue
Note "JARVIS is on at $url"
Note 'It only works while this PC is on and you are logged in. It stops the PC from going to sleep on its own,'
Note 'but if you shut down, restart or sign out, it is off until you log in again (then it starts by itself).'
if (-not $TsName) { Note 'To use JARVIS from your phone, install Tailscale on this PC and your phone, then run setup again.' }
if (-not $NoOpen) { Start-Process $url }
