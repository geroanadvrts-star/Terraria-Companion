@echo off
setlocal
cd /d "%~dp0"

if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" "app.py"
    exit /b 0
)

set "PY_CMD="
py -3 --version >nul 2>&1 && set "PY_CMD=py -3"
if not defined PY_CMD (
    python --version >nul 2>&1 && set "PY_CMD=python"
)

if not defined PY_CMD (
    echo [Terraria Companion] Python 3 not found.
    echo Install Python 3 from https://www.python.org/downloads/ (check Add to PATH)
    echo OR use TerrariaCompanion.exe which does not require Python.
    pause
    exit /b 1
)

echo [Terraria Companion] Setting up environment (first run only)...
%PY_CMD% -m venv .venv
if errorlevel 1 (
    echo Failed to create virtual environment.
    pause
    exit /b 1
)
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
    echo Failed to install dependencies.
    pause
    exit /b 1
)

start "" ".venv\Scripts\pythonw.exe" "app.py"
