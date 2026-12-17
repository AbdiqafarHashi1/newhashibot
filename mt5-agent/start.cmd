@echo off
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1"
if errorlevel 1 (
  echo The agent stopped. Read the message above and check the account status in HashiBot.
  pause
  exit /b 1
)
