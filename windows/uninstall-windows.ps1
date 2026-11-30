# Removes JARVIS from this PC: the background task, the shortcuts and JARVIS's own WSL Ubuntu.
# That Ubuntu holds your JARVIS project clones (~/JARVIS/projects); anything not pushed to GitHub is lost.
param([switch]$Yes)
$ErrorActionPreference = 'SilentlyContinue'
if (-not $Yes) {
  $a = Read-Host 'Remove JARVIS and its Ubuntu, including unpushed work in its projects? Type yes to continue'
  if ($a -ne 'yes') { Write-Host 'Nothing removed.'; exit 0 }
}
Stop-ScheduledTask -TaskName 'JARVIS'
Unregister-ScheduledTask -TaskName 'JARVIS' -Confirm:$false
& wsl.exe --terminate JARVIS | Out-Null
& wsl.exe --unregister JARVIS | Out-Null
Remove-Item -Force (Join-Path ([Environment]::GetFolderPath('Programs')) 'JARVIS.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'JARVIS.lnk')
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA 'JARVIS')
Write-Host 'JARVIS is removed.'
