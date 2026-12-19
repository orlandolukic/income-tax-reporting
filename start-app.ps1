# Starts the backend (port 8000) and the frontend (port 5173) dev servers in hidden windows.
# Used by the shortcut in the Windows Startup folder (runs at logon); can also be run by hand.
# A server whose port is already in use (e.g. started from VS Code) is skipped.
# Output: logs/autostart-backend.log, logs/autostart-frontend.log (the backend also writes backend/logs/app.log).

$root = $PSScriptRoot
$logs = Join-Path $root "logs"
New-Item -ItemType Directory -Force $logs | Out-Null
$launcherLog = Join-Path $logs "autostart.log"

function Write-LauncherLog([string]$level, [string]$message) {
    "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $level $message" | Add-Content -Encoding utf8 $launcherLog
}

function Test-PortInUse([int]$port) {
    $null -ne (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

# At boot PostgreSQL may still be starting: wait for its service (up to 2 minutes).
$pg = Get-Service -Name "postgresql*" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($null -ne $pg) {
    try {
        $pg.WaitForStatus("Running", [TimeSpan]::FromMinutes(2))
        Write-LauncherLog "INFO" "PostgreSQL service $($pg.Name) is running"
    } catch {
        Write-LauncherLog "WARNING" "PostgreSQL service $($pg.Name) is not running yet; starting anyway"
    }
} else {
    Write-LauncherLog "WARNING" "No PostgreSQL service found"
}

if (Test-PortInUse 8000) {
    Write-LauncherLog "INFO" "Port 8000 in use; backend not started"
} else {
    # A backend whose startup failed leaves uvicorn's reloader running without a port (and holding
    # the log file): stop this project's leftover backend processes before starting a new one.
    $venv = [regex]::Escape((Join-Path $root "backend\.venv"))
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
        Where-Object { $_.CommandLine -match "uvicorn" -and $_.CommandLine -match $venv } |
        ForEach-Object {
            Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
            Write-LauncherLog "WARNING" "Stopped leftover backend process $($_.ProcessId)"
        }

    $python = Join-Path $root "backend\.venv\Scripts\python.exe"
    Start-Process -FilePath "cmd.exe" -WorkingDirectory (Join-Path $root "backend") -WindowStyle Hidden `
        -ArgumentList "/c", "`"`"$python`" -m uvicorn app.main:app --reload --port 8000 > `"$logs\autostart-backend.log`" 2>&1`""
    Write-LauncherLog "INFO" "Backend started"
}

if (Test-PortInUse 5173) {
    Write-LauncherLog "INFO" "Port 5173 in use; frontend not started"
} else {
    Start-Process -FilePath "cmd.exe" -WorkingDirectory (Join-Path $root "frontend") -WindowStyle Hidden `
        -ArgumentList "/c", "npm run dev > `"$logs\autostart-frontend.log`" 2>&1"
    Write-LauncherLog "INFO" "Frontend started"
}
