param([ValidateSet('homologacao','production')][string]$Mode='homologacao')

$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $compiler)) {
  $compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319/csc.exe'
}
if (!(Test-Path -LiteralPath $compiler)) { throw 'Compilador do .NET Framework indisponível.' }
$envFile=".env.$Mode.local"
if (!(Test-Path -LiteralPath $envFile)) { throw "Configure o projeto Supabase e a chave pública em $envFile antes de empacotar." }

$tempRoot=(Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
$stage=Join-Path $tempRoot ('foodlive-package-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
  $package=Join-Path $stage 'FoodLive'
  $app=Join-Path $package 'app'
  & npm.cmd run build -- --mode $Mode --outDir $app
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o frontend.' }
  & $compiler /nologo /optimize+ /platform:anycpu "/out:$(Join-Path $package 'FoodLive.exe')" (Join-Path (Get-Location) 'scripts\portable\FoodLive.cs')
  if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o iniciador do Windows.' }
  Copy-Item -LiteralPath @('scripts/portable/LEIA-ME.txt','scripts/portable/Iniciar-RedeLocal.ps1') -Destination $package
  Set-Content -LiteralPath (Join-Path $package 'AMBIENTE.txt') -Value $Mode -Encoding ASCII
  New-Item -ItemType Directory -Path 'entrega' -Force | Out-Null
  $target=Join-Path (Get-Location) "entrega/FoodLive-Instalacao-$Mode.zip"
  Compress-Archive -LiteralPath $package -DestinationPath $target -Force
  Write-Host "Pacote criado em $target"
} finally {
  $resolved=(Resolve-Path -LiteralPath $stage).Path
  if ((Split-Path -Parent $resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -match '^foodlive-package-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
