param(
  [ValidateSet('list', 'migrate', 'deploy-server', 'deploy-cron', 'deploy-all')]
  [string]$Action = 'list'
)

# 在自己电脑上部署公告板到它自己的 CloudBase 环境（不和序拍匠合用）。推荐改用 GitHub 部署，见 docs/deploy.md。
# 网页打进 ab-server 的包里（deploy-server 一起部署）。
# 凭据放 .env.cloudbase.local（照 .env.cloudbase.example 填，不要提交）。

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$credentialFile = Join-Path $root '.env.cloudbase.local'
if (-not (Test-Path -LiteralPath $credentialFile)) {
  throw '缺少 .env.cloudbase.local：复制 .env.cloudbase.example 后在本机填写。'
}
Get-Content -LiteralPath $credentialFile | ForEach-Object {
  $line = $_.Trim()
  if (-not $line -or $line.StartsWith('#')) { return }
  $name, $value = $line -split '=', 2
  if ($name -and $value) {
    [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim().Trim("'").Trim('"'), 'Process')
  }
}
if (-not $env:CLOUDBASE_ENV_ID) { throw '.env.cloudbase.local 里要填 CLOUDBASE_ENV_ID' }

$tcb = if (Get-Command tcb.cmd -ErrorAction SilentlyContinue) { 'tcb.cmd' } else { 'tcb' }
$envId = $env:CLOUDBASE_ENV_ID

function Invoke-Step([scriptblock]$Block) {
  & $Block
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

switch ($Action) {
  'list' {
    Invoke-Step { & $tcb env list --all }
  }
  'migrate' {
    if (-not $env:CLOUDBASE_API_KEY) { throw '跑迁移要在 .env.cloudbase.local 里填 CLOUDBASE_API_KEY' }
    $env:DB_DRIVER = 'cloudbase-rpc'
    Invoke-Step { pnpm --filter @ab/server migrate }
  }
  'deploy-server' {
    Invoke-Step { node (Join-Path $root 'scripts/build-scf.mjs') }
    Invoke-Step { & $tcb fn deploy ab-server -e $envId --httpFn --force --deployMode zip }
  }
  'deploy-cron' {
    Invoke-Step { & $tcb fn deploy ab-cron -e $envId --force --deployMode zip }
  }
  'deploy-all' {
    & $PSCommandPath -Action deploy-server
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $PSCommandPath -Action deploy-cron
  }
}
