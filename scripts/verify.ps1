param([switch]$Install)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$steps = @()
if ($Install) { $steps += ,@('ci') }
$steps += ,@('run','build')
$steps += ,@('test')
foreach ($step in $steps) {
  & npm.cmd @step
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if ($env:GASTROFLOW_TEST_DATABASE_URL) {
  foreach ($file in 'isolation.sql','operacao.sql','acessos_privados.sql','financeiro_plataforma.sql','gestao_contas_plataforma.sql','cardapio_qr.sql') {
    & psql $env:GASTROFLOW_TEST_DATABASE_URL -X -v ON_ERROR_STOP=1 -f (Join-Path 'supabase/tests' $file)
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
} else {
  Write-Host 'Testes PostgreSQL aguardam GASTROFLOW_TEST_DATABASE_URL.'
}

