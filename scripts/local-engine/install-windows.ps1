param(
  [Parameter(Mandatory=$true)][ValidateSet('asr','translator','speakers')][string]$Component,
  [string]$RuntimeDir = (Join-Path $env:APPDATA 'VNote\local-engine'),
  [string]$SourceDir = '',
  [ValidateSet('faster-whisper','qwen3-asr')][string]$Backend = 'faster-whisper',
  [string]$Model = '',
  [switch]$DownloadModel,
  [ValidateSet('preset','hf','url','file')][string]$GgufSource = 'preset',
  [string]$GgufRepo = '',
  [string]$GgufFile = '',
  [string]$GgufUrl = '',
  [string]$GgufPath = '',
  [ValidateSet('win-cuda-12.4','win-cuda-13.5','win-cpu')][string]$LlamaVariant = 'win-cuda-12.4',
  [switch]$DryRun
)

# ASCII-only script for Windows PowerShell 5.1 compatibility.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Make piped output UTF-8 so Unicode log lines (Vietnamese, arrows) survive Node's utf8 decoder
# and Python never hits cp1252 charmap encode errors when stdout/stderr are redirected.
try {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [Console]::OutputEncoding = $utf8
  $OutputEncoding = $utf8
} catch { }
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'

function Log([string]$msg) { Write-Host "[vnote-install] $msg" }
function Fail([string]$msg) { [Console]::Error.WriteLine("[vnote-install] ERROR: $msg"); exit 1 }

function Invoke-Native {
  param([string]$Exe, [string[]]$ArgList, [string]$Label, [switch]$AllowFail)
  if ($DryRun) {
    Write-Host "[dry-run] $Exe $($ArgList -join ' ')"
    return
  }
  Log $Label
  & $Exe @ArgList
  if ($LASTEXITCODE -ne 0) {
    if ($AllowFail) { Log "WARN: $Label (exit $LASTEXITCODE) - continuing" }
    else { throw "$Label failed (exit $LASTEXITCODE)" }
  }
}

function Download-File([string]$Url, [string]$OutFile) {
  if ($DryRun) { Write-Host "[dry-run] download $Url -> $OutFile"; return }
  $parent = Split-Path -Parent $OutFile
  if ($parent -and -not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  Log "Downloading $Url"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source -fL --retry 3 --silent --show-error -o $OutFile $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
  } else {
    Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
  }
}

function Ensure-Uv {
  $existing = Get-Command uv -ErrorAction SilentlyContinue
  if ($existing) { return $existing.Source }
  $toolsDir = Join-Path $env:APPDATA 'VNote\tools\uv'
  $uvExe = Join-Path $toolsDir 'uv.exe'
  if (Test-Path $uvExe) { return $uvExe }
  if ($DryRun) {
    Write-Host "[dry-run] uv not found -> download uv-x86_64-pc-windows-msvc.zip to $toolsDir"
    return $uvExe
  }
  $zip = Join-Path $toolsDir 'uv.zip'
  Download-File 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip' $zip
  Expand-Archive -Path $zip -DestinationPath $toolsDir -Force
  Remove-Item -Force $zip -ErrorAction SilentlyContinue
  if (-not (Test-Path $uvExe)) {
    $found = Get-ChildItem -Path $toolsDir -Recurse -Filter 'uv.exe' | Select-Object -First 1
    if ($found) { $uvExe = $found.FullName } else { throw 'Could not locate uv.exe after download.' }
  }
  return $uvExe
}

function Install-SpeakerSupport([string]$rt, [string]$uv) {
  $venvDir = Join-Path $rt 'venv'
  $py = Join-Path $venvDir 'Scripts\python.exe'
  if (-not (Test-Path $py)) { Fail 'ASR engine (venv) is not installed yet. Install ASR first.' }
  Invoke-Native -Exe $uv -ArgList @('pip', 'install', '--python', $py, 'sherpa-onnx>=1.10') -Label 'Install sherpa-onnx (speaker diarization)'
  $dir = Join-Path $rt 'models\speaker'
  $dest = Join-Path $dir 'speaker.onnx'
  if (Test-Path $dest) { Log "Speaker diarization model already present: $dest"; return }
  $url = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx'
  Download-File $url $dest
  Log "Speaker diarization model installed: $dest"
}

