"""Cell 47 C2 management contract, independent of the existing Gold demo runner."""
import math
from datetime import datetime

SYMBOLS = {'BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','BNBUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','SUIUSDT','ADAUSDT'}
FOUR_HOURS = 14400


def validate_runner(payload):
    policy = payload.get('cell47_runner')
    if policy is None:
        return False
    children = payload.get('native_child_orders')
    if (not isinstance(policy,dict) or set(policy)!={'version','symbol'}
            or policy['version']!='cell47-c2/v1' or policy['symbol'] not in SYMBOLS
            or not payload.get('certified') or payload.get('maximum_holding_seconds') is not None
            or payload.get('trailing_policy') is not None or payload.get('take_profit_2') != 0
            or not isinstance(children,list) or len(children)!=1
            or not math.isfinite(float(payload['take_profit_1'])) or float(payload['take_profit_1'])<=0):
        raise RuntimeError('CELL47_RUNNER_CONTRACT_REQUIRED')
    return True


def closed_runner_bars(market, now):
    boundary = int(now)//FOUR_HOURS*FOUR_HOURS
    rows=[]
    for candle in market['candles']:
        opened=datetime.fromisoformat(candle['open_time']).timestamp()
        if candle['timeframe']=='4h' and opened+FOUR_HOURS<=boundary:
            rows.append((opened,candle))
    rows.sort(key=lambda item:item[0])
    if len(rows)<15 or rows[-1][0]+FOUR_HOURS!=boundary or any(b[0]-a[0]!=FOUR_HOURS for a,b in zip(rows,rows[1:])):
        return None
    ranges=[]
    previous=rows[0][1]['open']
    for _,bar in rows:
        high,low,close=(float(bar[k]) for k in ('high','low','close'))
        if not all(math.isfinite(x) and x>0 for x in (high,low,close)) or not low<=close<=high:
            return None
        ranges.append(max(high-low,abs(high-previous),abs(low-previous)))
        previous=close
    atr=sum(ranges[:14])/14
    for value in ranges[14:]:
        atr+=(value-atr)/14
    return (boundary,atr) if atr>0 else None


def next_runner_stop(side,entry,best,current,atr,tick):
    raw=entry+side*max(0,best-2.2*atr)
    ticks=math.floor(raw/tick+1e-9) if side==1 else math.ceil(raw/tick-1e-9)
    return ticks*tick if side*(ticks*tick-current)>0 else current
