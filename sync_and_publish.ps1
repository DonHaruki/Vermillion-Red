param(
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $RepoRoot

Write-Host '[1/3] 同步本地 foobar2000 与馆藏分析数据（严格只读）...' -ForegroundColor Cyan
py -3 (Join-Path $RepoRoot 'sync.py')
if ($LASTEXITCODE -ne 0) { throw "sync.py failed with exit code $LASTEXITCODE" }

Write-Host '[2/3] 执行公开仓库脱敏与完整性审计...' -ForegroundColor Cyan
py -3 (Join-Path $RepoRoot 'privacy_audit.py')
if ($LASTEXITCODE -ne 0) { throw "privacy_audit.py failed with exit code $LASTEXITCODE" }

if ($DryRun) {
    Write-Host '[DryRun] 本地同步与审计已通过，跳过 Git 提交与推送。' -ForegroundColor Yellow
    exit 0
}

Write-Host '[3/3] 检查 Git 变动并推送至 origin main...' -ForegroundColor Cyan
git add docs/
$changes = git status --porcelain docs/
if (-not $changes) {
    Write-Host '数据无变化，无需提交。' -ForegroundColor Green
    exit 0
}

$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
git commit -m "chore(data): sync listening archive $stamp"
if ($LASTEXITCODE -ne 0) { throw 'git commit failed' }

git push origin main
if ($LASTEXITCODE -ne 0) { throw 'git push failed' }

Write-Host '完成：已推送至 GitHub，GitHub Pages 将自动刷新。' -ForegroundColor Green
