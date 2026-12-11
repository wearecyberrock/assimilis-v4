# Assimilis V4 launcher (Windows). Usage: .\start.ps1 [--mcp] [--sync-only] [--cli ...] [--voice]
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = ".venv\Scripts\python.exe"
$stamp = ".venv\.assimilis-stamp"
$hermes = (git -C vendor/hermes-agent rev-parse HEAD 2>$null); if (-not $hermes) { $hermes = "none" }
$extras = @("--extra", "edge-tts"); if ($args -contains "--voice") { $extras += @("--extra", "voice") }
$args = @($args | Where-Object { $_ -ne "--voice" })
$want = "$hermes-" + (Get-FileHash pyproject.toml).Hash + "-" + ($extras -join " ")
$have = if (Test-Path $stamp) { (Get-Content $stamp -Raw).Trim() } else { "" }
if ($have -ne $want) {
  if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { throw "uv is required: https://docs.astral.sh/uv/" }
  if (-not (Test-Path vendor/hermes-agent/pyproject.toml)) {
    if (Test-Path .git) { git submodule update --init --depth 1 vendor/hermes-agent }
    else { git clone --depth 1 https://github.com/NousResearch/hermes-agent.git vendor/hermes-agent }
  }
  if (-not (Test-Path $py)) { uv venv .venv --python 3.14 }
  $env:UV_PROJECT_ENVIRONMENT = (Join-Path $PWD ".venv")
  uv sync --frozen --no-dev @extras --project vendor/hermes-agent
  uv pip install --python $py -q starlette uvicorn httpx pyyaml pytest pytest-asyncio
  Set-Content $stamp $want
}
New-Item -ItemType Directory -Force data | Out-Null
$mode = if ($args.Count) { $args[0] } else { "" }
$rest = if ($args.Count -gt 1) { $args[1..($args.Count - 1)] } else { @() }
switch ($mode) {
  "--sync-only" { "environment ready" }
  "--mcp" { & $py mcp\server.py @rest }
  "--cli" { & $py cli.py @rest }
  default { "Assimilis: http://127.0.0.1:8780/"; & $py -m server.app @args }
}
