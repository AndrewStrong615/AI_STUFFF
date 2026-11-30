@echo off
rem Double-click to set up JARVIS on this PC (or to update it).
title JARVIS setup
echo Setting up JARVIS on this PC. This takes about 10 minutes the first time.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0payload\windows\install-windows.ps1"
echo.
if errorlevel 1 (echo Setup did not finish. Fix what it says above, then run Set up JARVIS again.) else (echo All set. Next time, open JARVIS from the Start menu or the desktop.)
pause
