@echo off
setlocal
cd /d "%~dp0"

py -m PyInstaller --version >nul 2>nul
if errorlevel 1 (
  echo [ERROR] PyInstaller not found. Install with: py -m pip install pyinstaller pystray pillow
  exit /b 1
)

py -c "import pystray, PIL" >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Required packages missing. Install with: py -m pip install pyinstaller pystray pillow
  exit /b 1
)

set "DIST_ROOT=dist\IIS_Log_Master_Explorer"
set "CORE_DIR=IIS-Log-Explorer"

if exist "%DIST_ROOT%" rmdir /s /q "%DIST_ROOT%"
for %%T in (log_manager update_log_json iis_log_to_json scan_site_files) do (
  if exist "dist\%%T" rmdir /s /q "dist\%%T"
  if exist "build\%%T" rmdir /s /q "build\%%T"
)

if exist "icon.ico" (
  py -m PyInstaller --noconfirm --clean --onedir --windowed --icon icon.ico --hidden-import "pystray._win32" --hidden-import "PIL._tkinter_finder" --name "log_manager" log_manager.py
) else (
  py -m PyInstaller --noconfirm --clean --onedir --windowed --hidden-import "pystray._win32" --hidden-import "PIL._tkinter_finder" --name "log_manager" log_manager.py
)
if errorlevel 1 exit /b 1

py -m PyInstaller --noconfirm --clean --onedir --console --name "update_log_json" "%CORE_DIR%\update_log_json.py"
if errorlevel 1 exit /b 1

py -m PyInstaller --noconfirm --clean --onedir --console --name "iis_log_to_json" "%CORE_DIR%\iis_log_to_json.py"
if errorlevel 1 exit /b 1

py -m PyInstaller --noconfirm --clean --onedir --console --name "scan_site_files" "%CORE_DIR%\scan_site_files.py"
if errorlevel 1 exit /b 1

mkdir "%DIST_ROOT%" 2>nul
xcopy /E /I /Y "dist\log_manager\*" "%DIST_ROOT%\" >nul

if exist "icon.ico" (
  copy /Y "icon.ico" "%DIST_ROOT%\icon.ico" >nul
) else (
  echo [WARN] icon.ico not found.
)

if exist "BASE_HTML" (
  xcopy /E /I /Y "BASE_HTML" "%DIST_ROOT%\BASE_HTML\" >nul
) else (
  echo [WARN] BASE_HTML folder not found.
)

mkdir "%DIST_ROOT%\IIS-Log-Explorer" 2>nul
if exist "%CORE_DIR%\filter_rules.csv" copy /Y "%CORE_DIR%\filter_rules.csv" "%DIST_ROOT%\IIS-Log-Explorer\" >nul
if exist "%CORE_DIR%\run_log_json.bat" copy /Y "%CORE_DIR%\run_log_json.bat" "%DIST_ROOT%\IIS-Log-Explorer\" >nul

for %%T in (update_log_json iis_log_to_json scan_site_files) do (
  mkdir "%DIST_ROOT%\IIS-Log-Explorer\%%T" 2>nul
  xcopy /E /I /Y "dist\%%T\*" "%DIST_ROOT%\IIS-Log-Explorer\%%T\" >nul
)

for %%T in (log_manager update_log_json iis_log_to_json scan_site_files) do (
  if exist "dist\%%T" rmdir /s /q "dist\%%T"
)

echo [OK] Build complete: %DIST_ROOT%
endlocal