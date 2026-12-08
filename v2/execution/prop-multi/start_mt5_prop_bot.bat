@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv ".venv" || exit /b 1
)
if not exist ".venv\prop-dependencies.ok" (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || exit /b 1
  type nul > ".venv\prop-dependencies.ok"
)
".venv\Scripts\python.exe" "mt5_bridge_runner.py" %*
exit /b %errorlevel%
