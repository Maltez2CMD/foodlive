param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
  [switch]$Preview,
  [string]$PushSubject
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
function Invoke-Checked([string]$Program,[string[]]$Arguments) {
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program terminou com código $LASTEXITCODE." }
}
Invoke-Checked npm.cmd @('ci')
Invoke-Checked npm.cmd @('run','build')
Invoke-Checked npm.cmd @('test')
Invoke-Checked supabase @('link','--project-ref',$ProjectRef)
Invoke-Checked supabase @('migration','list')
if ($Preview) {
  Invoke-Checked supabase @('db','push','--dry-run')
  exit
}
Invoke-Checked supabase @('db','push')
foreach ($name in 'admin','funcionarios','push') {
  Invoke-Checked supabase @('functions','deploy',$name,'--project-ref',$ProjectRef)
}

if ($PushSubject) {
  & (Join-Path $PSScriptRoot 'configure-push.ps1') -ProjectRef $ProjectRef -Subject $PushSubject
}

