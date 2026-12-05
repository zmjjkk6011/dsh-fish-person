# publish.ps1 - push dsh-fish-person to GitHub
# Usage A:  $env:GITHUB_PAT = 'ghp_xxx';  powershell -File publish.ps1
# Usage B:  put the token into pat.txt, then run publish-from-file.cmd
param(
  [string]$Pat = $env:GITHUB_PAT,
  [string]$PatFile = '',
  [string]$Repo = 'dsh-fish-person',
  [string]$Desc = 'DSH plugin: make the assistant feel alive - time, mood, solitude, a hippocampus, proactive talks and long-term memory',
  [string]$Dir = 'D:\ANDYVPN\fish-person\dsh-fish-person',
  [string]$Git = 'D:\ANDYVPN\tools\mingit\cmd\git.exe',
  [string]$Tag = 'v0.4.0'
)
$ErrorActionPreference = 'Stop'

$log = Join-Path $Dir 'publish.log'
try { Start-Transcript -Path $log -Append -Force | Out-Null } catch { }

try {

if (-not $Pat) {
  $cand = $PatFile
  if (-not $cand) { $cand = Join-Path $Dir 'pat.txt' }
  if (Test-Path $cand) {
    $Pat = (Get-Content -LiteralPath $cand -Raw).Trim()
    if ($Pat) { Write-Host ('token loaded from ' + $cand) }
  }
}
if (-not $Pat) {
  $sec = Read-Host -AsSecureString 'GitHub PAT (needs repo scope)'
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  $Pat = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if (-not $Pat) { Write-Host 'No token. Abort.'; exit 1 }
if (-not (Test-Path $Git)) { Write-Host ('git not found: ' + $Git); exit 1 }
if (-not (Test-Path (Join-Path $Dir '.git'))) { Write-Host ('not a git repo: ' + $Dir); exit 1 }

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$env:GIT_TERMINAL_PROMPT = '0'
$h = @{
  Authorization = 'Bearer ' + $Pat
  Accept = 'application/vnd.github+json'
  'User-Agent' = 'dsh-publish'
}

Write-Host '[1/5] who am I ...'
$me = Invoke-RestMethod -Uri 'https://api.github.com/user' -Headers $h -TimeoutSec 30
$login = $me.login
Write-Host ('      login = ' + $login)

Write-Host '[2/5] repo ' + $login + '/' + $Repo + ' ...'
$exists = $false
try {
  Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $login + '/' + $Repo) -Headers $h -TimeoutSec 30 | Out-Null
  $exists = $true
} catch { }
if (-not $exists) {
  $body = @{ name = $Repo; description = $Desc; private = $false; has_issues = $true; has_wiki = $false } | ConvertTo-Json
  try {
    $r = Invoke-RestMethod -Method Post -Uri 'https://api.github.com/user/repos' -Headers $h -Body $body -ContentType 'application/json' -TimeoutSec 30
    Write-Host ('      created ' + $r.html_url)
  } catch {
    Write-Host ('      cannot create repo: ' + $_.Exception.Message)
    Write-Host '      hint: create an empty repo named ' + $Repo + ' on github.com first, then run again.'
    exit 3
  }
} else {
  Write-Host '      already exists'
}

Write-Host '[3/5] push main ...'
$pushUrl = 'https://{0}:{1}@github.com/{0}/{2}.git' -f $login, $Pat, $Repo
& $Git -C $Dir remote remove origin 2>$null
& $Git -C $Dir remote add origin $pushUrl
& $Git -C $Dir push -u origin main
if ($LASTEXITCODE -ne 0) {
  Write-Host 'push main failed'
  Write-Host 'hint: check the PAT - classic token needs repo scope; fine-grained needs Contents: read and write'
  & $Git -C $Dir remote set-url origin ('https://github.com/' + $login + '/' + $Repo + '.git')
  exit 2
}

Write-Host ('[4/5] push tag ' + $Tag + ' ...')
& $Git -C $Dir push origin $Tag

Write-Host '[5/5] clean remote url (token not kept in .git/config) ...'
& $Git -C $Dir remote set-url origin ('https://github.com/' + $login + '/' + $Repo + '.git')

# token file done
$patFile = Join-Path $Dir 'pat.txt'
if (Test-Path $patFile) { try { Remove-Item -LiteralPath $patFile -Force; Write-Host 'pat.txt removed' } catch { } }

Write-Host ''
Write-Host ('DONE  https://github.com/' + $login + '/' + $Repo)
Write-Host ('install: dsh plugin --profile desktop add github:' + $login + '/' + $Repo)

} catch {
  Write-Host ''
  Write-Host ('FAILED: ' + $_.Exception.Message)
} finally {
  try { Stop-Transcript | Out-Null } catch { }
}
