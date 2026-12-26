param([switch] $Stop, [string] $Worker, [string] $WorkerWorkspace)
$ErrorActionPreference = "Stop"

if ($Worker) {
  Set-Location -LiteralPath $WorkerWorkspace
  & pnpm dev
  exit $LASTEXITCODE
}

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$workspace = if ($env:COZE_WORKSPACE_PATH) { (Resolve-Path -LiteralPath $env:COZE_WORKSPACE_PATH).Path } else { $projectRoot }
$port = if ($env:DEPLOY_RUN_PORT) { [int] $env:DEPLOY_RUN_PORT } elseif ($env:PORT) { [int] $env:PORT } else { 5000 }
$serverPort = if ($env:SERVER_PORT) { [int] $env:SERVER_PORT } else { 3000 }
$logDirectory = if ($env:COZE_LOG_DIR) { $env:COZE_LOG_DIR } else { Join-Path $workspace "logs" }
$logFile = Join-Path $logDirectory "dev.log"
$ownerFile = Join-Path $logDirectory "dev-owner.json"
New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null

function Worker-Arguments([string] $token) {
  "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Worker $token -WorkerWorkspace `"$workspace`""
}

function Find-OwnedProcess {
  if (!(Test-Path -LiteralPath $ownerFile)) { return }
  $record = Get-Content -LiteralPath $ownerFile -Raw | ConvertFrom-Json
  if ($record.workspace -ne $workspace -or $record.token -notmatch '^[a-f0-9]{32}$' -or $record.processId -notmatch '^[1-9][0-9]*$') { return }
  $process = Get-Process -Id $record.processId -ErrorAction SilentlyContinue
  if (!$process -or $process.StartTime.ToUniversalTime().Ticks.ToString() -ne $record.started) { return }
  $command = Get-CimInstance Win32_Process -Filter "ProcessId = $($process.Id)"
  if ($command.CommandLine -and $command.CommandLine.TrimEnd().EndsWith((Worker-Arguments $record.token), [StringComparison]::Ordinal)) {
    return $process
  }
}

# Serialize start/stop for this log directory. A stale PID alone is never used.
try {
  $lock = [IO.File]::Open((Join-Path $logDirectory "dev-control.lock"), 'OpenOrCreate', 'ReadWrite', 'None')
} catch {
  throw "Cannot lock the preview controls in $logDirectory. Check for another start or stop in progress."
}

try {
  $owned = Find-OwnedProcess
  if ($Stop) {
    if (!$owned -or $owned.HasExited) {
      throw "No verified preview process for this workspace. No process was stopped."
    }
    & taskkill.exe /PID $owned.Id /T /F
    if ($LASTEXITCODE -ne 0) { throw "Could not stop the verified preview process." }
    Remove-Item -LiteralPath $ownerFile
    return
  }

  if ($owned -and !$owned.HasExited) {
    throw "This workspace preview is already running. Use this script with -Stop before restarting."
  }
  if ($port -eq $serverPort -or $port -lt 1 -or $port -gt 65535 -or $serverPort -lt 1 -or $serverPort -gt 65535) {
    throw "Choose two different valid ports using DEPLOY_RUN_PORT and SERVER_PORT."
  }
  $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
  $occupied = $listeners | Where-Object { $_.Port -eq $port -or $_.Port -eq $serverPort } | Select-Object -ExpandProperty Port -Unique
  if ($occupied) {
    throw "Port already in use: $($occupied -join ', '). Choose free ports using DEPLOY_RUN_PORT and SERVER_PORT."
  }

  $env:COZE_WORKSPACE_PATH = $workspace
  $env:PORT = "$port"
  $env:SERVER_PORT = "$serverPort"
  if ($env:COZE_PROJECT_DOMAIN_DEFAULT) { $env:PROJECT_DOMAIN = $env:COZE_PROJECT_DOMAIN_DEFAULT }

  $token = [Guid]::NewGuid().ToString("N")
  $process = Start-Process -FilePath "powershell.exe" -ArgumentList (Worker-Arguments $token) -WorkingDirectory $workspace -RedirectStandardOutput $logFile -RedirectStandardError "$logFile.error" -WindowStyle Hidden -PassThru
  @{
    workspace = $workspace
    processId = $process.Id
    token = $token
    started = $process.StartTime.ToUniversalTime().Ticks.ToString()
  } | ConvertTo-Json -Compress | Set-Content -LiteralPath $ownerFile
  $process.Id | Set-Content -LiteralPath (Join-Path $logDirectory "dev.pid")

  Start-Sleep -Seconds 1
  if ($process.HasExited) {
    Get-Content -LiteralPath "$logFile.error" -Tail 20
    throw "Preview exited with code $($process.ExitCode)."
  }

  Write-Host "Taro H5 and NestJS services starting. PID: $($process.Id)"
  Write-Host "Web port: $port; server port: $serverPort"
  Write-Host "Log file: $logFile"
} finally {
  $lock.Dispose()
}
