<#
.SYNOPSIS
    LeadFlow CRM - Safe MongoDB Atlas Connectivity Diagnostic Script
.DESCRIPTION
    Tests DNS resolution, TCP port 27017 connectivity, and TLS handshake to
    MongoDB Atlas replica set shard nodes without logging or exposing credentials.
#>

[CmdletBinding()]
param()

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "   LeadFlow CRM -- MongoDB Atlas Network Diagnostics     " -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Inspect Environment without exposing passwords
$serverEnvFile = Join-Path $PSScriptRoot ".env"
$rootEnvFile = Join-Path $PSScriptRoot "..\.env"

$mongoLine = ""
$loadedEnvPath = ""

if (Test-Path $serverEnvFile) {
    $line = Get-Content $serverEnvFile | Where-Object { $_ -match "^MONGODB_URI=" } | Select-Object -First 1
    if ($line) {
        $mongoLine = $line
        $loadedEnvPath = $serverEnvFile
    }
}

if (-not $mongoLine -and (Test-Path $rootEnvFile)) {
    $line = Get-Content $rootEnvFile | Where-Object { $_ -match "^MONGODB_URI=" } | Select-Object -First 1
    if ($line) {
        $mongoLine = $line
        $loadedEnvPath = $rootEnvFile
    }
}

if (-not $mongoLine) {
    Write-Host "[FAIL] MONGODB_URI is not set in server/.env or root .env" -ForegroundColor Red
    exit 1
}

Write-Host "[OK] Detected environment source: $loadedEnvPath" -ForegroundColor Green

$rawUri = $mongoLine.Substring(12).Trim().Trim('"').Trim("'")
$safeUri = $rawUri -replace '(?<=://)[^:]+:[^@]+@', '***:***@'
Write-Host "[OK] Target Connection String: $safeUri" -ForegroundColor Green

# Extract host cluster
$hostCluster = ""
if ($rawUri -match '@([^/?]+)') {
    $hostCluster = $Matches[1]
} elseif ($rawUri -match '://([^/?]+)') {
    $hostCluster = $Matches[1]
}

if (-not $hostCluster) {
    Write-Host "[FAIL] Could not extract hostname from connection string." -ForegroundColor Red
    exit 1
}

# 2. Test DNS Resolution
Write-Host ""
Write-Host "--- 1. Testing DNS SRV Resolution for Atlas Cluster ---" -ForegroundColor Yellow
Write-Host "Querying: _mongodb._tcp.$hostCluster"

$shardHosts = @()
try {
    $srvRecords = Resolve-DnsName -Name "_mongodb._tcp.$hostCluster" -Type SRV -ErrorAction Stop
    foreach ($rec in $srvRecords) {
        $shardHosts += $rec.NameTarget
        Write-Host "  -> Shard Node: $($rec.NameTarget):$($rec.Port)" -ForegroundColor Gray
    }
    Write-Host "[OK] DNS SRV records resolved successfully ($($shardHosts.Count) shard nodes found)" -ForegroundColor Green
} catch {
    Write-Host "[FAIL] DNS SRV lookup failed for _mongodb._tcp.$hostCluster" -ForegroundColor Red
    Write-Host "       Error: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "       Possible cause: Local DNS server blocks SRV records." -ForegroundColor Yellow
    Write-Host "       Fix: Change Windows DNS to Google (8.8.8.8) or Cloudflare (1.1.1.1)." -ForegroundColor Yellow
}

if ($shardHosts.Count -eq 0) {
    $shardHosts = @($hostCluster)
}

# 3. Test TCP Port 27017 Connectivity
Write-Host ""
Write-Host "--- 2. Testing TCP Port 27017 Connectivity ---" -ForegroundColor Yellow
$allTcpPassed = $true

foreach ($node in $shardHosts) {
    Write-Host "Testing TCP connection to $node:27017... " -NoNewline
    try {
        $tcpClient = New-Object System.Net.Sockets.TcpClient
        $connectTask = $tcpClient.ConnectAsync($node, 27017)
        if ($connectTask.Wait(4000)) {
            Write-Host "[CONNECTED]" -ForegroundColor Green
            $tcpClient.Close()
        } else {
            Write-Host "[TIMED OUT (4s)]" -ForegroundColor Red
            $allTcpPassed = $false
            $tcpClient.Close()
        }
    } catch {
        Write-Host "[FAILED: $($_.Exception.Message)]" -ForegroundColor Red
        $allTcpPassed = $false
    }
}

if (-not $allTcpPassed) {
    Write-Host ""
    Write-Host "[DIAGNOSIS]: Port 27017 is blocked or timed out!" -ForegroundColor Red
    Write-Host "1. MongoDB Atlas IP Access List: Your current external IP might not be in Atlas Network Access." -ForegroundColor Yellow
    Write-Host "   -> Log into cloud.mongodb.com -> Network Access -> Add Current IP Address." -ForegroundColor Yellow
    Write-Host "2. Firewall / Antivirus: Windows Defender, VPN, or network blocking outbound port 27017." -ForegroundColor Yellow
} else {
    Write-Host "[OK] All shard nodes accept TCP connections on port 27017." -ForegroundColor Green
}

# 4. Test TLS Handshake
Write-Host ""
Write-Host "--- 3. Testing TLS / SSL Handshake ---" -ForegroundColor Yellow
$tlsPassed = $true
$testHost = $shardHosts[0]

try {
    $tcp = New-Object System.Net.Sockets.TcpClient($testHost, 27017)
    $ssl = New-Object System.Net.Security.SslStream($tcp.GetStream(), $false)
    $ssl.AuthenticateAsClient($testHost)
    Write-Host "[OK] TLS Handshake succeeded with $testHost" -ForegroundColor Green
    Write-Host "     Cipher: $($ssl.CipherAlgorithm), Protocol: $($ssl.SslProtocol)" -ForegroundColor Gray
    $ssl.Close()
    $tcp.Close()
} catch {
    Write-Host "[FAIL] TLS handshake failed: $($_.Exception.Message)" -ForegroundColor Red
    $tlsPassed = $false
}

Write-Host ""
Write-Host "========================================================" -ForegroundColor Cyan
if ($allTcpPassed -and $tlsPassed) {
    Write-Host "  RESULT: MongoDB Atlas Network Connectivity is HEALTHY! " -ForegroundColor Green
} else {
    Write-Host "  RESULT: Network Connectivity Issues Detected Above.    " -ForegroundColor Red
}
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""
