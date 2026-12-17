# Removes only this package's current-user task. Account files are preserved.
[CmdletBinding()]
param([switch]$Stop)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'windows_agent.ps1')
$paths=Get-AgentPaths -Root $PSScriptRoot
try {
 Assert-AgentConfiguration -EnvPath $paths.Env
 $taskName=Get-AgentTaskName -EnvPath $paths.Env
 $task=Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
 if (-not $task) {Write-Host 'No startup task exists for this package.';exit 0}
 $arguments='-NoLogo -NoProfile -ExecutionPolicy Bypass -File "'+$paths.Run+'"'
 if (@($task.Actions).Count -ne 1 -or $task.Actions[0].Arguments -cne $arguments) {throw 'The task points to another package. It was not changed.'}
 if ($task.State -eq 'Running' -and -not $Stop) {throw 'The agent is running. Keep protection available for open positions. After arranging account handover, use -Stop to explicitly stop and remove this task.'}
 if ($task.State -eq 'Running') {Stop-ScheduledTask -TaskName $taskName}
 Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
 Write-Host 'Removed this package''s startup task. Private configuration, runtime journal and other tasks were preserved.'
} catch {Write-Error $_.Exception.Message;exit 1}
