# The "JARVIS" scheduled task runs this at logon, hidden. It keeps Windows from going to sleep on its own
# (the screen can still turn off) and runs JARVIS in its WSL Ubuntu. If this ever exits, the task restarts it.
$ErrorActionPreference = 'Continue'
Add-Type -Namespace JarvisWin -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED: lasts until this process ends.
[JarvisWin.Power]::SetThreadExecutionState([uint32]'0x80000001') | Out-Null
$env:WSL_UTF8 = '1'
& wsl.exe -d JARVIS -u jarvis --cd '~' -- bash -lc 'exec bash "$HOME/.jarvis/app/windows/run-server.sh"'
exit 1
