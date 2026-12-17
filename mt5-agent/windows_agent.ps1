# Installation helpers: no cloud/account calls and no credential output.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:AgentConfigurationKeys = @(
 'SUPABASE_URL','MT5_BRIDGE_TOKEN','BRIDGE_ID','MT5_WORKER_ID','MT5_ACCOUNT_ID','MT5_OWNER_ID','MT5_CREDENTIAL_REF',
 'HASHIBOT_EXECUTION_ACCOUNT_ID','HASHIBOT_PAIRING_CODE','HASHIBOT_PAIRING_EXPIRES_AT','MT5_EXPECTED_ENVIRONMENT','MT5_BOOTSTRAP_VERSION',
 'MT5_TERMINAL_PATH','MT5_TERMINAL_DATA_PATH','MT5_NEWS_CONTEXT_PATH','MT5_PORTABLE','MT5_DATA_ONLY','MT5_MARKET_DATA_FEED_ID','MT5_ALLOW_LIVE_EXECUTION',
 'HASHIBOT_GOLD_TURBO_ENABLED','ALLOW_OFFLINE_TEST_MODE','POLL_INTERVAL_SECONDS','IDLE_POLL_MAX_INTERVAL_SECONDS','PROTECTION_INTERVAL_SECONDS',
 'HEARTBEAT_INTERVAL_SECONDS','STATE_SYNC_INTERVAL_SECONDS','STATE_SYNC_MAX_INTERVAL_SECONDS','SYMBOL_SYNC_INTERVAL_SECONDS',
 'MARKET_DATA_INTERVAL_SECONDS','MT5_RUNTIME_DIR','LOG_LEVEL'
)
function Get-AgentPaths {
 param([string]$Root = $PSScriptRoot)
 return @{Root=[IO.Path]::GetFullPath($Root);Env=Join-Path $Root '.env';Python=Join-Path $Root 'venv\Scripts\python.exe';Main=Join-Path $Root 'main.py';Run=Join-Path $Root 'run.ps1';Requirements=Join-Path $Root 'requirements.txt'}
}
function Get-AgentSetting {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[Parameter(Mandatory=$true)][string]$Name)
 if ($script:AgentConfigurationKeys -notcontains $Name) {throw 'Unsupported configuration field.'}
 foreach ($line in [IO.File]::ReadAllLines($EnvPath)) {
  if ($line -match ('^\s*'+[regex]::Escape($Name)+'\s*=(.*)$')) {
   $value=$Matches[1].Trim()
   if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {$value=$value.Substring(1,$value.Length-2)}
   return $value
  }
 }
 return ''
}
function Assert-AgentConfiguration {
 param([Parameter(Mandatory=$true)][string]$EnvPath)
 if (-not (Test-Path -LiteralPath $EnvPath -PathType Leaf)) {throw 'The private .env is missing. Extract the complete downloaded HashiBot package. Do not copy .env.example.'}
 $seen=@{}
 foreach ($line in [IO.File]::ReadAllLines($EnvPath)) {
  if ($line -match '^\s*(#.*)?$') {continue}
  if ($line -notmatch '^\s*([A-Z][A-Z0-9_]*)\s*=') {throw 'The downloaded configuration is invalid. Download a fresh package.'}
  $key=$Matches[1]
  if ($script:AgentConfigurationKeys -notcontains $key -or $seen.ContainsKey($key)) {throw 'The configuration has an unsupported or duplicate field. Download a fresh package.'}
  $seen[$key]=$true
 }
 foreach ($key in @('SUPABASE_URL','MT5_BRIDGE_TOKEN','BRIDGE_ID','MT5_ACCOUNT_ID','MT5_OWNER_ID','MT5_CREDENTIAL_REF','MT5_EXPECTED_ENVIRONMENT')) {
  if (-not $seen.ContainsKey($key) -or -not (Get-AgentSetting -EnvPath $EnvPath -Name $key)) {throw 'The private account configuration is incomplete. Download a fresh package from HashiBot.'}
 }
}
function Protect-AgentSecretFile {
 param([Parameter(Mandatory=$true)][string]$Path)
 $acl=[Security.AccessControl.FileSecurity]::new()
 $acl.SetAccessRuleProtection($true,$false)
 $current=[Security.Principal.WindowsIdentity]::GetCurrent().User
 foreach ($identity in @($current,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'),[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))) {
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','Allow'))
 }
 Set-Acl -LiteralPath $Path -AclObject $acl
}
function Set-AgentTerminalPath {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[Parameter(Mandatory=$true)][string]$TerminalPath)
 if ($TerminalPath.IndexOfAny([char[]]@([char]0,[char]10,[char]13,[char]34)) -ge 0) {throw 'The terminal path is invalid.'}
 $full=[IO.Path]::GetFullPath($TerminalPath)
 if (-not (Test-Path -LiteralPath $full -PathType Leaf) -or [IO.Path]::GetFileName($full) -ine 'terminal64.exe') {throw 'Choose the installed MetaTrader 5 terminal64.exe file.'}
 Set-AgentLocalSetting -EnvPath $EnvPath -Name 'MT5_TERMINAL_PATH' -Value ('"'+$full.Replace('\','/')+'"')
}
function Set-AgentLocalSetting {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[Parameter(Mandatory=$true)][ValidateSet('MT5_TERMINAL_PATH','MT5_TERMINAL_DATA_PATH','MT5_NEWS_CONTEXT_PATH','MT5_PORTABLE','MT5_ALLOW_LIVE_EXECUTION')][string]$Name,[Parameter(Mandatory=$true)][string]$Value)
 if ($Value.IndexOfAny([char[]]@([char]0,[char]10,[char]13)) -ge 0) {throw 'The local setting is invalid.'}
 $replacement=$Name+'='+$Value
 $lines=[Collections.Generic.List[string]]::new();$found=$false
 foreach ($line in [IO.File]::ReadAllLines($EnvPath)) {
  if ($line -match ('^\s*'+[regex]::Escape($Name)+'\s*=')) {if (-not $found) {$lines.Add($replacement);$found=$true}}
  else {$lines.Add($line)}
 }
 if (-not $found) {$lines.Add($replacement)}
 $temporary=$EnvPath+'.pending'
 try {
  [IO.File]::WriteAllText($temporary,'');Protect-AgentSecretFile -Path $temporary
  [IO.File]::WriteAllLines($temporary,$lines,[Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temporary -Destination $EnvPath -Force;Protect-AgentSecretFile -Path $EnvPath
 } finally {if (Test-Path -LiteralPath $temporary) {Remove-Item -LiteralPath $temporary -Force}}
}
function Set-AgentLiveExecution {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[switch]$Allow)
 $environment=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_EXPECTED_ENVIRONMENT'
 $dataOnly=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_DATA_ONLY'
 if ($Allow -and ($environment -cne 'live' -or $dataOnly.ToLowerInvariant() -in @('1','true','yes'))) {throw 'Local live execution can be enabled only for a downloaded Live execution account.'}
 Set-AgentLocalSetting -EnvPath $EnvPath -Name 'MT5_ALLOW_LIVE_EXECUTION' -Value ([string][bool]$Allow).ToLowerInvariant()
}
function Confirm-AgentLiveExecution {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[switch]$AllowLiveExecution)
 $environment=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_EXPECTED_ENVIRONMENT'
 $dataOnly=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_DATA_ONLY'
 if ($AllowLiveExecution) {
  Set-AgentLiveExecution -EnvPath $EnvPath -Allow
  Write-Host 'Local live execution permission enabled. HashiBot account and trade controls still decide whether entries are allowed.'
  return
 }
 if ($environment -cne 'live' -or $dataOnly.ToLowerInvariant() -in @('1','true','yes')) {return}
 if ((Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_ALLOW_LIVE_EXECUTION').ToLowerInvariant() -in @('1','true','yes')) {
  Write-Host 'The existing explicit local live execution permission is unchanged. HashiBot account controls still apply.'
  return
 }
 Write-Host 'This package is for a Live execution account. HashiBot keeps new entries paused until its separate readiness and account controls authorize them.'
 $answer=Read-Host 'Allow this local agent to execute live trades when HashiBot authorizes them? Type YES, or press Enter to keep disabled'
 if ($answer.Trim() -ceq 'YES') {Set-AgentLiveExecution -EnvPath $EnvPath -Allow}
 else {
  Set-AgentLiveExecution -EnvPath $EnvPath
  Write-Host 'Local live execution remains disabled. To choose later without editing files, rerun install.ps1 with -AllowLiveExecution.'
 }
}
function Select-AgentTerminal {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[string]$TerminalPath)
 if (-not $TerminalPath) {
  $saved=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_TERMINAL_PATH'
  if ($saved -and (Test-Path -LiteralPath $saved -PathType Leaf)) {return}
  try {
   Add-Type -AssemblyName System.Windows.Forms
   $picker=[Windows.Forms.OpenFileDialog]::new();$picker.Title='Choose the MT5 terminal for this HashiBot account'
   $picker.Filter='MetaTrader 5 terminal (terminal64.exe)|terminal64.exe';$picker.CheckFileExists=$true
   if ($picker.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {$TerminalPath=$picker.FileName}
   $picker.Dispose()
  } catch {Write-Host 'The file picker is unavailable in this session.'}
  if (-not $TerminalPath) {$TerminalPath=(Read-Host 'Full path to the installed terminal64.exe').Trim('"')}
 }
 Set-AgentTerminalPath -EnvPath $EnvPath -TerminalPath $TerminalPath
}
function Install-AgentCalendar {
 param([Parameter(Mandatory=$true)][string]$Root,[Parameter(Mandatory=$true)][string]$EnvPath,[Parameter(Mandatory=$true)][string]$Python,[string]$TerminalDataPath)
 if ((Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_DATA_ONLY').ToLowerInvariant() -in @('1','true','yes')) {return}
 $terminal=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_TERMINAL_PATH'
 $portable=(Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_PORTABLE').ToLowerInvariant() -in @('1','true','yes')
 $helper=Join-Path $Root 'calendar_setup.py'
 if (-not (Test-Path -LiteralPath $helper -PathType Leaf)) {throw 'The calendar installer is missing. Extract the complete downloaded agent package.'}
 if (-not $TerminalDataPath) {$TerminalDataPath=Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_TERMINAL_DATA_PATH'}
 if (-not $TerminalDataPath) {
  $arguments=@($helper,'--terminal',$terminal,'--discover')
  if ($portable) {$arguments+='--portable'}
  $discovery=& $Python @arguments | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0) {throw $discovery.error}
  $candidates=@($discovery.candidates)
  if ($candidates.Count -eq 1) {$TerminalDataPath=$candidates[0]}
  else {
   Write-Host 'In the selected MT5 terminal choose File > Open Data Folder, then select that same folder below.'
   try {
    Add-Type -AssemblyName System.Windows.Forms
    $picker=[Windows.Forms.FolderBrowserDialog]::new();$picker.Description='Select the data folder of this exact MT5 terminal (File > Open Data Folder)';$picker.ShowNewFolderButton=$false
    if ($picker.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {$TerminalDataPath=$picker.SelectedPath}
    $picker.Dispose()
   } catch {Write-Host 'The folder picker is unavailable in this session.'}
   if (-not $TerminalDataPath) {$TerminalDataPath=(Read-Host 'Paste this terminal''s Open Data Folder path').Trim('"')}
  }
 }
 if (-not $TerminalDataPath -or $TerminalDataPath.IndexOfAny([char[]]@([char]0,[char]10,[char]13,[char]34)) -ge 0) {throw 'Choose the selected terminal''s actual data folder, then run install.cmd again.'}
 $TerminalDataPath=[IO.Path]::GetFullPath($TerminalDataPath)
 # An explicitly selected installation folder is portable; all other folders
 # must pass the helper's exact origin.txt match before anything is written.
 $portable=$TerminalDataPath.TrimEnd('\','/') -ieq ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($terminal))).TrimEnd('\','/')
 $arguments=@($helper,'--terminal',$terminal,'--data-path',$TerminalDataPath)
 if ($portable) {$arguments+='--portable'}
 Write-Host 'Preparing the read-only calendar exporter with this terminal''s MetaEditor...'
 $prepared=& $Python @arguments | ConvertFrom-Json
 if ($LASTEXITCODE -ne 0) {throw $prepared.error}
 Set-AgentLocalSetting -EnvPath $EnvPath -Name 'MT5_TERMINAL_DATA_PATH' -Value ('"'+$prepared.terminal_data_path.Replace('\','/')+'"')
 Set-AgentLocalSetting -EnvPath $EnvPath -Name 'MT5_PORTABLE' -Value ([string][bool]$portable).ToLowerInvariant()
 if (-not (Get-AgentSetting -EnvPath $EnvPath -Name 'MT5_NEWS_CONTEXT_PATH')) {Set-AgentLocalSetting -EnvPath $EnvPath -Name 'MT5_NEWS_CONTEXT_PATH' -Value 'AUTO'}
 Write-Host ('Calendar prepared. In MT5 Navigator > Expert Advisors, refresh, then drag '+$prepared.expert_name+' onto a NEW empty chart.') -ForegroundColor Cyan
 Write-Host 'Keep that chart open. This exporter needs no DLLs or trading permission; it does not change your other charts or global trading settings.'
 Write-Host 'After start.cmd connects, HashiBot must receive fresh calendar evidence before a news-restricted account can enter trades.'
}
function Invoke-AgentEnvironment {
 param([Parameter(Mandatory=$true)][string]$EnvPath,[Parameter(Mandatory=$true)][scriptblock]$Action)
 Assert-AgentConfiguration -EnvPath $EnvPath
 # Clear prior package overrides in this process only; restore every value.
 $saved=@{};$keys=@($script:AgentConfigurationKeys)+@('SUPABASE_SERVICE_ROLE_KEY','MT5_ENV_FILE','PYTHONUNBUFFERED')
 try {
  foreach ($key in $keys) {$saved[$key]=[Environment]::GetEnvironmentVariable($key,'Process');[Environment]::SetEnvironmentVariable($key,$null,'Process')}
  [Environment]::SetEnvironmentVariable('MT5_ENV_FILE',[IO.Path]::GetFullPath($EnvPath),'Process')
  [Environment]::SetEnvironmentVariable('PYTHONUNBUFFERED','1','Process')
  & $Action
 } finally {foreach ($key in $keys) {[Environment]::SetEnvironmentVariable($key,$saved[$key],'Process')}}
}
function Get-AgentTaskName {
 param([Parameter(Mandatory=$true)][string]$EnvPath)
 $bridge=Get-AgentSetting -EnvPath $EnvPath -Name 'BRIDGE_ID'
 if ($bridge -notmatch '^[A-Za-z0-9_-]{1,80}$') {throw 'The package bridge identity is invalid.'}
 return 'HashiBot-MT5-'+$bridge
}
