[CmdletBinding()]
param([string]$TerminalPath,[string]$TerminalDataPath,[switch]$AllowLiveExecution)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows_agent.ps1')
$paths=Get-AgentPaths -Root $PSScriptRoot
try {
 if ($env:OS -ne 'Windows_NT') {throw 'The MT5 terminal agent requires Windows.'}
 Assert-AgentConfiguration -EnvPath $paths.Env
 Protect-AgentSecretFile -Path $paths.Env
 Select-AgentTerminal -EnvPath $paths.Env -TerminalPath $TerminalPath
 Confirm-AgentLiveExecution -EnvPath $paths.Env -AllowLiveExecution:$AllowLiveExecution
 if (-not (Test-Path -LiteralPath $paths.Python)) {
  $selected=$null
  foreach ($candidate in @(@{Command='py';Args=@('-3.11')},@{Command='py';Args=@('-3')},@{Command='python';Args=@()})) {
   $command=Get-Command $candidate.Command -ErrorAction SilentlyContinue
   if (-not $command) {continue}
   $arguments=@($candidate.Args)+@('-c','import struct,sys;sys.exit(0 if sys.version_info >= (3,10) and struct.calcsize("P")==8 else 1)')
   try {
    & $command.Source @arguments 2>$null
    if ($LASTEXITCODE -eq 0) {$selected=@{Command=$command.Source;Args=$candidate.Args};break}
   } catch {continue}
  }
  if (-not $selected) {throw 'Install 64-bit Python 3.10 or newer from python.org (3.11 is a suitable choice), then run install.cmd again. Include the Python launcher.'}
  Write-Host 'Creating this account package''s Python environment...'
  $arguments=@($selected.Args)+@('-m','venv',(Join-Path $PSScriptRoot 'venv'))
  & $selected.Command @arguments
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $paths.Python)) {throw 'The Python environment could not be created.'}
 }
 Write-Host 'Installing the agent dependencies from requirements.txt...'
 & $paths.Python -m pip install --disable-pip-version-check -r $paths.Requirements
 if ($LASTEXITCODE -ne 0) {throw 'Dependency installation failed. Check internet access and Python version, then run install.cmd again.'}
 & (Join-Path $PSScriptRoot 'run.ps1') -CheckOnly
 if ($LASTEXITCODE -ne 0) {throw 'The local configuration check did not pass.'}
 Install-AgentCalendar -Root $PSScriptRoot -EnvPath $paths.Env -Python $paths.Python -TerminalDataPath $TerminalDataPath
 Write-Host 'Installation complete. New entries remain paused in HashiBot.' -ForegroundColor Green
 Write-Host 'Complete any calendar chart step shown above in the correct MT5 terminal, then double-click start.cmd to connect this agent.'
 Write-Host 'Installation did not start a worker or startup task.'
} catch {Write-Error $_.Exception.Message;exit 1}
