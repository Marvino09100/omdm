<#
  OpenMDM als Windows-Dienst einrichten.
  Als Administrator ausführen:
    powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
  Optionen:
    -Uninstall      Dienst entfernen (Daten bleiben erhalten)
    -NoFirewall     keine Firewall-Regeln anlegen
    -Reconfigure    Zertifikat/HTTPS erneut abfragen
  Ohne Rückfragen (z. B. Automatisierung):
    -Tls acme|file|off  -ForceHttps ja|nein  -Domain NAME  -Email ADRESSE  -AcceptTos  -Cert DATEI  -Key DATEI
#>
param(
  [switch]$Uninstall, [switch]$NoFirewall, [switch]$Reconfigure,
  [ValidateSet('', 'acme', 'file', 'off')][string]$Tls = '',
  [ValidateSet('', 'ja', 'nein', 'yes', 'no')][string]$ForceHttps = '',
  [string]$Domain = '', [string]$Email = '', [switch]$AcceptTos, [string]$Cert = '', [string]$Key = ''
)
$ErrorActionPreference = 'Stop'

$root   = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$server = Join-Path $root 'server'
$web    = Join-Path $root 'web'
$envFile = Join-Path $server '.env'

function Say($t) { Write-Host "==> $t" -ForegroundColor Cyan }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Bitte PowerShell "Als Administrator ausführen".' }

if ($Uninstall) {
  Say 'Dienst wird entfernt'
  Push-Location $server; node scripts/windows-service.cjs uninstall; Pop-Location
  Get-NetFirewallRule -DisplayName 'MDM *' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Write-Host 'Fertig. Datenverzeichnis und .env wurden nicht gelöscht.'
  return
}

# ---------- Voraussetzungen ----------
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js fehlt. Bitte Node.js 23.6 oder neuer installieren (winget install OpenJS.NodeJS).' }
$ver = [version]((node -v).TrimStart('v'))
if ($ver -lt [version]'23.6') { throw "Node.js $ver ist zu alt – benötigt wird 23.6 oder neuer." }

Say 'Abhängigkeiten des Servers installieren'
Push-Location $server; npm ci --omit=dev; if ($LASTEXITCODE) { throw 'npm ci fehlgeschlagen' }; Pop-Location

if (-not (Test-Path (Join-Path $web 'dist\index.html'))) {
  Say 'Web-Oberfläche bauen'
  Push-Location $web; npm ci; npm run build; if ($LASTEXITCODE) { throw 'Build der Web-Oberfläche fehlgeschlagen' }; Pop-Location
}

# ---------- Konfiguration ----------
$newEnv = -not (Test-Path $envFile)
if ($newEnv) { Copy-Item (Join-Path $root 'deploy\openmdm.env.example') $envFile }
$envLines = [Collections.Generic.List[string]](Get-Content $envFile -Encoding UTF8)

function Get-EnvValue($k) {
  $l = $envLines | Where-Object { $_ -match "^$k=" } | Select-Object -Last 1
  if ($l) { return ($l -replace "^$k=", '') } else { return '' }
}
function Set-EnvValue($k, $v) {
  for ($i = 0; $i -lt $envLines.Count; $i++) {
    if ($envLines[$i] -match "^#?\s*$k=") { $envLines[$i] = "$k=$v"; return }
  }
  $envLines.Add("$k=$v")
}
function Clear-EnvValue($k) {
  for ($i = 0; $i -lt $envLines.Count; $i++) { if ($envLines[$i] -match "^$k=") { $envLines[$i] = "#" + $envLines[$i] } }
}
function Read-Answer($prompt, $default) {
  $a = Read-Host ($(if ($default) { "$prompt [$default]" } else { $prompt }))
  if ([string]::IsNullOrWhiteSpace($a)) { return $default } else { return $a.Trim() }
}
function Read-YesNo($prompt, $default) { return (Read-Answer "$prompt (j/n)" $default) -match '^(j|ja|y|yes|1)$' }
function Clean($v, $example) { if ($v -eq $example) { return '' } else { return $v } }

$curMode = Get-EnvValue 'TLS_MODE'; if (-not $curMode) { $curMode = 'acme' }
$configure = $newEnv -or $Reconfigure -or $Tls -or $ForceHttps
if (-not $configure) {
  $f = Get-EnvValue 'FORCE_HTTPS'; if (-not $f) { $f = '1 (Standard)' }
  Write-Host ''
  Write-Host "Aktuell: Zertifikat = $curMode, HTTPS erzwingen = $f"
  $configure = Read-YesNo 'Zertifikat-/HTTPS-Einstellungen ändern?' 'n'
}

