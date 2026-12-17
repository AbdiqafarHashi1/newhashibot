# Compatibility filename: a current-user login task, never a Windows service.
[CmdletBinding()]
param([switch]$Start)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows_agent.ps1')
$paths=Get-AgentPaths -Root $PSScriptRoot
try {
 & (Join-Path $PSScriptRoot 'run.ps1') -CheckOnly
 if ($LASTEXITCODE -ne 0) {throw 'Local preflight failed. The startup task was not changed.'}
 $taskName=Get-AgentTaskName -EnvPath $paths.Env
 $existing=Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
 $arguments='-NoLogo -NoProfile -ExecutionPolicy Bypass -File "'+$paths.Run+'"'
 if ($existing -and (@($existing.Actions).Count -ne 1 -or $existing.Actions[0].Arguments -cne $arguments)) {throw 'A task with this bridge identity points to another folder. Use that package or remove its task deliberately before replacing it.'}
 if ($existing -and $existing.State -eq 'Running') {throw 'This agent task is already running. Stop it before changing startup registration.'}
 $user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
 $powershell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
 $action=New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $paths.Root
 $trigger=New-ScheduledTaskTrigger -AtLogOn -User $user
 $principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
 $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
 Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Account-bound HashiBot MT5 agent in the signed-in terminal user session.' -Force | Out-Null
 if ($Start) {
  Enable-ScheduledTask -TaskName $taskName | Out-Null
  Start-ScheduledTask -TaskName $taskName
  Write-Host 'The account agent task was started and will run when this Windows user signs in. Check its heartbeat in HashiBot.'
 } else {
  Disable-ScheduledTask -TaskName $taskName | Out-Null
  Write-Host 'Startup task registered disabled. To explicitly start it and enable login startup, run .\install_service.ps1 -Start.'
 }
 Write-Host 'This uses your signed-in Windows session. It does not enable new trading entries in HashiBot.'
} catch {Write-Error $_.Exception.Message;exit 1}
