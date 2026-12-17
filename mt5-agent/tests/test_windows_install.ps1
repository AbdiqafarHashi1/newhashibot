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
$previousToken=$env:MT5_BRIDGE_TOKEN;$previousService=$env:SUPABASE_SERVICE_ROLE_KEY;$previousFile=$env:MT5_ENV_FILE;$previousCalendar=$env:MT5_NEWS_CONTEXT_PATH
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
 # Exercise the real PowerShell adapter; Python's filesystem/compiler contract
 # has its own tests. No actual MetaEditor or terminal process is invoked here.
 Copy-Item -LiteralPath (Join-Path $package 'calendar_setup.py') -Destination $temporary
 $calendarData=Join-Path $temporary 'Selected terminal data'
 New-Item -ItemType Directory -Path $calendarData | Out-Null
 $calendarState=[pscustomobject]@{Calls=0;Fail=$false;Data=$calendarData;Terminal=$terminal.Replace('\','/');Token=$synthetic}
 Set-Item -Path Function:Invoke-CalendarFixture -Value ({
  $arguments=@($args);$calendarState.Calls++
  if ($arguments -contains $calendarState.Token -or -not ($arguments -contains $calendarState.Terminal)) {throw 'The compiler adapter exposed a token or selected a different terminal.'}
  if ($calendarState.Fail) {$global:LASTEXITCODE=1;return (@{error='synthetic compile failed'} | ConvertTo-Json -Compress)}
  $global:LASTEXITCODE=0
  if ($arguments -contains '--discover') {return (@{candidates=@($calendarState.Data)} | ConvertTo-Json -Compress)}
  if (-not ($arguments -contains '--data-path') -or -not ($arguments -contains $calendarState.Data) -or $arguments -contains '--portable') {throw 'The selected normal data directory was not preserved.'}
  return (@{terminal_data_path=$calendarState.Data;expert_name='HashiBot\Calendar_fixture\HashiCalendar';already_prepared=$false} | ConvertTo-Json -Compress)
 }.GetNewClosure())
 Install-AgentCalendar -Root $temporary -EnvPath $envFile -Python 'Invoke-CalendarFixture'
 Assert-That ($calendarState.Calls -eq 2 -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_NEWS_CONTEXT_PATH') -ceq 'AUTO') 'Automatic calendar discovery was not configured.'
 Assert-That ((Get-AgentSetting -EnvPath $envFile -Name 'MT5_TERMINAL_DATA_PATH') -ceq $calendarData.Replace('\','/')) 'The actual terminal data directory was not saved.'
 Assert-That ((Get-AgentSetting -EnvPath $envFile -Name 'MT5_BRIDGE_TOKEN') -ceq $synthetic) 'Calendar preparation changed the account token.'
 $savedCalendarConfiguration=[IO.File]::ReadAllText($envFile)
 $calendarState.Fail=$true;$rejected=$false
 try {Install-AgentCalendar -Root $temporary -EnvPath $envFile -Python 'Invoke-CalendarFixture'} catch {$rejected=$_.Exception.Message -eq 'synthetic compile failed'}
 Assert-That ($rejected -and [IO.File]::ReadAllText($envFile) -ceq $savedCalendarConfiguration) 'A failed compilation changed the saved connection or claimed success.'
 $calendarState.Fail=$false;$callsBefore=$calendarState.Calls
 [IO.File]::AppendAllText($envFile,"`nMT5_DATA_ONLY=true`n")
 Install-AgentCalendar -Root $temporary -EnvPath $envFile -Python 'Invoke-CalendarFixture'
 Assert-That ($calendarState.Calls -eq $callsBefore) 'A scanner-feed installation required calendar compilation.'
 [IO.File]::WriteAllText($envFile,$savedCalendarConfiguration,[Text.UTF8Encoding]::new($false))
 $rejected=$false;try {Set-AgentLiveExecution -EnvPath $envFile -Allow} catch {$rejected=$true}
 Assert-That $rejected 'A Demo package accepted local live execution.'
 [IO.File]::WriteAllText($envFile,([IO.File]::ReadAllText($envFile).Replace('MT5_EXPECTED_ENVIRONMENT=demo','MT5_EXPECTED_ENVIRONMENT=live')),[Text.UTF8Encoding]::new($false))
 $promptState=[pscustomobject]@{Count=0}
 Set-Item -Path Function:Read-Host -Value ({param($Prompt);$promptState.Count++;return ''}.GetNewClosure())
 Confirm-AgentLiveExecution -EnvPath $envFile
 Assert-That ($promptState.Count -eq 1 -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_ALLOW_LIVE_EXECUTION') -eq 'false') 'An unanswered live confirmation enabled trading.'
 Set-AgentLiveExecution -EnvPath $envFile -Allow
 Confirm-AgentLiveExecution -EnvPath $envFile
 Assert-That ($promptState.Count -eq 1 -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_ALLOW_LIVE_EXECUTION') -eq 'true') 'An existing explicit choice was silently changed.'
 Set-AgentLiveExecution -EnvPath $envFile
 [IO.File]::AppendAllText($envFile,"`nMT5_DATA_ONLY=true`n")
 $rejected=$false;try {Set-AgentLiveExecution -EnvPath $envFile -Allow} catch {$rejected=$true}
 Assert-That ($rejected -and (Get-AgentSetting -EnvPath $envFile -Name 'MT5_ALLOW_LIVE_EXECUTION') -eq 'false') 'A scanner-feed package accepted live execution.'
 Assert-That ((Get-AgentSetting -EnvPath $envFile -Name 'MT5_BRIDGE_TOKEN') -ceq $synthetic) 'Local permission changes altered the scoped credential.'
 $env:MT5_BRIDGE_TOKEN='prior-package';$env:SUPABASE_SERVICE_ROLE_KEY='prior-global';$env:MT5_ENV_FILE='prior-file';$env:MT5_NEWS_CONTEXT_PATH='prior-calendar'
 $caught=$false
 try {Invoke-AgentEnvironment -EnvPath $envFile -Action {
  Assert-That (-not $env:MT5_BRIDGE_TOKEN -and -not $env:SUPABASE_SERVICE_ROLE_KEY) 'A prior process credential leaked into the package.'
  Assert-That (-not $env:MT5_NEWS_CONTEXT_PATH) 'A previous account calendar path leaked into this package.'
  Assert-That ($env:MT5_ENV_FILE -ceq $envFile) 'The wrong account package was selected.'
  throw 'expected offline probe'
 }} catch {$caught=$_.Exception.Message -eq 'expected offline probe'}
 Assert-That $caught 'The environment probe did not run.'
 Assert-That ($env:MT5_BRIDGE_TOKEN -ceq 'prior-package' -and $env:SUPABASE_SERVICE_ROLE_KEY -ceq 'prior-global' -and $env:MT5_ENV_FILE -ceq 'prior-file') 'Process values were not restored after a failure.'
 Assert-That ($env:MT5_NEWS_CONTEXT_PATH -ceq 'prior-calendar') 'The previous process calendar setting was not restored.'
 [IO.File]::AppendAllText($envFile,"`nSUPABASE_SERVICE_ROLE_KEY=forbidden-fixture")
 $rejected=$false;try {Assert-AgentConfiguration -EnvPath $envFile} catch {$rejected=$true}
 Assert-That $rejected 'A service-role field was accepted in the private package.'
 [IO.File]::WriteAllText($envFile,$configuration,[Text.UTF8Encoding]::new($false))

 # Exercise the startup scripts against in-memory ScheduledTasks mocks.
 foreach ($name in @('windows_agent.ps1','install_service.ps1','uninstall_service.ps1')) {Copy-Item -LiteralPath (Join-Path $package $name) -Destination $temporary}
 [IO.File]::WriteAllText((Join-Path $temporary 'run.ps1'),'param([switch]$CheckOnly); if(-not $CheckOnly){throw "Unexpected worker start"}; $global:LASTEXITCODE=0')
 # Bind every mock to the same captured object. A mock's $script: scope would
 # otherwise resolve to the separately invoked installer under PowerShell 5.1.
 $schedulerState=[pscustomobject]@{Task=$null;Started=0;Disabled=0;Removed=0;Stopped=0;Principal=$null;ExpectedName=('HashiBot-MT5-'+$identity)}
 $schedulerMocks=@{
  'Get-ScheduledTask'={param($TaskName,$ErrorAction);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task lookup'};return $schedulerState.Task}
  'New-ScheduledTaskAction'={param($Execute,$Argument,$WorkingDirectory);return [pscustomobject]@{Execute=$Execute;Arguments=$Argument;WorkingDirectory=$WorkingDirectory}}
  'New-ScheduledTaskTrigger'={param([switch]$AtLogOn,$User);return [pscustomobject]@{AtLogOn=$AtLogOn;User=$User}}
  'New-ScheduledTaskPrincipal'={param($UserId,$LogonType,$RunLevel);return [pscustomobject]@{UserId=$UserId;LogonType=$LogonType;RunLevel=$RunLevel}}
  'New-ScheduledTaskSettingsSet'={param($MultipleInstances,$ExecutionTimeLimit,$RestartCount,$RestartInterval,[switch]$StartWhenAvailable);return [pscustomobject]@{MultipleInstances=$MultipleInstances}}
  'Register-ScheduledTask'={param($TaskName,$Action,$Trigger,$Principal,$Settings,$Description,[switch]$Force);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task registration'};$schedulerState.Principal=$Principal;$schedulerState.Task=[pscustomobject]@{TaskName=$TaskName;Actions=@($Action);State='Ready'}}
  'Disable-ScheduledTask'={param($TaskName);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task disable'};$schedulerState.Disabled++;$schedulerState.Task.State='Disabled'}
  'Enable-ScheduledTask'={param($TaskName);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task enable'};$schedulerState.Task.State='Ready'}
  'Start-ScheduledTask'={param($TaskName);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task start'};$schedulerState.Started++;$schedulerState.Task.State='Running'}
  'Stop-ScheduledTask'={param($TaskName);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task stop'};$schedulerState.Stopped++;$schedulerState.Task.State='Ready'}
  'Unregister-ScheduledTask'={param($TaskName,[switch]$Confirm);if($TaskName -cne $schedulerState.ExpectedName){throw 'Unexpected task removal'};$schedulerState.Removed++;$schedulerState.Task=$null}
 }
 foreach ($name in $schedulerMocks.Keys) {
  Set-Item -Path ('Function:'+$name) -Value ($schedulerMocks[$name].GetNewClosure())
  Assert-That ((Get-Command $name).CommandType -eq 'Function') ('Scheduler command was not mocked: '+$name)
 }
 & (Join-Path $temporary 'install_service.ps1')
 Assert-That ($schedulerState.Disabled -eq 1 -and $schedulerState.Started -eq 0) 'Registration automatically started the worker.'
 Assert-That ($schedulerState.Principal.LogonType -eq 'Interactive' -and $schedulerState.Principal.RunLevel -eq 'Limited') 'The task did not retain the ordinary signed-in user session.'
 Assert-That (-not $schedulerState.Task.Actions[0].Arguments.Contains($synthetic)) 'A credential reached process arguments.'
 Assert-That ($schedulerState.Task.TaskName -eq ('HashiBot-MT5-'+$identity)) 'The task name was not bound to this bridge.'
 & (Join-Path $temporary 'install_service.ps1') -Start
 Assert-That ($schedulerState.Started -eq 1) 'Explicit startup did not start exactly one scoped task.'
 & (Join-Path $temporary 'uninstall_service.ps1') -Stop
 Assert-That ($schedulerState.Stopped -eq 1 -and $schedulerState.Removed -eq 1 -and (Test-Path $envFile)) 'Removal exceeded its task scope or deleted private configuration.'
 Write-Host 'Windows installation contract checks passed. No provider, cloud, pip or real scheduler action ran.'
} finally {
 [Environment]::SetEnvironmentVariable('MT5_BRIDGE_TOKEN',$previousToken,'Process')
 [Environment]::SetEnvironmentVariable('SUPABASE_SERVICE_ROLE_KEY',$previousService,'Process')
 [Environment]::SetEnvironmentVariable('MT5_ENV_FILE',$previousFile,'Process')
 [Environment]::SetEnvironmentVariable('MT5_NEWS_CONTEXT_PATH',$previousCalendar,'Process')
 if (Test-Path -LiteralPath $temporary) {Remove-Item -LiteralPath $temporary -Recurse -Force}
}