if ($configure) {
  # --- 1. Zertifikat ---
  $choice = switch ($Tls) { 'acme' { '1' } 'file' { '2' } 'off' { '3' } default { '' } }
  if (-not $choice) {
    $def = switch ($curMode) { 'acme' { '1' } 'file' { '2' } default { '3' } }
    Write-Host ''
    Write-Host 'SSL-Zertifikat:'
    Write-Host "  1) Let's Encrypt  – kostenlos, automatisch erneuert (Domain und Port 80 von außen nötig)"
    Write-Host '  2) Eigenes Zertifikat (PEM-Dateien, z. B. von der Firmen-CA)'
    Write-Host '  3) Kein Zertifikat – nur HTTP (internes Netz oder Reverse-Proxy davor)'
    $choice = Read-Answer 'Auswahl' $def
  }
  $proxy = $false
  switch ($choice) {
    '1' {
      if (-not $Domain) { $Domain = Read-Answer 'Domain des Servers (z. B. mdm.firma.de)' (Clean (Get-EnvValue 'DOMAIN') 'mdm.example.de') }
      if (-not $Domain) { throw "Ohne Domain kein Let's-Encrypt-Zertifikat." }
      if (-not $Email -and -not $Tls) { $Email = Read-Answer "E-Mail für Ablaufwarnungen von Let's Encrypt (optional)" (Clean (Get-EnvValue 'ACME_EMAIL') 'it@example.de') }
      if (-not $AcceptTos -and -not (Read-YesNo "Nutzungsbedingungen von Let's Encrypt akzeptieren (https://letsencrypt.org/repository/)?" 'j')) {
        throw 'Ohne Zustimmung kann kein Zertifikat beantragt werden – bitte Option 2 oder 3 wählen.'
      }
      foreach ($p in 80, 443) {
        if (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) { Write-Host "WARNUNG: Port $p ist bereits belegt (z. B. IIS)." -ForegroundColor Yellow }
      }
      Set-EnvValue 'TLS_MODE' 'acme'; Set-EnvValue 'DOMAIN' $Domain; Set-EnvValue 'ACME_ACCEPT_TOS' '1'
      if ($Email) { Set-EnvValue 'ACME_EMAIL' $Email } else { Clear-EnvValue 'ACME_EMAIL' }
      Clear-EnvValue 'TLS_CERT'; Clear-EnvValue 'TLS_KEY'
      Set-EnvValue 'PUBLIC_URL' "https://$Domain"
    }
    '2' {
      if (-not $Domain) { $Domain = Read-Answer 'Domain bzw. Name im Zertifikat (z. B. mdm.firma.de)' (Clean (Get-EnvValue 'DOMAIN') 'mdm.example.de') }
      if (-not $Domain) { throw 'Bitte den Namen angeben, unter dem der Server erreichbar ist.' }
      if (-not $Cert) { $Cert = Read-Answer 'Pfad zum Zertifikat inkl. Zwischenzertifikaten (PEM)' (Get-EnvValue 'TLS_CERT') }
      if (-not $Key) { $Key = Read-Answer 'Pfad zum privaten Schlüssel (PEM)' (Get-EnvValue 'TLS_KEY') }
      if (-not (Test-Path $Cert)) { throw "Zertifikat nicht gefunden: $Cert" }
      if (-not (Test-Path $Key)) { throw "Schlüssel nicht gefunden: $Key" }
      Set-EnvValue 'TLS_MODE' 'file'; Set-EnvValue 'DOMAIN' $Domain
      Set-EnvValue 'TLS_CERT' (Resolve-Path $Cert).Path; Set-EnvValue 'TLS_KEY' (Resolve-Path $Key).Path
      Set-EnvValue 'PUBLIC_URL' "https://$Domain"
    }
    '3' {
      Set-EnvValue 'TLS_MODE' 'off'; Clear-EnvValue 'TLS_CERT'; Clear-EnvValue 'TLS_KEY'
      $proxy = -not $Tls -and (Read-YesNo 'Läuft ein Reverse-Proxy (IIS, nginx, Caddy …) mit HTTPS vor dem MDM?' 'n')
      $port = Get-EnvValue 'PORT'; if (-not $port) { $port = '8080' }
      if ($proxy) {
        $tp = Get-EnvValue 'TRUST_PROXY'; if (-not $tp) { $tp = 'loopback' }
        Set-EnvValue 'TRUST_PROXY' (Read-Answer 'Adresse des Proxys (loopback = gleicher Rechner)' $tp)
        $d = Clean (Get-EnvValue 'DOMAIN') 'mdm.example.de'; if (-not $d) { $d = [Net.Dns]::GetHostName() }
        $defUrl = "https://$d"
      } else {
        Clear-EnvValue 'TRUST_PROXY'
        $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notlike '*WireGuard*' -and $_.InterfaceAlias -ne 'mdm0' } | Select-Object -First 1).IPAddress
        if (-not $ip) { $ip = [Net.Dns]::GetHostName() }
        $defUrl = "http://$($ip):$port"
      }
      Set-EnvValue 'PUBLIC_URL' $(if ($Tls) { $defUrl } else { Read-Answer 'Adresse, unter der die Tablets den Server erreichen' $defUrl })
    }
    default { throw "Ungültige Auswahl: $choice" }
  }

  # --- 2. HTTPS erzwingen ---
  if ($choice -eq '3' -and -not $proxy) {
    $force = $false
    Write-Host 'Ohne Zertifikat wird HTTPS nicht erzwungen.'
  } elseif ($ForceHttps) {
    $force = $ForceHttps -in 'ja', 'yes'
  } else {
    Write-Host ''
    Write-Host 'HTTPS erzwingen: HTTP-Aufrufe werden auf HTTPS umgeleitet, Browser merken sich das (HSTS).'
    Write-Host 'Ohne Zwang bleibt die Oberfläche zusätzlich per HTTP erreichbar (Passwörter unverschlüsselt!).'
    $force = Read-YesNo 'HTTPS erzwingen?' 'j'
  }
  Set-EnvValue 'FORCE_HTTPS' $(if ($force) { '1' } else { '0' })
  [IO.File]::WriteAllLines($envFile, $envLines, (New-Object Text.UTF8Encoding $false))
  Write-Host ''
  Write-Host "Gespeichert in $($envFile): TLS_MODE=$(Get-EnvValue 'TLS_MODE'), FORCE_HTTPS=$(Get-EnvValue 'FORCE_HTTPS'), PUBLIC_URL=$(Get-EnvValue 'PUBLIC_URL')" -ForegroundColor Green
}
$mode = Get-EnvValue 'TLS_MODE'

