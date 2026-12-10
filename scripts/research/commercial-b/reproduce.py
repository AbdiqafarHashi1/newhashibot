"""Recreate historical strategy screens and chronological decisions in a disposable sparse checkout."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[3]
EVIDENCE = Path("docs/research/commercial-B-20261209")
SCRIPTS = Path("scripts/research/commercial-b")
GENERATIONS = ["46b3c1e4", "482adf30", "ff2849df", "55ae0487", "939e3126", "ade4c96d"]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main(store, fresh):
    environment = {**os.environ, "OPENBLAS_NUM_THREADS": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    def run(command, cwd):
        subprocess.run(command, cwd=cwd, env=environment, check=True)
    store = store.resolve()
    if not (store / "objects").is_dir():
        raise ValueError("Restore the pinned archive objects first")
    with tempfile.TemporaryDirectory(prefix="hashibot-commercial-b-") as folder:
        temp = Path(folder)
        clone = temp / "replay"
        run(["git", "clone", "-q", "--local", "--shared", "--no-checkout", str(ROOT), str(clone)], temp)
        run(["git","sparse-checkout","set","--no-cone","/scripts/research/",f"/{EVIDENCE}/",
             "/docs/research/mission1-20261202/qualification-b-protocol.json",
             "/docs/research/commercial-foundation/dated-universe.json"], clone)
        cache = store
        if fresh:
            cache = temp / "fresh-trials"
            cache.mkdir()
            (cache / "objects").symlink_to(store / "objects", target_is_directory=True)
            if (store / "dataset-usage.json").exists():
                shutil.copyfile(store / "dataset-usage.json", cache / "dataset-usage.json")
        def stage(revision, module, args, names):
            # Only the newly created disposable clone is ever switched or edited.
            run(["git", "checkout", "--quiet", "--force", "--detach", revision], clone)
            for manifest in ["inputs.json", "premium-inputs.json", "spot-flow-inputs.json"]:
                dst = clone / EVIDENCE / manifest
                if not dst.exists():
                    shutil.copyfile(ROOT / EVIDENCE / manifest, dst)
            for name in names:
                (clone / EVIDENCE / name).unlink(missing_ok=True)
            run([sys.executable, str(SCRIPTS / module), *args, "--store", str(cache)], clone)
            for name in names:
                actual = digest(clone / EVIDENCE / name)
                if actual != digest(ROOT / EVIDENCE / name):
                    raise ValueError(f"Frozen result differs at {revision}: {name} {actual}")
                print(f"Verified {revision} {name} {actual}", flush=True)

        for gen, revision in enumerate(GENERATIONS, start=1):
            stage(revision, "run.py", ["discovery","--generation",str(gen)], [f"g{gen}-discovery.json.gz"])
        stage("a96bd987", "qualify.py", ["nominate"], ["nominees.json"])
        stage("a96bd987", "qualify.py", ["select"], ["selection.json.gz","transfer-lock.json"])
        stage("2056d207", "qualify.py", ["transfer"], [f"{fold}-chosen.json.gz" for fold in ("discovery","selection","transfer")])
        stage("5aed6cd1", "spot_flow.py", ["discovery"], ["spot-flow-discovery.json.gz","spot-flow-nominees.json"])
        stage("36415fbb", "spot_flow.py", ["selection"], ["spot-flow-selection.json.gz","spot-flow-transfer-lock.json"])
        stage("0e05c1ae", "spot_flow.py", ["transfer"], ["spot-flow-transfer.json.gz"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--store", type=Path, required=True)
    parser.add_argument("--fresh-trials", action="store_true", help="Reuse archive objects and rerun each trial")
    args = parser.parse_args()
    main(args.store, args.fresh_trials)
