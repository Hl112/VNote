param(
  [Parameter(Mandatory=$true)][ValidateSet('asr','translator','all')][string]$Component,
  [string]$RuntimeDir = (Join-Path $env:APPDATA 'VNote\local-engine'),
  [switch]$PurgeModels,
  [switch]$DryRun
)

# Removes only VNote-managed directories inside RuntimeDir. ASCII-only.
$ErrorActionPreference = 'Stop'

function Log([string]$msg) { Write-Host "[vnote-uninstall] $msg" }

if (-not (Test-Path $RuntimeDir)) { Log "Nothing to remove (missing $RuntimeDir)."; exit 0 }
$root = (Resolve-Path $RuntimeDir).Path.TrimEnd('\')

$subdirs = @()
if ($Component -eq 'asr' -or $Component -eq 'all') { $subdirs += @('venv', 'engine-src', 'models') }
if ($Component -eq 'translator' -or $Component -eq 'all') { $subdirs += @('llama', 'translator') }

Log "VNote local engine root: $root"
foreach ($d in $subdirs) {
  $target = [System.IO.Path]::GetFullPath((Join-Path $root $d))
  if (-not $target.StartsWith($root + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
    [Console]::Error.WriteLine("[vnote-uninstall] Refusing unsafe path: $target"); exit 3
  }
  if ($DryRun) {
    Write-Host "[dry-run] remove $target"
    continue
  }
  if (Test-Path $target) {
    Log "Removing $target"
    Remove-Item -Recurse -Force -Path $target
  } else {
    Log "Already absent: $target"
  }
}
Log 'Done. (Ollama, LM Studio and system Python/uv were not touched.)'
