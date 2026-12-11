"""C6 execution-to-signal transfer using only committed inputs."""
import datetime as dt
import gzip
import hashlib
import json
from pathlib import Path
import sys
import tarfile
from collections import Counter, defaultdict

root = Path(__file__).resolve().parents[3]
research = root / "docs/research"
sys.path.insert(0, str(root / "scripts/research/mission1"))
from crypto_prop_ten_coin import pullbacks  # noqa: E402

SYMBOLS = "BTC ETH SOL XRP BNB DOGE ADA AVAX LINK LTC".split()
STEP = 900
UNIT = 10_000


def timestamp(s):
    return int(dt.datetime.fromisoformat(s + "T00:00:00+00:00").timestamp())


def day(s):
    return str(dt.datetime.fromtimestamp(s, dt.timezone.utc).date())


def market_data(symbol, sources, hashes):
    def buf(prefix):
        key = next(k for k in sources if k.startswith(prefix))
        packed = sources[key]()
        raw = gzip.decompress(packed)
        hashes[key] = hashlib.sha256(raw).hexdigest()
        return json.loads(raw)
    is_doge = symbol == "DOGEUSDT"
    step = 300 if is_doge else STEP
    native = buf(f"klines-{symbol}-{'5m' if is_doge else '15m'}-")
    bars = {}
    for row in native:
        ts = row[0] // 1000
        bars[ts] = tuple(map(float, row[1:6]))
    lo, hi = min(bars), max(bars)+step
    assert len(bars) == len(native) == (hi-lo)//step
    assert all(ts in bars for ts in range(lo, hi, step))
    funding = [(round(int(row["fundingTime"])/1000), float(row["fundingRate"]),
                float(row["markPrice"])) for row in buf(f"funding-{symbol}-rates-")]
    return bars, step, funding


def get_hourly(native, step):
    start, end = min(native), max(native) + step
    rows = []
    for t in range((start+3599)//3600*3600, end-3599, 3600):
        part = [native[i] for i in range(t, t+3600, step)]
        rows.append(dict(t=t, o=part[0][0], h=max(x[1] for x in part),
                         l=min(x[2] for x in part), c=part[-1][3],
                         v=sum(x[4] for x in part)))
    return rows


def score(native, step, funding, at, reference, stop, sign, delay, cost):
    target = reference + sign*1.35*abs(reference-stop)
    arrive = at+delay*60
    stophit = lambda b: b[2] <= stop if sign > 0 else b[1] >= stop
    targethit = lambda b: b[1] >= target if sign > 0 else b[2] <= target
    if sign*(reference-stop) <= 0 or arrive not in native:
        return "unavailable", None, arrive
    if any(stophit(native[i]) or targethit(native[i]) for i in range(at, arrive, step)):
        return "missed", None, arrive
    entry = native[arrive][0]
    if sign*(entry-stop) <= 0 or sign*(target-entry) <= 0:
        return "outside", None, arrive
    expire = at+48*3600
    end = min(expire, max(native)+step)
    for t in range(arrive, end, step):
        b = native[t]
        if stophit(b):
            out, close, reason = (min(b[0],stop) if sign>0 else max(b[0],stop)), t+step, "stop"
            break
        if targethit(b):
            out, close, reason = target, t+step, "target"
            break
    else:
        if expire not in native:
            return "censored", None, end
        out,close,reason = native[expire][0],expire,"time"
    paid = sum(sign*r*p for ft,r,p in funding if arrive < ft < close)
    mark_cost = cost/UNIT*(entry+out)
    return reason, (sign*(out-entry)-mark_cost-paid)/abs(entry-stop),close


def run():
    archives = research / "personal-edge-20261127/crypto-source-data.tar.gz"
    spring = research / "mission1-qualification-b-20261202/data"
    hashes, result = {}, {}
    with tarfile.open(archives) as archive:
        source = {p.name:p.read_bytes for p in spring.glob("*.json.gz")}
        nov = {n:(lambda n=n:archive.extractfile(n).read()) for n in archive.getnames()
               if n.endswith(".json.gz")}
        for key, files, coins, start, end in (
            ("spring", source, SYMBOLS[:3], "2025-05-10", "2025-08-01"),
            ("november", nov, SYMBOLS, "2026-11-10", "2026-11-27"),
            ("november_same_three", nov, SYMBOLS[:3], "2026-11-10", "2026-11-27"),
        ):
            start, end = map(timestamp, (start, end))
            bundle = {s+"USDT":market_data(s+"USDT", files, hashes) for s in coins}
            candles = {s:get_hourly(b,w) for s,(b,w,_) in bundle.items()}
            prev = {s:{h["t"]+3600:h for h in bars} for s,bars in candles.items()}
            all_orders = []
            for s,bars in candles.items():
                for at,o in pullbacks(s, bars, start, end):
                    btc = prev["BTCUSDT"][at]
                    if s != "BTCUSDT" and o.side*(btc["c"]/btc["o"]-1) < -.02-1e-12:
                        continue
                    all_orders.append((at,s,o.side,o.stop,prev[s][at]["c"]))
            arms = {}
            for delay in (0,15):
                for cost in (8,15):
                    states, paths, active, busy = Counter(), [], set(), defaultdict(int)
                    for at,s,sign,stop,ref in sorted(all_orders):
                        if at < busy[s]:
                            states["duplicate"] += 1
                            continue
                        status, outcome, close = score(*bundle[s],at,ref,stop,sign,delay,cost)
                        states[status] += 1
                        if status in ("stop","target","time","censored"):
                            busy[s]=close
                            active.add(day(at))
                        if outcome is not None:
                            paths.append((day(at),s,sign,status,round(outcome,8)))
                    groups = {}
                    for group in ("all","long","short",*sorted({x[0][:7] for x in paths})):
                        vals = [x[4] for x in paths if group=="all" or (group=="long" and x[2]>0)
                                or (group=="short" and x[2]<0) or x[0].startswith(group)]
                        pos,neg = sum(x for x in vals if x>0),-sum(x for x in vals if x<0)
                        groups[group] = dict(n=len(vals),wins=sum(x>0 for x in vals),net_R=round(sum(vals),4),
                                             pf=round(pos/neg,4) if neg else None)
                    arms[f"{delay}m-{cost}bps"] = dict(states=states, active_days=len(active),
                                                        groups=groups, paths=paths)
            result[key] = dict(eligible_days=(end-start)//86400, proposals=len(all_orders), arms=arms)
    baseline_file = research / "crypto-vip-canonical-smoke/ten-confirmed.json.gz"
    raw = gzip.decompress(baseline_file.read_bytes())
    hashes[str(baseline_file.relative_to(root))] = hashlib.sha256(raw).hexdigest()
    incumbent = {r["event"]["at"][:10] for r in json.loads(raw)
                 if "2026-11-10" <= r["event"]["at"][:10] <= "2026-11-26"}
    completed = {x[0] for x in result["november"]["arms"]["15m-15bps"]["paths"]}
    return dict(results=result, inputs_sha256=hashes,
                incumbent_confirmed_days=sorted(incumbent),
                c6_completed_without_incumbent_confirmed_same_day=sorted(completed-incumbent))


if __name__ == "__main__":
    print(json.dumps(run(),separators=(",",":"),sort_keys=True,allow_nan=False))