try {
  if (-not $SourceDir) {
    $SourceDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..\local-engine')).Path
  }
  if (-not $RuntimeDir) { $RuntimeDir = Join-Path $env:APPDATA 'VNote\local-engine' }
  Log "Runtime directory: $RuntimeDir"

  if ($Component -eq 'speakers') {
    $uv = Ensure-Uv
    Install-SpeakerSupport $RuntimeDir $uv
    Log 'Speaker diarization support installed.'
    exit 0
  }

  if ($Component -eq 'asr') {
    if (-not $Model) { Fail 'Model is required for ASR.' }
    $uv = Ensure-Uv
    $venvDir = Join-Path $RuntimeDir 'venv'
    $py = Join-Path $venvDir 'Scripts\python.exe'
    $engineSrc = Join-Path $RuntimeDir 'engine-src'
    $hfHome = Join-Path $RuntimeDir 'models\huggingface'

    if (-not (Test-Path $venvDir)) {
      Invoke-Native -Exe $uv -ArgList @('venv', '--python', '3.12', $venvDir) -Label 'Create Python 3.12 venv'
    }
    if (-not $DryRun) {
      if (-not (Test-Path $engineSrc)) { New-Item -ItemType Directory -Force -Path $engineSrc | Out-Null }
      $srcResolved = (Resolve-Path $SourceDir).Path
      if ($srcResolved -ne (Resolve-Path $engineSrc).Path) {
        Log "Copy engine source -> $engineSrc"
        Copy-Item -Path (Join-Path $srcResolved '*') -Destination $engineSrc -Recurse -Force
      }
    } elseif ($SourceDir -ne $engineSrc) {
      Write-Host "[dry-run] copy $SourceDir -> $engineSrc"
    }

    Invoke-Native -Exe $uv -ArgList @('pip', 'install', '--python', $py, 'aiohttp>=3.10', 'numpy>=1.26', 'onnxruntime>=1.18', 'huggingface_hub>=0.25') -Label 'Install base dependencies'

    if ($Backend -eq 'faster-whisper') {
      Invoke-Native -Exe $uv -ArgList @('pip', 'install', '--python', $py, 'faster-whisper>=1.1.0') -Label 'Install faster-whisper'
      Invoke-Native -Exe $uv -ArgList @('pip', 'install', '--python', $py, 'nvidia-cublas-cu12', 'nvidia-cudnn-cu12') -Label 'Install CUDA runtime DLLs (cuBLAS/cuDNN)' -AllowFail
    } elseif ($Backend -eq 'qwen3-asr') {
      Invoke-Native -Exe $uv -ArgList @('pip', 'install', '--python', $py, 'torch', '--torch-backend=auto') -Label 'Install PyTorch (CUDA if available)'
      Invoke-Native -Exe $uv -ArgList @('pip', 'install', '--python', $py, 'transformers>=4.50', 'qwen-asr>=0.0.6') -Label 'Install qwen-asr + transformers'
    } else {
      Fail "Unsupported backend: $Backend"
    }

    if ($DownloadModel) {
      if ($DryRun) {
        Write-Host "[dry-run] HF_HOME=$hfHome PYTHONPATH=$engineSrc $py -m vnote_local.models --backend $Backend --model `"$Model`""
      } else {
        Log "Downloading ASR model $Model (first time may take a while)..."
        $oldHf = $env:HF_HOME; $oldPp = $env:PYTHONPATH
        try {
          $env:HF_HOME = $hfHome
          $env:PYTHONPATH = $engineSrc
          & $py -m vnote_local.models --backend $Backend --model $Model
          if ($LASTEXITCODE -ne 0) { throw "Model download failed (exit $LASTEXITCODE)" }
        } finally {
          $env:HF_HOME = $oldHf
          $env:PYTHONPATH = $oldPp
        }
      }
    }

    if (-not $DryRun) {
      Log 'Verifying installation'
      $oldPp = $env:PYTHONPATH
      try {
        $env:PYTHONPATH = $engineSrc
        & $py -c "import aiohttp, numpy; print('[vnote-install] deps ok')"
        if ($LASTEXITCODE -ne 0) { throw 'Dependency verification failed.' }
      } finally {
        $env:PYTHONPATH = $oldPp
      }
    }
    # Speaker diarization is optional: a failed download must not fail the ASR install.
    try { Install-SpeakerSupport $RuntimeDir $uv } catch { Log "WARN: speaker diarization support was not installed: $($_.Exception.Message)" }
    Log "ASR engine installed. Start manually with: `"$py`" -m vnote_local.server --host 127.0.0.1 --port 8765"
    exit 0
  }

  if ($Component -eq 'translator') {
    $llamaDir = Join-Path $RuntimeDir 'llama\win'
    $translatorDir = Join-Path $RuntimeDir 'translator'
    $dest = Join-Path $translatorDir 'model.gguf'

    $assetPattern = switch ($LlamaVariant) {
      'win-cuda-12.4' { '^llama-(b\d+)-bin-win-cuda-12\.4-x64\.zip$' }
      'win-cuda-13.5' { '^llama-(b\d+)-bin-win-cuda-13\.5-x64\.zip$' }
      default { '^llama-(b\d+)-bin-win-cpu-x64\.zip$' }
    }
    $llamaUrl = ''; $cudartUrl = ''; $build = ''
    if ($DryRun) {
      $llamaUrl = "https://github.com/ggml-org/llama.cpp/releases/download/<build>/llama-<build>-bin-$LlamaVariant-x64.zip"
      if ($LlamaVariant -ne 'win-cpu') { $cudartUrl = "https://github.com/ggml-org/llama.cpp/releases/download/<build>/cudart-llama-<build>-bin-$LlamaVariant-x64.zip" }
    } else {
      Log 'Resolving llama.cpp release...'
      $releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10' -Headers @{ 'User-Agent' = 'vnote-local-installer' }
      foreach ($rel in $releases) {
        foreach ($asset in $rel.assets) {
          if ($asset.name -match $assetPattern) {
            $build = $Matches[1]
            $llamaUrl = $asset.browser_download_url
            if ($LlamaVariant -ne 'win-cpu') {
              $cudartName = "cudart-llama-$build-bin-$LlamaVariant-x64.zip"
              $cudartAsset = $rel.assets | Where-Object { $_.name -eq $cudartName } | Select-Object -First 1
              if ($cudartAsset) { $cudartUrl = $cudartAsset.browser_download_url }
            }
            break
          }
        }
        if ($llamaUrl) { break }
      }
      if (-not $llamaUrl) { throw "Could not find a llama.cpp release for variant $LlamaVariant." }
    }
    Log "llama.cpp build: $build ($LlamaVariant)"

    $ggufDownload = $null
    switch ($GgufSource) {
      'preset' { $GgufSource = 'hf' }
    }
    if ($GgufSource -eq 'hf' -or $GgufSource -eq 'preset') {
      if (-not $GgufRepo -or -not $GgufFile) { Fail 'GgufRepo and GgufFile are required.' }
      $escaped = [uri]::EscapeDataString($GgufFile)
      $ggufDownload = "https://huggingface.co/$GgufRepo/resolve/main/${escaped}?download=true"
    } elseif ($GgufSource -eq 'url') {
      if (-not $GgufUrl) { Fail 'GgufUrl is required.' }
      $ggufDownload = $GgufUrl
    } elseif ($GgufSource -eq 'file') {
      if (-not $GgufPath) { Fail 'GgufPath is required.' }
      if (-not $DryRun -and -not (Test-Path $GgufPath)) { Fail "GGUF file not found: $GgufPath" }
    } else { Fail "Unsupported GgufSource: $GgufSource" }

    if ($DryRun) {
      Write-Host "[dry-run] mkdir $llamaDir ; mkdir $translatorDir"
      Write-Host "[dry-run] download $llamaUrl -> llama.zip ; extract to $llamaDir"
      if ($cudartUrl) { Write-Host "[dry-run] download $cudartUrl -> cudart.zip ; extract to $llamaDir" }
      if ($GgufSource -eq 'file') { Write-Host "[dry-run] copy $GgufPath -> $dest" }
      else { Write-Host "[dry-run] download $ggufDownload -> $dest" }
      Write-Host "[dry-run] expected binary: $(Join-Path $llamaDir 'llama-server.exe')"
      exit 0
    }

    New-Item -ItemType Directory -Force -Path $llamaDir | Out-Null
    New-Item -ItemType Directory -Force -Path $translatorDir | Out-Null
    $tmp = Join-Path $env:TEMP ("vnote-llama-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    try {
      $llamaZip = Join-Path $tmp 'llama.zip'
      Download-File $llamaUrl $llamaZip
      Log 'Extracting llama.cpp...'
      Expand-Archive -Path $llamaZip -DestinationPath $llamaDir -Force
      if ($cudartUrl) {
        $cudartZip = Join-Path $tmp 'cudart.zip'
        Download-File $cudartUrl $cudartZip
        Log 'Extracting CUDA runtime DLLs...'
        Expand-Archive -Path $cudartZip -DestinationPath $llamaDir -Force
      }
      # Flatten nested folders: put llama-server.exe and all DLLs directly in $llamaDir.
      $files = Get-ChildItem -Path $llamaDir -Recurse -File | Where-Object { $_.Extension -eq '.dll' -or $_.Name -eq 'llama-server.exe' }
      foreach ($f in $files) {
        $target = Join-Path $llamaDir $f.Name
        if ($f.FullName -ne $target) { Copy-Item -Path $f.FullName -Destination $target -Force }
      }
      if (-not (Test-Path (Join-Path $llamaDir 'llama-server.exe'))) { throw 'llama-server.exe not found after extraction.' }
    } finally {
      Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }

    if ($GgufSource -eq 'file') {
      Log "Copying GGUF from $GgufPath"
      Copy-Item -Path $GgufPath -Destination $dest -Force
    } else {
      Download-File $ggufDownload $dest
    }
    Log "Translator installed. Run: `"$(Join-Path $llamaDir 'llama-server.exe')`" -m `"$dest`" --alias translategemma --host 127.0.0.1 --port 8081 -ngl 99 -c 8192"
    exit 0
  }

  Fail "Unknown component: $Component"
} catch {
  Fail $_.Exception.Message
}
