<#
.SYNOPSIS
    Secure SSH Tunnel to Contabo VPS Speech Server
.DESCRIPTION
    Maps local port http://localhost:8000 to http://127.0.0.1:8000 on the VPS
    over an encrypted SSH connection. No public ports needed on the VPS firewall.
.PARAMETER VpsUser
    SSH username on the VPS (e.g. root or ubuntu)
.PARAMETER VpsHost
    Contabo VPS IP address or hostname
.PARAMETER SshKey
    Optional path to your private SSH key
#>
param (
    [Parameter(Mandatory=$false)]
    [string]$VpsUser = "root",

    [Parameter(Mandatory=$true, HelpMessage="Enter your Contabo VPS IP address")]
    [string]$VpsHost,

    [Parameter(Mandatory=$false)]
    [int]$LocalPort = 18000,

    [Parameter(Mandatory=$false)]
    [int]$RemotePort = 8000,

    [Parameter(Mandatory=$false)]
    [string]$SshKey = ""
)

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Opening Secure SSH Tunnel to LeadFlow Speech Server...   " -ForegroundColor Cyan
Write-Host "  Local: http://127.0.0.1:$LocalPort -> VPS: 127.0.0.1:$RemotePort " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$sshArgs = @("-N", "-L", "${LocalPort}:127.0.0.1:${RemotePort}")

if ($SshKey -and (Test-Path $SshKey)) {
    $sshArgs += @("-i", $SshKey)
}

$sshTarget = "$VpsUser@$VpsHost"
$sshArgs += $sshTarget

Write-Host "Connecting to $sshTarget... (Press Ctrl+C to stop tunnel)" -ForegroundColor Yellow

try {
    & ssh.exe @sshArgs
} catch {
    Write-Host "SSH tunnel terminated: $_" -ForegroundColor Red
}
