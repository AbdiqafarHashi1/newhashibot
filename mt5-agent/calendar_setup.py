"""Prepare the bundled read-only MT5 calendar exporter without opening a terminal.

Only MetaEditor's documented compiler command is executed. Terminal profiles,
charts, account settings and trading permissions are never changed here.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile


def _same_path(first, second):
    return os.path.normcase(str(Path(first).resolve())) == os.path.normcase(str(Path(second).resolve()))


def _read_text(path):
    data = Path(path).read_bytes()
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    if b"\x00" in data[:128]:
        return data.decode("utf-16-le")
    return data.decode("utf-8-sig")


def validate_data_path(terminal_path, data_path, portable=False):
    terminal, data = Path(terminal_path).resolve(), Path(data_path).resolve()
    if terminal.name.lower() != "terminal64.exe" or not terminal.is_file():
        raise ValueError("Choose the installed terminal64.exe for this account.")
    if not (data / "MQL5").is_dir():
        raise ValueError("Choose this terminal's existing data folder from File > Open Data Folder.")
    if portable:
        if not _same_path(data, terminal.parent):
            raise ValueError("A portable data folder must be the selected terminal's installation folder.")
    else:
        try:
            origin = _read_text(data / "origin.txt").strip().strip('"')
        except (OSError, UnicodeError):
            raise ValueError("This folder has no readable terminal origin. Open the selected terminal once, then choose File > Open Data Folder.") from None
        if not origin or not _same_path(origin, terminal.parent):
            raise ValueError("The selected data folder belongs to a different MT5 installation.")
    return data


def find_data_paths(terminal_path, roaming_directory, portable=False):
    terminal = Path(terminal_path).resolve()
    if portable:
        candidates = [terminal.parent]
    else:
        if not roaming_directory or not Path(roaming_directory).is_absolute():
            return []
        root = Path(roaming_directory) / "MetaQuotes" / "Terminal"
        candidates = sorted(root.iterdir()) if root.is_dir() else []
    matches = []
    for candidate in candidates:
        try:
            data = validate_data_path(terminal, candidate, portable)
        except (OSError, ValueError):
            continue
        if str(data) not in matches:
            matches.append(str(data))
    return matches


def _digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _compiler_command(compiler, source, windows=False):
    compiler, source = str(compiler), str(source)
    if any('"' in value or any(ord(character) < 32 for character in value) for value in (compiler, source)):
        raise ValueError("The compiler and exporter paths must not contain quotes or control characters.")
    if windows:
        # MetaEditor documents quoting the switch value, not the whole switch.
        # Pass this directly to CreateProcess with an exact executable and no
        # shell, preserving spaces and Unicode without shell interpretation.
        return f'"{compiler}" /compile:"{source}" /log'
    return [compiler, "/compile:" + source, "/log"]


def prepare_calendar(package_root, terminal_path, data_path, portable=False, run_compiler=subprocess.run):
    package, terminal = Path(package_root).resolve(), Path(terminal_path).resolve()
    data = validate_data_path(terminal, data_path, portable)
    source = package / "mql5" / "HashiCalendar.mq5"
    if not source.is_file():
        raise ValueError("The calendar exporter is missing. Download and extract the complete agent package.")
    compiler = next((terminal.parent / name for name in ("metaeditor64.exe", "metaeditor.exe")
                     if (terminal.parent / name).is_file()), None)
    if compiler is None:
        raise ValueError("MetaEditor is missing beside the selected terminal. Repair that broker's MT5 installation, then run install.cmd again.")
    source_hash = _digest(source)
    # A new source revision gets a separate directory. An attached older EA is
    # never recompiled, replaced or detached by an installation or upgrade.
    expert_name = "HashiBot\\Calendar_" + source_hash[:12] + "\\HashiCalendar"
    target = data / "MQL5" / "Experts" / "HashiBot" / ("Calendar_" + source_hash[:12])
    installed_source, installed_binary = target / source.name, target / "HashiCalendar.ex5"
    receipt_path = target / "hashibot-calendar-install.json"
    if target.exists():
        try:
            receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
            valid = (receipt.get("schema_version") == "hashibot-calendar-install/v1"
                     and receipt.get("source_sha256") == source_hash
                     and _digest(installed_source) == source_hash
                     and installed_binary.stat().st_size > 0
                     and _digest(installed_binary) == receipt.get("ex5_sha256")
                     and _digest(target / "HashiCalendar.log") == receipt.get("log_sha256"))
        except (OSError, ValueError, TypeError):
            valid = False
        if not valid:
            raise ValueError("The existing HashiBot calendar folder differs from its installation receipt. It was preserved; repair that exporter installation before retrying.")
        return {"terminal_data_path": str(data), "expert_name": expert_name, "already_prepared": True}

    # Compile in a fresh private staging directory: neither an old EX5 nor an
    # old compiler log can make a failed compilation appear successful.
    with tempfile.TemporaryDirectory(prefix="hashibot-calendar-") as temporary:
        stage = Path(temporary)
        staged_source = stage / source.name
        shutil.copyfile(source, staged_source)
        try:
            run_compiler(_compiler_command(compiler, staged_source, windows=os.name == "nt"),
                         executable=str(compiler), shell=False, cwd=str(stage),
                         capture_output=True, timeout=60, check=False)
        except (OSError, subprocess.TimeoutExpired):
            raise ValueError("MetaEditor could not finish the calendar compilation. Close its compilation dialog if present and run install.cmd again.") from None
        compiled, log = stage / "HashiCalendar.ex5", stage / "HashiCalendar.log"
        try:
            text = _read_text(log)
            summaries = re.findall(r"\b(\d+)\s+errors?\s*,\s*\d+\s+warnings?\b", text, flags=re.IGNORECASE)
            # MetaEditor may return the successful compilation count (1), not
            # the conventional zero-success code. New output and the final log
            # result are authoritative; neither exit code alone proves success.
            valid = (compiled.is_file() and compiled.stat().st_size > 0
                     and source.name.lower() in text.lower() and summaries and summaries[-1] == "0")
        except (OSError, UnicodeError):
            valid = False
        if not valid:
            # A compiler log has only source diagnostics. Preserve it locally
            # for recovery; never print it alongside account credentials.
            if log.is_file():
                shutil.copyfile(log, package / "calendar-compile.log")
            raise ValueError("The calendar exporter did not compile successfully. Check calendar-compile.log in this package, repair MetaEditor, and run install.cmd again. News-restricted entries remain blocked.")
        receipt = {"schema_version": "hashibot-calendar-install/v1", "source_sha256": source_hash,
                   "ex5_sha256": _digest(compiled), "log_sha256": _digest(log), "compiler": compiler.name}
        # Prepare a complete new directory before exposing it to Navigator.
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".calendar-install-", dir=target.parent) as pending:
            pending_path = Path(pending)
            for file in (staged_source, compiled, log):
                shutil.copyfile(file, pending_path / file.name)
            (pending_path / receipt_path.name).write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
            if target.exists():
                raise ValueError("Another calendar installation completed concurrently. Run install.cmd again to verify it.")
            pending_path.rename(target)
    return {"terminal_data_path": str(data), "expert_name": expert_name, "already_prepared": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--terminal", required=True)
    parser.add_argument("--data-path")
    parser.add_argument("--portable", action="store_true")
    parser.add_argument("--discover", action="store_true")
    args = parser.parse_args()
    try:
        if args.discover:
            result = {"candidates": find_data_paths(args.terminal, os.environ.get("APPDATA", ""), args.portable)}
        elif args.data_path:
            result = prepare_calendar(Path(__file__).resolve().parent, args.terminal, args.data_path, args.portable)
        else:
            raise ValueError("Select the terminal's data folder before preparing its calendar exporter.")
        print(json.dumps(result, ensure_ascii=True))
        return 0
    except (OSError, ValueError) as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
