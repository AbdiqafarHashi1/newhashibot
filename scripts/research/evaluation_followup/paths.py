"""Paths shared by the bounded Evaluation experiments."""
import inspect  # Resolve stdlib before the historical simulator adds mission1/inspect.py.
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts/research/commercial_a"))
from inputs import STORE, EVIDENCE as PARENT

OUT = ROOT / "docs/research/crypto-prop-evaluation-20261210"
