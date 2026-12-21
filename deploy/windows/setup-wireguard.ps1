<#
  WireGuard-Server für das MDM unter Windows einrichten.
  Voraussetzung: VPN in der Weboberfläche eingeschaltet (dann schreibt der OpenMDM-Server data\wireguard\mdm0.conf).
  Als Administrator ausführen:
    powershell -ExecutionPolicy Bypass -File deploy\windows\setup-wireguard.ps1
#>
param([string]$Interface = 'mdm0', [string]$DataDir = '')
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
if (-not $DataDir) { $DataDir = Join-Path $root 'server\data' }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Bitte PowerShell "Als Administrator ausführen".' }

$wgDir = 'C:\Program Files\WireGuard'
if (-not (Test-Path "$wgDir\wireguard.exe")) {
  throw 'WireGuard für Windows ist nicht installiert. Installation: winget install WireGuard.WireGuard (oder https://www.wireguard.com/install/)'
}

$conf = Join-Path $DataDir "wireguard\$Interface.conf"
if (-not (Test-Path $conf)) { throw "$conf fehlt. Bitte zuerst in der Weboberfläche unter Einstellungen > VPN das VPN einschalten." }

# Bestehenden Tunnel-Dienst ersetzen
if (Get-Service -Name "WireGuardTunnel`$$Interface" -ErrorAction SilentlyContinue) {
  Write-Host "Vorhandenen Tunnel $Interface entfernen"
  & "$wgDir\wireguard.exe" /uninstalltunnelservice $Interface
  Start-Sleep -Seconds 3
}
Write-Host "Tunnel $Interface als Dienst installieren"
& "$wgDir\wireguard.exe" /installtunnelservice $conf
Start-Sleep -Seconds 3
& "$wgDir\wg.exe" show $Interface

$port = (Select-String -Path $conf -Pattern '^ListenPort\s*=\s*(\d+)').Matches[0].Groups[1].Value
if (-not (Get-NetFirewallRule -DisplayName 'MDM WireGuard' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName 'MDM WireGuard' -Direction Inbound -Protocol UDP -LocalPort $port -Action Allow | Out-Null
}
# Das VPN-Netz darf den internen MDM-Port erreichen (Windows-Firewall blockiert eingehende Verbindungen sonst)
$envFile = Join-Path $root 'server\.env'
$mdmPort = 8080
if (Test-Path $envFile) { $m = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)'; if ($m) { $mdmPort = $m.Matches[0].Groups[1].Value } }
$addr = (Select-String -Path $conf -Pattern '^Address\s*=\s*([\d./]+)').Matches[0].Groups[1].Value
Get-NetFirewallRule -DisplayName 'MDM intern (VPN)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'MDM intern (VPN)' -Direction Inbound -Protocol TCP -LocalPort $mdmPort -RemoteAddress $addr -InterfaceAlias $Interface -Action Allow | Out-Null

Write-Host ''
Write-Host "Fertig. Der OpenMDM-Server übernimmt neue Geräte automatisch per 'wg syncconf'." -ForegroundColor Green
Write-Host "Hinweis: Im Router UDP-Port $port an diesen Rechner weiterleiten."
