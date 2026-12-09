param(
  [Parameter(Mandatory=$true)][ipaddress]$IpCaixa,
  [Parameter(Mandatory=$true)][string]$NomeDns,
  [Parameter(Mandatory=$true)][string]$CertificadoPfx,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9]+(-[a-z0-9]+)*$')][string]$Restaurante
)
$ErrorActionPreference='Stop'
$app=Join-Path $PSScriptRoot 'FoodLive.exe'
$certificate=(Resolve-Path -LiteralPath $CertificadoPfx).Path
if (!(Test-Path -LiteralPath $app -PathType Leaf)) { throw 'Extraia todos os arquivos do ZIP na mesma pasta.' }
$addresses=@([Net.Dns]::GetHostAddresses($NomeDns) | ForEach-Object IPAddressToString)
if ($addresses -notcontains $IpCaixa.IPAddressToString) { throw 'O nome DNS precisa apontar para o IP privado deste caixa.' }
& $app --lan --ip $IpCaixa.IPAddressToString --host $NomeDns --pfx $certificate --restaurante $Restaurante
if ($LASTEXITCODE -ne 0) { throw 'O FoodLive não conseguiu iniciar. Confira a mensagem acima.' }
