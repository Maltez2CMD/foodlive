param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
  [Parameter(Mandatory=$true)][ValidatePattern('^(mailto:[^\s]+@[^\s]+|https://[^\s]+)$')][string]$Subject
)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
Get-Command node,supabase,psql -ErrorAction Stop | Out-Null
if (!$env:GASTROFLOW_DATABASE_URL) { throw 'Defina GASTROFLOW_DATABASE_URL no terminal autorizado.' }

# Reuse the same VAPID keys on subsequent runs to preserve device subscriptions.
foreach ($name in 'GASTROFLOW_VAPID_PUBLIC_KEY','GASTROFLOW_VAPID_PRIVATE_KEY','GASTROFLOW_PUSH_JOB_SECRET') {
  if (![Environment]::GetEnvironmentVariable($name,'Process')) { throw "Defina $name no terminal autorizado." }
}
if ($env:GASTROFLOW_VAPID_PUBLIC_KEY -notmatch '^[A-Za-z0-9_-]{87}$' -or
    $env:GASTROFLOW_VAPID_PRIVATE_KEY -notmatch '^[A-Za-z0-9_-]{43}$' -or
    $env:GASTROFLOW_PUSH_JOB_SECRET -notmatch '^[A-Za-z0-9_-]{43,128}$') {
  throw 'Confira o formato base64url das chaves VAPID e do segredo do job.'
}

$env:GASTROFLOW_PUSH_URL="https://$ProjectRef.supabase.co/functions/v1/push"
$secretFile=Join-Path (Get-Location) ('.gastroflow-push-'+[guid]::NewGuid()+'.env')
try {
  $content=@(
    "VAPID_SUBJECT=$Subject",
    "VAPID_PUBLIC_KEY=$env:GASTROFLOW_VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY=$env:GASTROFLOW_VAPID_PRIVATE_KEY",
    "PUSH_JOB_SECRET=$env:GASTROFLOW_PUSH_JOB_SECRET"
  )
  [IO.File]::WriteAllLines($secretFile,$content)
  & supabase secrets set --project-ref $ProjectRef --env-file $secretFile
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao configurar os segredos do Supabase.' }
  & psql $env:GASTROFLOW_DATABASE_URL -X -q -v ON_ERROR_STOP=1 -f scripts/configure-push.sql
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao configurar Vault e agendamento.' }
  Write-Host 'Web Push configurado. Use esta chave pública como VITE_VAPID_PUBLIC_KEY na hospedagem:'
  Write-Output $env:GASTROFLOW_VAPID_PUBLIC_KEY
} finally {
  if (Test-Path -LiteralPath $secretFile) { Remove-Item -LiteralPath $secretFile }
  Remove-Item Env:GASTROFLOW_PUSH_URL -ErrorAction SilentlyContinue
}
