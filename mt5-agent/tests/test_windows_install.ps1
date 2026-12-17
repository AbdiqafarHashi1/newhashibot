# Offline contract checks. Run on Windows; no pip, MT5, cloud or actual task changes.
$ErrorActionPreference='Stop'
$package=Split-Path -Parent $PSScriptRoot
foreach ($file in Get-ChildItem -LiteralPath $package -Filter '*.ps1') {
 $tokens=$null;$parseErrors=$null
 [Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$tokens,[ref]$parseErrors) | Out-Null
 if ($parseErrors.Count) {throw ('PowerShell syntax failed in '+$file.Name+': '+($parseErrors.Message -join '; '))}
}
. (Join-Path $package 'windows_agent.ps1')
function Assert-That([bool]$Condition,[string]$Message) {if (-not $Condition) {throw $Message}}
$temporary=Join-Path ([IO.Path]::GetTempPath()) ('hashibot install test '+[guid]::NewGuid().ToString())
$previousToken=$env:MT5_BRIDGE_TOKEN;$previousService=$env:SUPABASE_SERVICE_ROLE_KEY;$previousFile=$env:MT5_ENV_FILE
try {
 New-Item -ItemType Directory -Path $temporary | Out-Null
 $envFile=Join-Path $temporary '.env'
 $identity='00000000-0000-4000-8000-000000000001'
 $synthetic='hbmt5_'+('a'*64)
 $configuration=@(
  'SUPABASE_URL=https://fixture.invalid',('MT5_BRIDGE_TOKEN='+$synthetic),('BRIDGE_ID='+$identity),('MT5_WORKER_ID='+$identity),
  ('MT5_ACCOUNT_ID='+$identity),('MT5_OWNER_ID='+$identity),('MT5_CREDENTIAL_REF='+$identity),
  'MT5_EXPECTED_ENVIRONMENT=demo','MT5_BOOTSTRAP_VERSION=1','MT5_TERMINAL_PATH=','MT5_ALLOW_LIVE_EXECUTION=false'
 ) -join "`n"
 [IO.File]::WriteAllText($envFile,$configuration,[Text.UTF8Encoding]::new($false))
 Assert-AgentConfiguration -EnvPath $envFile
 $terminalDirectory=Join-Path $temporary 'Terminal #One'
 New-Item -ItemType Directory -Path $terminalDirectory | Out-Null
 $terminal=Join-Path $terminalDirectory 'terminal64.exe';[IO.File]::WriteAllText($terminal,'offline fixture only')
 Set-AgentTerminalPath -EnvPath $envFile -TerminalPath $terminal
 Assert-That ((Get-AgentSetting -EnvPath $envFile -Name 'MT5_TERMINAL_PATH') -ceq $terminal.Replace('\','/')) 'Terminal selection was not safely persisted.'
 Assert-That ((Get-AgentSetting -EnvPath $envFile -Name 'MT5_BRIDGE_TOKEN') -ceq $synthetic) 'Terminal selection altered the scoped credential.'
 Assert-That (-not (Test-Path ($envFile+'.pending'))) 'A temporary credential copy remained.'
 Assert-That ((Get-Acl -LiteralPath $envFile).AreAccessRulesProtected) 'The private file retained inherited read access.'
 $rejected=$false;try {Set-AgentLiveExecution -EnvPath $envFile -Allow} catch {$rejected=$true}
 Assert-That $rejected 'A Demo package accepted local live execution.'
 [IO.File]::WriteAllText($envFile,([IO.File]::ReadAllText($envFile).Replace('MT5_EXPECTED_ENVIRONMENT=demo','MT5_EXPECTED_ENVIRONMENT=live')),[Text.UTF8Encoding]::new($false))
 $script:livePrompts=0
 function Read-Host {param($Prompt);$script:livePrompts++;return ''}
 Confirm-AgentLiveExecution -EnvPath $envFile
 Assert-That ($script:livePrompts -eq 1 -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_ALLOW_LIVE_EXECUTION') -eq 'false') 'An unanswered live confirmation enabled trading.'
 Set-AgentLiveExecution -EnvPath $envFile -Allow
 Confirm-AgentLiveExecution -EnvPath $envFile
 Assert-That ($script:livePrompts -eq 1 -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_ALLOW_LIVE_EXECUTION') -eq 'true') 'An existing explicit choice was silently changed.'
 Set-AgentLiveExecution -EnvPath $envFile
 [IO.File]::AppendAllText($envFile,"`nMT5_DATA_ONLY=true`n")
 $rejected=$false;try {Set-AgentLiveExecution -EnvPath $envFile -Allow} catch {$rejected=$true}
 Assert-That ($rejected -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_ALLOW_LIVE_EXECUTION') -eq 'false') 'A scanner-feed package accepted live execution.'
 Assert-That ((Get-AgentSetting -EnvPath $envFile -Name 'MT5_BRIDGE_TOKEN') -ceq $synthetic) 'Local permission changes altered the scoped credential.'
 $env:MT5_BRIDGE_TOKEN='prior-package';$env:SUPABASE_SERVICE_ROLE_KEY='prior-global';$env:MT5_ENV_FILE='prior-file'
 $caught=$false
 try {Invoke-AgentEnvironment -EnvPath $envFile -Action {
  Assert-That (-not $env:MT5_BRIDGE_TOKEN -and -not $env:SUPABASE_SERVICE_ROLE_KEY) 'A prior process credential leaked into the package.'
  Assert-That ($env:MT5_ENV_FILE -ceq $envFile) 'The wrong account package was selected.'
  throw 'expected offline probe'
 }} catch {$caught=$_.Exception.Message -eq 'expected offline probe'}
 Assert-That $caught 'The environment probe did not run.'
 Assert-That ($env:MT5_BRIDGE_TOKEN -ceq 'prior-package' -and $env:SUPABASE_SERVICE_ROLE_KEY -ceq 'prior-global' -and $env:MT5_ENV_FILE -ceq 'prior-file') 'Process values were not restored after a failure.'
 [IO.File]::AppendAllText($envFile,"`nSUPABASE_SERVICE_ROLE_KEY=forbidden-fixture")
 $rejected=$false;try {Assert-AgentConfiguration -EnvPath $envFile} catch {$rejected=$true}
 Assert-That $rejected 'A service-role field was accepted in the private package.'
 [IO.File]::WriteAllText($envFile,$configuration,[Text.UTF8Encoding]::new($false))

 # Exercise the startup scripts against in-memory ScheduledTasks mocks.
 foreach ($name in @('windows_agent.ps1','install_service.ps1','uninstall_service.ps1')) {Copy-Item -LiteralPath (Join-Path $package $name) -Destination $temporary}
 [IO.File]::WriteAllText((Join-Path $temporary 'run.ps1'),'param([switch]$CheckOnly); if(-not $CheckOnly){throw "Unexpected worker start"}; $global:LASTEXITCODE=0')
 $script:task=$null;$script:started=0;$script:disabled=0;$script:removed=0;$script:stopped=0;$script:principal=$null
 function Get-ScheduledTask {param($TaskName,$ErrorAction);return $script:task}
 function New-ScheduledTaskAction {param($Execute,$Argument,$WorkingDirectory);return [pscustomobject]@{Execute=$Execute;Arguments=$Argument;WorkingDirectory=$WorkingDirectory}}
 function New-ScheduledTaskTrigger {param([switch]$AtLogOn,$User);return [pscustomobject]@{AtLogOn=$AtLogOn;User=$User}}
 function New-ScheduledTaskPrincipal {param($UserId,$LogonType,$RunLevel);return [pscustomobject]@{UserId=$UserId;LogonType=$LogonType;RunLevel=$RunLevel}}
 function New-ScheduledTaskSettingsSet {param($MultipleInstances,$ExecutionTimeLimit,$RestartCount,$RestartInterval,[switch]$StartWhenAvailable);return [pscustomobject]@{MultipleInstances=$MultipleInstances}}
 function Register-ScheduledTask {param($TaskName,$Action,$Trigger,$Principal,$Settings,$Description,[switch]$Force);$script:principal=$Principal;$script:task=[pscustomobject]@{TaskName=$TaskName;Actions=@($Action);State='Ready'}}
 function Disable-ScheduledTask {param($TaskName);$script:disabled++;$script:task.State='Disabled'}
 function Enable-ScheduledTask {param($TaskName);$script:task.State='Ready'}
 function Start-ScheduledTask {param($TaskName);$script:started++;$script:task.State='Running'}
 function Stop-ScheduledTask {param($TaskName);$script:stopped++;$script:task.State='Ready'}
 function Unregister-ScheduledTask {param($TaskName,[switch]$Confirm);$script:removed++;$script:task=$null}
 & (Join-Path $temporary 'install_service.ps1')
 Assert-That ($script:disabled -eq 1 -and $script:started -eq 0) 'Registration automatically started the worker.'
 Assert-That ($script:principal.LogonType -eq 'Interactive' -and $script:principal.RunLevel -eq 'Limited') 'The task did not retain the ordinary signed-in user session.'
 Assert-That (-not $script:task.Actions[0].Arguments.Contains($synthetic)) 'A credential reached process arguments.'
 Assert-That ($script:task.TaskName -eq ('HashiBot-MT5-'+$identity)) 'The task name was not bound to this bridge.'
 & (Join-Path $temporary 'install_service.ps1') -Start
 Assert-That ($script:started -eq 1) 'Explicit startup did not start exactly one scoped task.'
 & (Join-Path $temporary 'uninstall_service.ps1') -Stop
 Assert-That ($script:stopped -eq 1 -and $script:removed -eq 1 -and (Test-Path $envFile)) 'Removal exceeded its task scope or deleted private configuration.'
 Write-Host 'Windows installation contract checks passed. No provider, cloud, pip or real scheduler action ran.'
} finally {
 [Environment]::SetEnvironmentVariable('MT5_BRIDGE_TOKEN',$previousToken,'Process')
 [Environment]::SetEnvironmentVariable('SUPABASE_SERVICE_ROLE_KEY',$previousService,'Process')
 [Environment]::SetEnvironmentVariable('MT5_ENV_FILE',$previousFile,'Process')
 if (Test-Path -LiteralPath $temporary) {Remove-Item -LiteralPath $temporary -Recurse -Force}
}
