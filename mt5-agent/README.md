# HashiBot MT5 Terminal Agent

This package connects one installed MetaTrader 5 terminal to its selected
HashiBot account. HashiBot supplies the account binding and a restricted bridge
token in the downloaded package. You select the terminal on your Windows host;
you do not need to edit configuration fields or supply a database service key.

## What you need

- A Windows computer or Windows VPS with your broker's 64-bit MetaTrader 5
  terminal installed. Keep its ordinary Windows user session signed in while
  the agent runs. Each simultaneous account needs its own terminal installation
  and extracted agent folder.
- 64-bit Python 3.10 or newer. Python 3.11 is a suitable choice. Install it from
  [python.org](https://www.python.org/downloads/windows/) and include the Python
  launcher. The installer checks the interpreter and creates a private virtual
  environment for this package.
- Internet access to install Python dependencies and, when you explicitly start
  the agent, to reach your broker and HashiBot.
- The account's broker login, password and server saved through the HashiBot
  account setup screen, plus its correct Demo or Live selection. The downloaded
  package contains a reference to those saved credentials, not their plaintext.

## Install once, then connect

1. In HashiBot, select the intended MT5 account and download its prepared agent
   package. Extract the **whole ZIP** to a permanent folder on your Windows
   terminal host. Open the extracted `mt5-agent` folder. Keep this package private:
   its `.env` grants access only to the bound account, but it is still a secret.
2. Double-click **`install.cmd`**. Choose the installed `terminal64.exe` for this
   account when the file picker opens. Installation saves this path, restricts
   access to `.env`, creates `venv`, installs the dependencies, and runs a local
   configuration check. For an execution account it also prepares the read-only
   HashiCalendar exporter with this terminal's MetaEditor. It identifies the
   matching data folder automatically; if more than one folder matches or none
   is known, select the folder shown by that terminal's **File → Open Data Folder**.
   It does not start the agent or change trading permissions.
3. **Execution accounts:** open that terminal, refresh **Navigator → Expert
   Advisors**, then drag the exact **HashiBot → Calendar_… → HashiCalendar** shown
   by the installer onto **one new empty chart**. Keep that chart open. Leave the
   exporter's trading and DLL permissions off. A scanner-feed package skips
   calendar installation and does not require this chart step.
4. Double-click **`start.cmd`** when you are ready to
   connect. Keep the window open. The agent verifies the real terminal identity
   and environment, exchanges its scoped credentials, and attempts pairing with
   the selected HashiBot account. Check the account's connection and heartbeat
   status in HashiBot before using it.
5. Complete the account's remaining readiness and activation steps in HashiBot.
   Downloading, installing or connecting the worker does not enable new entries.
   Generated packages keep local live execution and experimental strategies off.

For a **Live execution account**, installation also offers a local live-trading
permission with **No as the default**. Type `YES` only if you want this terminal
to be permitted to execute when HashiBot separately authorizes an order. The
server's paused entries, readiness checks and account controls still apply.
Without that local permission, a Live execution connection remains blocked; you
can complete installation and choose later by rerunning `install.ps1` with
`-AllowLiveExecution`. Demo and scanner-feed packages cannot use this opt-in.

For an execution account, complete the **first successful pairing within 60
minutes** of downloading. If that first-pair window expires, download a fresh
package. A successfully paired account can restart after the original pairing
expiry: the server checks the same binding and fresh terminal proof again.
Revoked or disconnected bindings do not gain access through this restart path.

A fresh download rotates the scoped token. Use the newest package for that
account; do not run copies in parallel. Do not copy `.env.example` over the
private `.env`: the example deliberately contains no usable account identity.

### Calendar installation and proof

The installer includes the exporter source and compiler helper. It uses the
MetaEditor beside the selected terminal, compiles in a fresh temporary folder,
and requires a new EX5 plus a successful compilation log. A source revision is
installed in its own HashiBot calendar folder so an existing attached exporter
and unrelated charts are preserved. A repeat installation checks the stored
source, executable and log hashes before reusing that same folder. Compilation
errors are saved locally in `calendar-compile.log`; retry installation after
repairing the selected broker's MetaEditor.

The generated `MT5_NEWS_CONTEXT_PATH=AUTO` uses the connected terminal's actual
Common data folder and current account login. You do not enter a file path.
The reader still checks the exact login and server, complete calendar coverage,
and a real observation no more than 60 seconds old. Installation and attachment
alone do not prove that calendar data is arriving. Missing, stale, incomplete or
mismatched evidence keeps news-restricted entries blocked in HashiBot. Restarting
the terminal or switching accounts never refreshes an old file's timestamp.

The exporter has no order calls. It queries the native economic calendar every
15 seconds and provides the account's broker clock offset as well as its news
window. It is separate from a scanner's editorial/calendar source and does not
populate the scanner's `VIP_FX_CALENDAR_URL` integration.

One native attachment is necessary because automatically attaching an EA to an
existing chart can remove the EA already there. The installer does not restart
the terminal, change a chart/profile or toggle global Algo Trading. MetaQuotes
documents [terminal data folders and origin.txt](https://www.metatrader5.com/en/terminal/help/start_advanced/start),
[external compilation](https://www.metatrader5.com/en/metaeditor/help/beginning/integration_ide),
[native Common folder discovery](https://www.mql5.com/en/docs/python_metatrader5/mt5terminalinfo_py),
and [EA attachment behavior](https://www.mql5.com/en/docs/runtime/running).

### What stays on this computer

| File or folder | Purpose |
|---|---|
| `.env` | Generated account token and binding; the installer records your selected terminal path and any explicit local live permission. |
| `bootstrap.json` | Nonsecret account/package metadata, purpose, revision and initial pairing expiry. |
| `venv/` | The Python interpreter and dependencies installed for this extracted package. |
| `.runtime/` | The worker's persistent local state and command journals. Preserve these when maintaining the installation. |
| `main.py` | The sole worker entry point, invoked by `run.ps1`. |

The agent writes status logs to its console. Keep the selected terminal and
runtime folder available while it runs. Move to a new host by installing a fresh
package there; a virtual environment is not intended to be copied between hosts.

### Optional command-line checks

From PowerShell in the extracted `mt5-agent` folder:

```powershell
# Choose a terminal without the file picker; installation still does not start it.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -TerminalPath "C:\Program Files\MetaTrader 5\terminal64.exe"

# Validate dependencies, configuration and terminal path without connecting.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\run.ps1 -CheckOnly

# Explicitly start the worker.
.\start.cmd

# Optional, only for a Live execution account: explicitly enable its local gate.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -AllowLiveExecution
```

These commands use an execution-policy setting for that process only. They do
not change the computer's persistent PowerShell policy. The launcher loads the
`.env` beside this package even when called from another directory, and clears
old account settings from its child process so another package's environment
cannot override the selected binding.

## Optional startup when you sign in

After verifying the account connection, you can register an account-specific
Windows scheduled task. It runs in this same signed-in Windows user session,
which keeps the MT5 terminal accessible. No NSSM installation, Windows service,
or service-account credentials are needed.

```powershell
# Prepare a disabled task; this does not start the agent.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install_service.ps1

# Explicitly start the task and enable it for this user's next sign-in.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install_service.ps1 -Start
```

The historical `install_service.ps1` filename now registers this user-session
task. It does not install a Windows service. The task name includes the package's
bridge identity and ignores overlapping starts. Registering or starting it does
not authorize new trading entries. Keep Windows signed in; a boot without that
user's sign-in does not provide the required terminal session.

To remove the package's task while leaving its configuration and journals intact:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall_service.ps1
```

If it is running, the script asks for an explicit stop. First ensure any open
positions have the intended ongoing protection or account handover, then use
`-Stop` with that removal command. The script touches only the matching task and
refuses to replace or remove one pointing to another extracted folder.

## Account purpose and connection failures

An **execution account** pairs with its selected customer account. A **scanner
feed** package uses its dedicated feed identity and read-only data purpose; it
has no customer pairing code and cannot place customer orders. Use the purpose
selected in HashiBot when downloading, rather than changing purpose fields in a
file. Actual terminal evidence must match the selected Demo or Live environment.

If installation reports a missing private `.env`, extract the complete downloaded
ZIP again. If Python or the terminal is missing, install the stated prerequisite
and rerun `install.cmd`. If the terminal path has changed, rerun `install.ps1`
with `-TerminalPath` as shown above. For a rejected or expired first pairing,
review the account status in HashiBot and download a fresh scoped package when
needed. Keep credentials in the HashiBot account setup screen; do not paste them
into logs, process arguments, or the public example.

## Runtime behavior

### Runtime intervals and idle resource use

| Work | Default | Behavior |
|---|---:|---|
| Local position protection | 1 second | Its own monotonic timer; independent of the command polling interval. |
| Cloud commands with activity or uncertain state | 1 second | Pending native orders, open positions, unresolved journals, active local Gold Turbo, and failed polls keep the fast cadence. |
| Cloud commands while verified idle | 2, then 4, then at most 5 seconds | Backoff follows successful empty polls only. Native position/order checks continue every protection tick and reset polling immediately when activity appears. |
| Heartbeat | 10 seconds | Unchanged; reports terminal health without manufacturing a financial snapshot. |
| Native account observation | 5 seconds | Reads the current account, positions, orders, history, and terminal evidence. |
| Cloud account snapshot | On change; at most 20 seconds between unchanged flat-account uploads | Open positions/orders retain the five-second upload cadence. Every upload uses a new native read; skipped uploads never advance cloud observation timestamps. Reconnects and processed commands force a refresh. |
| Symbol specifications / market data | 30 seconds each | Unchanged by idle backoff. |

Pause/stop entry authorization remains server-controlled. Active accounts keep
the one-second command cadence; a newly queued command for a flat, idle account
may wait up to five seconds before its next poll, plus transport/execution time.
Existing expiry, account-scope checks, server claims, and journal deduplication
remain in force. Local position protection is never disabled by an empty queue.

Protection runs before command polling and between cloud stages. The worker still
uses synchronous HTTP and serialized native/journal operations: a slow request
can delay the next local tick. These intervals are scheduling targets, not a hard
real-time guarantee. Broker-native SL/TP remains in place during network delays;
this change does not introduce a second thread racing order execution.

Configuration rejects nonfinite/nonpositive intervals, idle command polling above
five seconds, protection slower than one second or active polling, heartbeat
intervals above 15 seconds, and snapshot refresh ceilings above 20 seconds. The
20-second snapshot target sits inside the stricter 30-second current-provider
evidence limit used by AI reservations (other account-context checks allow 60
seconds). That leaves about ten seconds of headroom for the stricter check;
transport delays can consume it and must still make stale evidence fail closed.

## Installation verification

The source repository includes two focused checks:

```powershell
# Windows-only, offline: syntax, private file permissions, terminal paths,
# process environment isolation and mocked task lifecycle. No worker starts.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\test_windows_install.ps1

# Configuration loading only: synthetic values, no MT5 or provider calls.
python -m unittest discover -s tests -p test_installation_contract.py
```

These checks establish the installation contract. They do not substitute for
connecting the owner's real Windows terminal and observing its live heartbeat.

Reference documentation: [MetaTrader 5 Python integration](https://www.mql5.com/en/docs/python_metatrader5),
[Python virtual environments](https://docs.python.org/3/library/venv.html), and
[Windows scheduled-task principals](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtaskprincipal).
