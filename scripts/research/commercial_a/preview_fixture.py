"""Short closed-bar fixture for independent TS/Python entry parity."""
from collections import Counter
from reference import EVIDENCE, HOUR, market, packed, read_json
from transfer import NAME


def main():
    tape=market()
    rows=read_json(EVIDENCE/"nominee-events.json.gz")["events"][NAME]
    event_map={(at,s):(side,w) for at,s,side,w in rows}
    cases=[]
    for side in (-1,1):
        for t,s,sgn,w in rows:
            if sgn!=side:continue
            btc=tape.trade["BTCUSDT"][t-HOUR]
            if s!="BTCUSDT" and sgn*(btc["c"]/btc["o"]-1)<-.02:continue
            start=t-249*HOUR
            times=range(start,t+3*HOUR,HOUR)
            cases.append(dict(symbol=s,at=t,reference=tape.trade[s][t]["o"],
                 bars={sym:[tape.trade[sym][k] for k in times] for sym in tape.symbols},
                 checks=[dict(at=k,expected=[dict(symbol=sym,side=v[0],width=v[1]) for (time,sym),v in event_map.items() if time==k])
                         for k in range(t-3*HOUR,t+4*HOUR,HOUR)]))
            break
    packed(EVIDENCE/"preview-fixture.json.gz",dict(engine=NAME,cases=cases))
    print("Parity fixtures",len(cases))


if __name__=="__main__":
    main()

