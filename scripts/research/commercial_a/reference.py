"""Bind the exact historical V2 simulator to the bounded Mission A tape."""
import gzip
import hashlib
import json
import os
import platform
import subprocess
import sys
from pathlib import Path

from inputs import EVIDENCE, ROOT, STORE, V2, claim_usage, END, START

REFERENCE = Path(os.environ.get("HASHIBOT_V2_ROOT", ROOT.parent / "hashi-v2")).resolve()
SIM = REFERENCE / "scripts/research/mission1"
if subprocess.check_output(["git", "-C", str(REFERENCE), "rev-parse", "HEAD"], text=True).strip() != V2:
    raise ValueError("The reference checkout must be at the pinned PR 285 commit")
subprocess.run(["git", "-C", str(REFERENCE), "diff", "--quiet", "HEAD", "--", "scripts/research/mission1",
                "v2/execution/prop-multi","docs/research/crypto-prop-v2-final-20261209",
                "docs/research/crypto-prop-ceiling-sweep-20261208", "docs/research/crypto-prop-equity-ramp-20261208"], check=True)
sys.path.insert(0, str(SIM))
import crypto_prop_2step_data as archive
from crypto_prop_2step_campaign import CAPITAL, DAY, HOUR, Tape
from crypto_prop_ten_coin import SYMBOL_UNIVERSE, raw_lineup, macro_filter
from crypto_prop_v2_refined import pinned_inputs
from crypto_prop_v2_final import ARMS, FinalCampaign
from data import atomic_json, checksum, read_json

CONTROL = "V1-plus-F-protected-rolling"
GUARDED = "E-relative-guard-plus-F-protected-rolling"
FIRST = archive.epoch("2025-01-01")
CUT = archive.epoch("2026-11-01")
SPLIT = archive.epoch("2026-01-01")


def packed(path, value):
    data = gzip.compress(json.dumps(value, separators=(",", ":"), allow_nan=False).encode(), mtime=0)
    tmp = path.with_suffix(".partial")
    tmp.write_bytes(data)
    tmp.replace(path)


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def identity():
    return dict(source_revision=V2, python=platform.python_version(),
                mission_code={p.name:checksum(p) for p in sorted(Path(__file__).parent.glob("*.py"))
                              if not p.name.startswith("test_")},
                market_manifest=checksum(EVIDENCE/"inputs.json"),
                profile=checksum(REFERENCE/"v2/execution/prop-multi/prop_firm_profiles.json"))


def receipt():
    folder = REFERENCE / "docs/research/crypto-prop-v2-final-20261209"
    path = folder / "pinned.json.gz"
    expected = next(line.split()[0] for line in (folder/"SHA256SUMS").read_text().splitlines()
                    if line.split()[-1] == path.name)
    if checksum(path) != expected:
        raise ValueError("Historical receipt hash mismatch")
    return read_json(path)


def market():
    claim_usage(STORE, "crypto", START, END, "development", "mission-A")
    manifest = read_json(EVIDENCE/"inputs.json")
    archive.OUT = STORE / "archives"
    archive.MONTHS = tuple(f"{year}-{month:02d}" for year in range(2024,2027) for month in range(1,13)
                           if "2024-10" <= f"{year}-{month:02d}" <= "2026-10")
    # A replay is offline. The archive loader may only supplement from the verified local store.
    def local_only(path, url):
        if not path.is_file() or not path.with_suffix(".sha256").is_file():
            raise FileNotFoundError(f"Restore registered archive for {url}")
        return path
    archive.retrieve_path = local_only
    markets, used = archive.load_campaign(SYMBOL_UNIVERSE, variable_funding=True)
    if sorted((r["source"],r["sha256"]) for r in used) != sorted((r["urls"][0],r["sha256"]) for r in manifest["objects"]):
        raise ValueError("Market objects differ from Mission A manifest")
    return Tape(markets,SYMBOL_UNIVERSE)


def context():
    tape = market()
    raw, trail = raw_lineup(tape.trade,FIRST,CUT)
    confirmed = macro_filter(tape.trade,raw,SYMBOL_UNIVERSE)
    _, _, _, profile = pinned_inputs()
    return tape, raw, confirmed, trail, profile

