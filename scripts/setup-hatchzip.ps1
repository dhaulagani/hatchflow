$ErrorActionPreference = "Stop"

$binDir = Join-Path $PSScriptRoot "..\bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

$zipPath = Join-Path $binDir "hatchzip-portable.zip"
$url = "https://github.com/xevrion/hatchzip/releases/latest/download/HatchZip-x64-portable.zip"

Write-Host "Downloading HatchZip portable binary..."
Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
Expand-Archive -Path $zipPath -DestinationPath $binDir -Force
Remove-Item $zipPath -Force

$exe = Join-Path $binDir "hatchzip.exe"
if (-not (Test-Path $exe)) {
    throw "hatchzip.exe not found after extraction."
}

Write-Host "Installed:" (& $exe --version)
