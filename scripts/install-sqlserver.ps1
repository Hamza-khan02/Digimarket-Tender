#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Installs SQL Server 2025 Express configured the way PRISM expects. Run once, as administrator.

.DESCRIPTION
  1. Downloads Microsoft's installer (SQL2025-SSEI-Expr.exe) and checks its SHA-256 and its
     Microsoft Authenticode signature.
  2. Downloads the offline "Core" media and extracts it.
  3. Installs the database engine as instance SQLEXPRESS with:
       * mixed-mode authentication (the Node mssql driver signs in with SQL logins)
       * you, the current Windows user, as sysadmin (SSMS works with Windows authentication)
       * a random 'sa' password, saved to C:\PrismData\secrets\sqlserver-sa.txt (only you can read it)
  4. Enables TCP/IP on static port 1433 and restarts the service.

  Afterwards, in a normal (non-admin) terminal in the prism folder:  npm run db:setup

  Re-running is safe: an existing SQLEXPRESS instance is not reinstalled; only its TCP
  settings are checked.

.EXAMPLE
  # Start PowerShell with "Run as administrator", then:
  cd "C:\Users\<you>\OneDrive\Desktop\project 1\prism"
  powershell -ExecutionPolicy Bypass -File scripts\install-sqlserver.ps1
#>
[CmdletBinding()]
param(
  [string]$StorageDir = 'C:\PrismData',
  [string]$WorkDir = (Join-Path $env:TEMP 'prism-sqlserver-setup')
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is far faster without the progress bar

# Official download, as published in the winget manifest Microsoft.SQLServer.2025.Express 17.0.1000.7
$InstallerUrl = 'https://download.microsoft.com/download/7ab8f535-7eb8-4b16-82eb-eca0fa2d38f3/SQL2025-SSEI-Expr.exe'
$InstallerSha256 = '1C677A33B318481C3217128835F8405CF0026621DCD04B13EB6CB0982E823F27'
$Instance = 'SQLEXPRESS'
$ServiceName = "MSSQL`$$Instance"
$Port = 1433

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }

function New-StrongPassword {
  $bytes = New-Object byte[] 18
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  # 24 random characters without command-line-sensitive symbols, plus all four character classes
  ([Convert]::ToBase64String($bytes) -replace '[+/=]', 'x') + '-Aa1'
}

function Wait-ForPort([int]$Number, [int]$Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $client = New-Object Net.Sockets.TcpClient
    try { $client.Connect('127.0.0.1', $Number); return $true } catch { Start-Sleep -Seconds 2 } finally { $client.Dispose() }
  }
  return $false
}

$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name

# ---- 1-3. install (skipped when the instance already exists) --------------------------------
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
  Write-Step "SQL Server ($Instance) is already installed - skipping the installation"
} else {
  $listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($listener) {
    $owner = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    throw "Port $Port is already used by '$owner' (PID $($listener.OwningProcess)). Stop it first, or install SQL Server manually on another port and set DB_PORT in apps/api/.env."
  }

  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  $ssei = Join-Path $WorkDir 'SQL2025-SSEI-Expr.exe'

  Write-Step 'Downloading the SQL Server 2025 Express installer from Microsoft'
  Invoke-WebRequest -Uri $InstallerUrl -OutFile $ssei -UseBasicParsing
  $hash = (Get-FileHash -Path $ssei -Algorithm SHA256).Hash
  if ($hash -ne $InstallerSha256) { throw "Installer checksum mismatch ($hash). Delete '$WorkDir' and try again." }
  $signature = Get-AuthenticodeSignature -FilePath $ssei
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw "The installer does not carry a valid Microsoft signature ($($signature.Status))."
  }

  Write-Step 'Downloading the offline installation media (about 300 MB)'
  $media = Join-Path $WorkDir 'media'
  $process = Start-Process -FilePath $ssei -ArgumentList '/ACTION=Download', "/MEDIAPATH=`"$media`"", '/MEDIATYPE=Core', '/QUIET' -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Media download failed (exit code $($process.ExitCode))." }
  $package = Get-ChildItem -Path $media -Filter 'SQLEXPR*.exe' -Recurse | Select-Object -First 1
  if (-not $package) { throw "No SQLEXPR*.exe was downloaded to '$media'." }

  Write-Step 'Extracting the media'
  $extracted = Join-Path $WorkDir 'extracted'
  $process = Start-Process -FilePath $package.FullName -ArgumentList '/Q', "/X:`"$extracted`"" -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Extraction failed (exit code $($process.ExitCode))." }

  Write-Step 'Installing the database engine - this takes 5 to 10 minutes'
  $saPassword = New-StrongPassword
  $arguments = @(
    '/Q', '/ACTION=Install', '/IACCEPTSQLSERVERLICENSETERMS',
    '/FEATURES=SQLEngine', "/INSTANCENAME=$Instance",
    '/SECURITYMODE=SQL', "/SAPWD=`"$saPassword`"", "/SQLSYSADMINACCOUNTS=`"$me`"",
    '/TCPENABLED=1', '/NPENABLED=0', '/SQLSVCSTARTUPTYPE=Automatic', '/UPDATEENABLED=False'
  )
  $process = Start-Process -FilePath (Join-Path $extracted 'setup.exe') -ArgumentList $arguments -Wait -PassThru
  if ($process.ExitCode -notin 0, 3010) {
    throw "SQL Server setup failed (exit code $($process.ExitCode)). Details: 'C:\Program Files\Microsoft SQL Server\170\Setup Bootstrap\Log\Summary.txt'."
  }

  $secrets = Join-Path $StorageDir 'secrets'
  New-Item -ItemType Directory -Force -Path $secrets | Out-Null
  $saFile = Join-Path $secrets 'sqlserver-sa.txt'
  Set-Content -Path $saFile -Value $saPassword -Encoding ascii -NoNewline
  & icacls.exe $saFile /inheritance:r /grant:r "${me}:(R,W)" '*S-1-5-32-544:(F)' | Out-Null   # you + Administrators only
  Write-Host "    'sa' password saved to $saFile"
  if ($process.ExitCode -eq 3010) { Write-Warning 'Setup asks for a restart of Windows; SQL Server usually works before that.' }
}

# ---- 4. TCP/IP on a static port --------------------------------------------------------------
Write-Step "Enabling TCP/IP on port $Port"
$instanceId = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL').$Instance
if (-not $instanceId) { throw "Instance '$Instance' is not registered - the installation did not complete." }
$tcp = "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\$instanceId\MSSQLServer\SuperSocketNetLib\Tcp"
Set-ItemProperty -Path $tcp -Name Enabled -Value 1
Set-ItemProperty -Path "$tcp\IPAll" -Name TcpDynamicPorts -Value ''
Set-ItemProperty -Path "$tcp\IPAll" -Name TcpPort -Value "$Port"
Restart-Service -Name $ServiceName -Force

if (-not (Wait-ForPort -Number $Port -Seconds 90)) {
  throw "SQL Server did not start listening on port $Port. Check the 'SQL Server ($Instance)' service in services.msc."
}

Write-Host "`nSQL Server 2025 Express is running on localhost:$Port." -ForegroundColor Green
Write-Host 'Next, in a normal terminal in the prism folder:  npm run db:setup' -ForegroundColor Green
