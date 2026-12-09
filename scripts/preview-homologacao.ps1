param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
  [Parameter(Mandatory=$true)][ValidatePattern('^sb_publishable_[A-Za-z0-9_-]+$')][string]$PublishableKey
)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if ($ProjectRef -eq 'aelwwiywymltsbycydmb') {
  throw 'Informe a referência do projeto novo. Este comando prepara uma prévia de homologação separada.'
}
$envFile=Join-Path (Get-Location) '.env.homologacao.local'
[IO.File]::WriteAllLines($envFile,@(
  "VITE_SUPABASE_URL=https://$ProjectRef.supabase.co",
  "VITE_SUPABASE_ANON_KEY=$PublishableKey",
  'VITE_VAPID_PUBLIC_KEY='
))
& npm.cmd exec --offline -- tsc --noEmit
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& npm.cmd exec --offline -- vite build --configLoader native --mode homologacao --outDir dist-homologacao
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& npm.cmd exec --offline -- vite preview --configLoader native --mode homologacao --outDir dist-homologacao --host 127.0.0.1 --port 4174 --strictPort
exit $LASTEXITCODE
