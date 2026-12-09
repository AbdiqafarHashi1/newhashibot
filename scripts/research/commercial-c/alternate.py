"""Same-clock, different-venue USDJPY coverage diagnostic. No strategy scoring or feed substitution."""
from collections import defaultdict
from datetime import datetime, timezone
import hashlib
import json
import lzma
import struct
import urllib.request

from quotes import CACHE, OUT, atomic_json

HOURS = json.loads(open("docs/research/mission1-forex-20261203/rollover-diagnostic.json").read())["evidence"][1]["losses"]


def main():
    inputs, comparison = {}, []
    for hour in HOURS:
        at = datetime.fromisoformat(hour["open"].replace("Z", "+00:00"))
        if at.year != 2026 or at.month not in (2, 3):
            raise ValueError("Diagnostic date outside declared archive")
        day = at.date().isoformat()
        sides = {}
        for side in ("BID", "ASK"):
            url = f"https://datafeed.dukascopy.com/datafeed/USDJPY/2026/{at.month-1:02}/{at.day:02}/{side}_candles_min_1.bi5"
            path = CACHE / f"dukascopy-USDJPY-{day}-{side}.bi5"
            try:
                if not path.exists():
                    with urllib.request.urlopen(url, timeout=20) as source:
                        data = source.read()
                    path.write_bytes(data)
                data = path.read_bytes()
                raw = lzma.decompress(data) if data else b""
                rows = {}
                for sec, op, close, low, high, volume in struct.iter_unpack(">IIIIIf", raw):
                    if sec % 60 or sec >= 86400 or sec in rows or not 0 < low <= min(op, close) <= max(op, close) <= high:
                        raise ValueError("Malformed Dukascopy record")
                    if volume > 0:
                        rows[sec] = (op, close)
                inputs[url] = dict(sha256=hashlib.sha256(data).hexdigest(), observed_minutes=len(rows))
                sides[side] = rows
            except (ValueError, OSError) as exc:
                inputs[url] = dict(error=str(exc))
        if len(sides) != 2:
            comparison.append(dict(at=hour["open"], paired_minutes=None))
            continue
        start = at.hour * 3600
        paired = set(sides["BID"]) & set(sides["ASK"])
        paired = {t for t in paired if start <= t < start+3600 and
                  all(a >= b for a,b in zip(sides["ASK"][t], sides["BID"][t]))}
        comparison.append(dict(at=hour["open"], paired_minutes=len(paired),
                               observed_five_minute_components=len({t//300 for t in paired})))
    atomic_json(OUT / "alternate-venue.json", dict(venue="Dukascopy USDJPY paired BID/ASK M1",
        purpose="coverage only; positive-volume minutes on a separate venue", dates=comparison, inputs=inputs))


if __name__ == "__main__":
    main()

