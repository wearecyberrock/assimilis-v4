@echo off
rem Assimilis V4 launcher (Windows): start.bat [--mcp] [--cli ...] [--sync-only] [--voice]
rem Delegates to start.ps1 so there is one code path.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
