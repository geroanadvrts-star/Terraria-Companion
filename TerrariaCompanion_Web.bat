@echo off
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" "app.py" --web
) else (
    python "app.py" --web
)
pause
