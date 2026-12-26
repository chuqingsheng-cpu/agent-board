param(
  [ValidateSet('list', 'migrate', 'deploy-server', 'deploy-cron', 'deploy-web', 'deploy-all')]
  [string]$Action = 'list'
)

# 公告板部署到它自己的 CloudBase 环境（不和序拍匠合用）。步骤说明见 docs/deploy.md。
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
    Invoke-Step { & $tcb fn deploy ab-server -e $envId --httpFn --force }
  }
  'deploy-cron' {
    Invoke-Step { & $tcb fn deploy ab-cron -e $envId --force }
  }
  'deploy-web' {
    Invoke-Step { pnpm --filter @ab/shared build }
    Invoke-Step { pnpm --filter @ab/web build }
    Invoke-Step { & $tcb hosting deploy (Join-Path $root 'apps/web/dist') -e $envId }
  }
  'deploy-all' {
    & $PSCommandPath -Action deploy-server
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $PSCommandPath -Action deploy-cron
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $PSCommandPath -Action deploy-web
  }
}