# ---------- Datenverzeichnis absichern ----------
$dataDir = (Get-Content $envFile | Where-Object { $_ -match '^\s*DATA_DIR\s*=' } | Select-Object -First 1) -replace '^\s*DATA_DIR\s*=\s*', ''
if (-not $dataDir) { $dataDir = 'data' }
if (-not [IO.Path]::IsPathRooted($dataDir)) { $dataDir = Join-Path $server $dataDir }
New-Item -ItemType Directory -Force $dataDir | Out-Null
Say "Zugriff auf $dataDir auf SYSTEM und Administratoren beschränken"
icacls $dataDir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /Q | Out-Null
icacls $envFile /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' /Q | Out-Null

# ---------- Firewall ----------
if (-not $NoFirewall) {
  Say 'Firewall-Regeln anlegen'
  Get-NetFirewallRule -DisplayName 'MDM *' -ErrorAction SilentlyContinue | Where-Object DisplayName -ne 'MDM intern (VPN)' | Remove-NetFirewallRule
  if ($mode -in 'acme', 'file') {
    New-NetFirewallRule -DisplayName 'MDM HTTPS' -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow | Out-Null
    New-NetFirewallRule -DisplayName 'MDM HTTP' -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow | Out-Null
  } elseif (-not (Get-EnvValue 'TRUST_PROXY')) {
    $port = Get-EnvValue 'PORT'; if (-not $port) { $port = '8080' }
    New-NetFirewallRule -DisplayName 'MDM HTTP' -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow | Out-Null
  }
  New-NetFirewallRule -DisplayName 'MDM WireGuard' -Direction Inbound -Protocol UDP -LocalPort 51820 -Action Allow | Out-Null
  # Den internen Port (PORT, Standard 8080) bewusst nicht freigeben – er ist nur für localhost und das VPN gedacht.
}

# ---------- Dienst ----------
$svc = Get-Service -Name 'openmdm*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($svc) {
  Say 'Dienst "OpenMDM" neu starten (neue Einstellungen)'
  Restart-Service $svc.Name
} else {
  Say 'Dienst "OpenMDM" installieren und starten'
  Push-Location $server; node scripts/windows-service.cjs install; Pop-Location
}
Start-Sleep -Seconds 5
Get-Service -Name 'openmdm*' -ErrorAction SilentlyContinue | Format-Table Name, Status, StartType

Write-Host ''
Write-Host "Fertig. Oberfläche: $(Get-EnvValue 'PUBLIC_URL')" -ForegroundColor Green
if ($mode -eq 'acme') { Write-Host 'Das Zertifikat wird beim Start beantragt – bei Problemen das Protokoll prüfen.' }
Write-Host "Protokolle: $server\src\daemon\"
Write-Host "Erstes Admin-Passwort (falls neu): $dataDir\initial-admin.txt"
Write-Host 'VPN: In der Weboberfläche unter Einstellungen > VPN einschalten, danach deploy\windows\setup-wireguard.ps1 ausführen.'
