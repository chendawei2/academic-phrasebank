<#
.SYNOPSIS
  Installs the academic-phrasebank skill into the user-level Claude Code skills folder.

.DESCRIPTION
  Copies this skill folder to %USERPROFILE%\.claude\skills\academic-phrasebank by default,
  so it is available in every project. Pass -Destination to install elsewhere
  (for example "<project>\.claude\skills\academic-phrasebank" for a project-scoped skill).
  Build-time dependencies (tools\node_modules, tools\package-lock.json) are not copied.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File install.ps1
  powershell -ExecutionPolicy Bypass -File install.ps1 -Force
  powershell -ExecutionPolicy Bypass -File install.ps1 -Destination "D:\repo\.claude\skills\academic-phrasebank"
#>
param(
  [string]$Destination = (Join-Path $env:USERPROFILE ".claude\skills\academic-phrasebank"),
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$Source = (Resolve-Path -LiteralPath $PSScriptRoot).Path

if (-not (Test-Path -LiteralPath (Join-Path $Source "SKILL.md"))) {
  throw "SKILL.md not found next to install.ps1 ($Source). Run the script from the skill folder."
}

$destFull = [System.IO.Path]::GetFullPath($Destination)
$srcFull = $Source.TrimEnd('\')
if ($destFull.TrimEnd('\') -ieq $srcFull) {
  Write-Host "Source and destination are the same folder - nothing to copy: $destFull"
  return
}

if (Test-Path -LiteralPath $destFull) {
  if (-not $Force) {
    throw "Destination already exists: $destFull`nRe-run with -Force to replace it."
  }
  Write-Host "Removing existing installation: $destFull"
  Remove-Item -LiteralPath $destFull -Recurse -Force
}

$parent = Split-Path -Parent $destFull
if (-not (Test-Path -LiteralPath $parent)) {
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
}

Write-Host "Copying $srcFull -> $destFull"
Copy-Item -LiteralPath $srcFull -Destination $destFull -Recurse -Force

# Drop build-only artifacts from the installed copy.
foreach ($junk in @("tools\node_modules", "tools\package-lock.json")) {
  $p = Join-Path $destFull $junk
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force }
}

# Smoke test the installed CLI.
$cli = Join-Path $destFull "scripts\phrasebank.mjs"
if (Get-Command node -ErrorAction SilentlyContinue) {
  $out = & node $cli stats 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Smoke test failed:`n$out" }
  Write-Host "Installed and verified:"
  $out | ForEach-Object { Write-Host "  $_" }
} else {
  Write-Host "Node.js was not found on PATH; install Node >= 18 before using the skill."
}

Write-Host ""
Write-Host "Done. The skill 'academic-phrasebank' is installed at:"
Write-Host "  $destFull"
Write-Host "Restart Claude Code (or start a new session) to pick up the skill."
