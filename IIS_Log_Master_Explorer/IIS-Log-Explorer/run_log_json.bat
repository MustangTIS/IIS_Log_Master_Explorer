@echo off
setlocal

cd /d "%~dp0"
if errorlevel 1 (
  echo [ERROR] Failed to change directory: %~dp0
  pause
  exit /b 1
)

set "HELPER_SCRIPT=update_log_json.py"
set "PY_SCRIPT=iis_log_to_json.py"
set "SCAN_SCRIPT=scan_site_files.py"
set "RULES_CSV=filter_rules.csv"
set "LOG_DIR=C:\inetpub\logs\LogFiles\W3SVC1"
set "SITE_ROOT=C:\inetpub\wwwroot"
set "OUT_DIR=D:\D:\Share\HPデータ\本家のみデータ\Log_Master_Explorer\jso"
set "SITE_FILES_OUT=%OUT_DIR%\site_files.json"
set "STATE_FILE=%CD%\log_state.json"

:: 1 = サイズ・最終更新日時を比較して変更分のみ変換 / 0 = 全件再変換
set "INCREMENTAL_MODE=1"

for %%M in ("%HELPER_SCRIPT%" "%PY_SCRIPT%" "%RULES_CSV%") do (
  if not exist "%%~fM" (
    echo [ERROR] Required file not found: %%~fM
    pause
    exit /b 1
  )
)

if not exist "%LOG_DIR%" (
  echo [ERROR] Log dir not found: %LOG_DIR%
  pause
  exit /b 1
)

:: 1. 先にサイト実在ファイル一覧を更新（ログ変換より前）
if exist "%~dp0%SCAN_SCRIPT%" (
  python "%~dp0%SCAN_SCRIPT%" --root "%SITE_ROOT%" --out "%SITE_FILES_OUT%"
  if errorlevel 1 (
    echo [WARN] Failed to update site_files.json.
  )
) else (
  echo [WARN] Scan script not found: %~dp0%SCAN_SCRIPT%
)

:: 2. 最新の site_files.json を参照しつつログをJSON化
python "%HELPER_SCRIPT%" ^
  --py-script "%PY_SCRIPT%" ^
  --rules-csv "%RULES_CSV%" ^
  --site-files "%SITE_FILES_OUT%" ^
  --log-dir "%LOG_DIR%" ^
  --out-dir "%OUT_DIR%" ^
  --state-file "%STATE_FILE%" ^
  --incremental "%INCREMENTAL_MODE%"

if errorlevel 1 (
  echo [ERROR] Log conversion failed.
  pause
  exit /b 1
)

echo Done. Output dir: %OUT_DIR%
:: 定期実行（タスク スケジューラ等）では下の pause をコメントアウトまたは削除してください
endlocal