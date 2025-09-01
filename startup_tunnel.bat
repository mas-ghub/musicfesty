@echo off
setlocal

:: Define path to loclx.exe
set "LOCLX_PATH=%~dp0localxpose\loclx.exe"

:: Validate loclx.exe exists
if not exist "%LOCLX_PATH%" (
    echo ERROR: loclx.exe not found in expected path.
    pause
    exit /b
)

:: Start local Python server
start "" python logger_server.py
echo Local server started on port 8000...

:: Wait briefly
timeout /t 2 >nul

:: Launch LocalXpose tunnel
echo Launching LocalXpose tunnel...
start "" "%LOCLX_PATH%" tunnel http --to localhost:8000

:: Wait for tunnel to initialize
timeout /t 3 >nul

:: Extract and display public URL
for /f "tokens=* usebackq" %%i in (`"%LOCLX_PATH%" status --json`) do (
    echo Tunnel URL: %%i | findstr /i "loclx.io"
)

pause
