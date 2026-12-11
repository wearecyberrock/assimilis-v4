@echo off
rem Assimilis V4 launcher (Windows). Delegates to start.ps1 so there is one code path.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
