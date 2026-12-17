[CmdletBinding()]
param([switch]$CheckOnly)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows_agent.ps1')
$paths=Get-AgentPaths -Root $PSScriptRoot
try {
 if ($env:OS -ne 'Windows_NT') {throw 'The MT5 terminal agent requires Windows.'}
 if (-not (Test-Path -LiteralPath $paths.Python -PathType Leaf)) {throw 'Run install.cmd once before starting the agent.'}
 Assert-AgentConfiguration -EnvPath $paths.Env
 Protect-AgentSecretFile -Path $paths.Env
 Push-Location -LiteralPath $paths.Root
 try {
  Invoke-AgentEnvironment -EnvPath $paths.Env -Action {
   if ($CheckOnly) {& $paths.Python -c 'import struct,sys;from config import Config;assert sys.version_info >= (3,10) and struct.calcsize("P")==8,"64-bit Python 3.10 or newer is required";Config.validate(check_paths=True);import MetaTrader5;print("Local package and terminal path checked. No connection or trade was attempted.")'}
   else {& $paths.Python $paths.Main}
   if ($LASTEXITCODE -ne 0) {throw 'The agent stopped with an error. Review its safe log and account status in HashiBot.'}
  }
 } finally {Pop-Location}
} catch {Write-Error $_.Exception.Message;exit 1}
