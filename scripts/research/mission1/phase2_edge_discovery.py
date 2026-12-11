"""Phase 2 new-edge and breadth discovery; offline only.
Frozen rules, same candidate clocks, no live authorization. Development periods
are reused, not independent holdout. Keep November/December 2026 sealed.
"""
import argparse,json,math
from collections import Counter,defaultdict
from copy import deepcopy
from pathlib import Path
from statistics import mean,median
import crypto_prop_2step_campaign as campaign
import crypto_prop_2step_data as data
from crypto_prop_2step_signals import Signal,four_hour,aggregate
from crypto_prop_ten_coin import SYMBOL_UNIVERSE,ENGINES,pullbacks,macro_filter,DAY
from crypto_prop_idea import atr,ema
from crypto_prop_profiles import load_profiles
from crypto_prop_equity_ramp_replay import SprintOnly
from phase2_provider_cohort_screen import evaluation_row,summarize,funded_row,MONTH_STARTS,START,END
from phase2_hyro_instant_screen import InstantCampaign, qualifying_trade

# All are candidate contracts predating the study. The input loader rejects
# absent history, so a failed breadth input cannot silently become a pass.
EXTRA=('LTCUSDT','BCHUSDT','DOTUSDT','ATOMUSDT','NEARUSDT',
       'APTUSDT','OPUSDT','ARBUSDT','FILUSDT','ETCUSDT',
       'UNIUSDT','AAVEUSDT','INJUSDT','TRXUSDT','XLMUSDT',
       '1000SHIBUSDT','1000PEPEUSDT','WIFUSDT','SEIUSDT','TIAUSDT')
NEW=('SESSION_PERSISTENCE_12H','BETA_RESIDUAL_RECOVERY','DAILY_TREND_RESUMPTION')
REWARD={NEW[0]:2.,NEW[1]:1.75,NEW[2]:2.5}

def new_signals(tape,symbols):
    """Original frozen hypotheses, inspired by session persistence and
    conditional momentum/reversal literature, not reproductions of papers.
    Observations only through last completed hourly bar.
    """
    out=defaultdict(list)
    btc=tape.trade['BTCUSDT']
    for symbol in symbols:
        bars=list(tape.trade[symbol].values())
        vol=atr(bars,14)
        closes=[b['c'] for b in bars]
        fast=ema(closes,24);slow=ema(closes,120)
        for i in range(120,len(bars)):
            b=bars[i]; at=b['t']+data.HOUR
            if not START<=at<END or not vol[i]:continue
            a=vol[i]
            side=1 if fast[i]>slow[i] else -1
            ret12=closes[i]/closes[i-12]-1
            # Two nonoverlapping sessions; trend persistence after meaningful
            # directional displacement, not a raw candle-follow every hour.
            if at%(12*data.HOUR)==0 and side*ret12>.012 and side*(b['c']-b['o'])>0:
                out[at].append(Signal(symbol,NEW[0],side,1.8*a,True))
            # Idiosyncratic 6-hour under/over-performance relative to BTC,
            # then a reversal close. BTC near-flat is a deliberate eligibility
            # filter; this is an unhedged residual entry, not a pairs trade.
            if symbol!='BTCUSDT' and b['t'] in btc and bars[i-6]['t'] in btc:
                market=btc[b['t']]['c']/btc[bars[i-6]['t']]['c']-1
                residual=b['c']/closes[i-6]-1-market
                threshold=max(.018,2*a/b['c'])
                rev=1 if residual < -threshold else -1 if residual > threshold else 0
                if rev and abs(market)<.008 and rev*(b['c']-bars[i-1]['c'])>.25*a and rev*(b['c']-b['o'])>0:
                    out[at].append(Signal(symbol,NEW[1],rev,1.5*a,True))
            # Prior-day trend persistence, entry after an hourly countertrend
            # stretch and reclaim of the preceding bar's extreme.
            drift=closes[i-1]/closes[i-25]-1
            prev=bars[i-1]
            if side*drift>.02 and side*(prev['c']-prev['o'])<0 and side*(prev['c']-fast[i-1])<0 and side*(b['c']-fast[i])>0 and side*(b['c']-(prev['h'] if side==1 else prev['l']))>0:
                out[at].append(Signal(symbol,NEW[2],side,1.8*a,True))
    return out

def baseline(tape,symbols):
    raw=defaultdict(list);trail={}
    for s in symbols:
        bars=list(tape.trade[s].values())
        offers,trail[s]=four_hour(s,bars)
        for at,g in offers.items():
            if START<=at<END:raw[at].extend(g)
        for at,o in pullbacks(s,bars,START,END):raw[at].append(o)
    for g in raw.values():g.sort(key=lambda o:(ENGINES.index(o.engine),symbols.index(o.symbol),-o.side))
    return macro_filter(tape.trade,raw,symbols),trail

class Discovery(SprintOnly):
    def step(self,at):
        # Daily admission lock must reset at the next modeled UTC day.
        if self.day!=at//DAY and not self.failure:
            self.paused=False
        super().step(at)
    def fixed_reward(self,engine):
        return REWARD[engine] if engine in REWARD else super().fixed_reward(engine)
    def break_even_trigger(self,engine):
        return None if engine in REWARD else super().break_even_trigger(engine)
    def enter(self,signal,quotes,marks):
        if self.paused or self.locked or self.failure:return
        equity=self.equity(marks,'o')
        # Optional research-only proportional headroom cap with open stop reserve.
        if self.profile.get('research_headroom'):
            reserve=sum(p.quantity*(max(0.,p.signal.side*(marks[s]['o']-p.stop*(1-p.signal.side*campaign.SLIP)))+campaign.TAKER*p.stop) for s,p in self.positions.items())
            floor=max(campaign.CAPITAL*(1+self.profile['static_floor_guard']),self.day_open+campaign.CAPITAL*self.profile['daily_loss_guard'])
            room=max(0.,.70*(equity-floor)-reserve)
            if equity<=0 or room<=0:
                self.counters['headroom_rejected']+=1;return
            self.cap=room/equity
        else:self.cap=1.
        super().enter(signal,quotes,marks)
    def risk_fraction(self,equity):
        return min(super().risk_fraction(equity),getattr(self,'cap',1.))

class DiscoveryInstant(InstantCampaign):
    def fixed_reward(self,engine):
        return REWARD[engine] if engine in REWARD else super().fixed_reward(engine)
    def break_even_trigger(self,engine):
        return None if engine in REWARD else super().break_even_trigger(engine)

def funded_candidate(tape,offers,trail,start,end,profile):
    r=Discovery(tape,offers,trail,start,end,'FUNDED',profile=deepcopy(profile)).run()
    return {k:r[k] for k in ('start','end','balance','equity','drawdown','failure','failure_at','payouts','months','counters')}

def rows_for(offers,universe,engines):
    return {at:[s for s in g if s.symbol in universe and s.engine in engines] for at,g in offers.items()}

PERSONAL_H4='H4_PULLBACK_HOURLY_PROXY'
def personal_h4(tape,symbols):
    out=defaultdict(list)
    for symbol in symbols:
        bars=aggregate(list(tape.trade[symbol].values()),4)
        closes=[b['c'] for b in bars];fast=ema(closes,48);slow=ema(closes,144)
        # Match the original first-observation recursive ATR seed.
        widths=[]
        for i,b in enumerate(bars):
            tr=max(b['h']-b['l'],abs(b['h']-closes[i-1]),abs(b['l']-closes[i-1])) if i else b['h']-b['l']
            widths.append(widths[-1]+(tr-widths[-1])/14 if i else tr)
            at=b['t']+4*data.HOUR
            if i<143 or not START<=at<END or widths[i]<=0:continue
            side=1 if fast[i]-slow[i]>.5*widths[i] and b['l']<fast[i]<b['c'] and b['c']>b['o'] else -1 if fast[i]-slow[i]<-.5*widths[i] and b['h']>fast[i]>b['c'] and b['c']<b['o'] else 0
            if side:out[at].append(Signal(symbol,PERSONAL_H4,side,1.5*widths[i],True))
    return out
class PersonalProxy(campaign.Campaign):
    def __init__(self,*args,slots,risk):
        super().__init__(*args)
        self.slots=slots;self.risk=risk;self._entry_risk=risk
        self.max_hold={}
    def fixed_reward(self,engine):return 5. if engine==PERSONAL_H4 else REWARD[engine]
    def runner_policy(self,engine):return None
    def break_even_trigger(self,engine):return None
    def btc_blocks(self,signal):return False
    def risk_fraction(self,equity):return self._entry_risk
    def enter(self,signal,quotes,marks):
        if len(self.positions)>=self.slots:return
        equity=self.equity(marks,'o')
        if equity<=0:return
        floor=max(campaign.CAPITAL*.8,self.peak*.8,self.day_open*.94)
        reserve=sum(p.quantity*(max(0.,p.signal.side*(marks[s]['o']-p.stop*(1-p.signal.side*campaign.SLIP)))+campaign.TAKER*p.stop) for s,p in self.positions.items())
        self._entry_risk=min(self.risk,max(0.,.8*(equity-floor)-reserve)/equity)
        if self._entry_risk<=0:return
        super().enter(signal,quotes,marks)
    def observe(self,value,at,peak=True):
        self.last_equity=value
        if peak:self.peak=max(self.peak,value)
        self.drawdown=max(self.drawdown,(self.peak-value)/self.peak)
        if value<=max(campaign.CAPITAL*.8,self.peak*.8):
            self.failure='PERSONAL_PEAK_GUARD';self.failure_at=at;self.failure_equity=value
        elif value<=self.day_open*.94:self.paused=True
    def step(self,at):
        self.at=at
        quotes,marks=self.tape.prices(at)
        self.month=campaign.iso(at)[:7];day=at//DAY
        if self.day!=day:self.day,self.day_open,self.paused=day,self.equity(marks,'o'),False
        self.fund(marks);self.opening_stops(quotes)
        for sym,p in list(self.positions.items()):
            if at-p.opened>=(192*4*data.HOUR if p.signal.engine==PERSONAL_H4 else 72*data.HOUR):self.exit(sym,quotes[sym]['o'],at,'TIME')
        self.observe(self.equity(marks,'o'),at)
        if self.failure:return
        if self.paused:self.flatten(quotes,'o',at,'DAILY_GUARD')
        else:
            for signal in self.signals.get(at,()):self.enter(signal,quotes,marks)
        self.observe(self.adverse_bound(quotes,marks),at+data.HOUR,peak=False)
        if self.failure:return
        self.interval_exits(quotes,at+data.HOUR)
        self.observe(self.equity(marks,'c'),at+data.HOUR)
        self.monthly['ending_balance']=self.balance;self.monthly['ending_equity']=self.last_equity
def personal_screen(tape,novel,trail,ordered,widths):
    h4=personal_h4(tape,ordered)
    rows=[]
    for width in widths:
        universe=set(ordered[:width])
        for name in (PERSONAL_H4,*NEW):
            offers=rows_for(h4 if name==PERSONAL_H4 else novel,universe,(name,))
            for slots in (1,2):
                for cost,slip in [('base',.0005),('adverse',.001)]:
                    campaign.TAKER,campaign.SLIP=.0006,slip
                    for label,a,b in [('2025',START,data.epoch('2026-01-01')),('2026',data.epoch('2026-01-01'),END)]:
                        account=PersonalProxy(tape,offers,trail,a,b,'FUNDED',slots=slots,risk=.02 if name==PERSONAL_H4 else .01)
                        x=account.run()
                        days=len({e['at']//DAY for e in x['entries']})
                        row={'book':name,'width':width,'slots':slots,'cost':cost,'period':label,'entries':len(x['entries']),'active_days':days,'entries_per_day':len(x['entries'])/((b-a)/DAY),'marked_return_pct':100*(x['equity']/campaign.CAPITAL-1),'drawdown_pct':100*x['drawdown'],'failure':x['failure'],'months':x['months']}
                        rows.append(row);print('PERSONAL',name,width,slots,cost,label,row['entries'],row['marked_return_pct'],row['drawdown_pct'],flush=True)
    return rows

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--width',type=int,choices=(10,30),required=True);ap.add_argument('--out',required=True);args=ap.parse_args()
    symbols=tuple(SYMBOL_UNIVERSE)+EXTRA[:args.width-10]
    data.MONTHS=tuple(m for m in data.MONTHS if m<'2026-11')
    data.main(symbols)
    source,manifest=data.load_campaign(symbols,variable_funding=True)
    tape=campaign.Tape(source,symbols)
    base,trail=baseline(tape,symbols)
    novel=new_signals(tape,symbols)
    all_offers={at:[*base.get(at,()),*novel.get(at,())] for at in sorted(set(base)|set(novel))}
    # Rank additional symbols by prior October 2024 turnover, fixed before
    # the first trading date. Core ten retained for matched comparison.
    warm_end=data.epoch('2024-11-01')
    ordered=tuple(SYMBOL_UNIVERSE)+tuple(sorted(symbols[10:],key=lambda s:-sum(b['c']*b['v'] for at,b in tape.trade[s].items() if at<warm_end)))
    starts=tuple(range(START,END-90*DAY+1,7*DAY))
    # Chronological non-overlap between development starts and later evaluation starts.
    split=data.epoch('2026-01-01')
    train=tuple(s for s in starts if s+90*DAY<=split)
    transfer=tuple(s for s in starts if s>=split)
    profiles=load_profiles()
    books={'cell47':tuple(ENGINES),**{x:(x,) for x in NEW},**{x+'_plus_cell47':(*ENGINES,x) for x in NEW}}
    if args.width==30:books={'cell47':tuple(ENGINES)}
    widths=(10,) if args.width==10 else (15,20,30)
    results=[]
    for width in widths:
        universe=set(ordered[:width])
        for book,engines in books.items():
            offers=rows_for(all_offers,universe,engines)
            for firm in ('CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL'):
                for tier,scale,cap in [('retained',1.,False),('headroom_75',.75,True),('headroom_50',.50,True)]:
                    profile=deepcopy(profiles[firm])
                    for stage in profile['eval_targets']:
                        profile['risk_per_trade'][stage]*=scale
                        profile['evaluation_ramp']['sprint_risk'][stage]*=scale
                    profile['research_headroom']=cap
                    for cost,slip in [('base',.0005),('adverse',.001)]:
                        campaign.TAKER,campaign.SLIP=.0006,slip
                        tr=[evaluation_row(Discovery,tape,offers,trail,s,profile) for s in train]
                        te=[evaluation_row(Discovery,tape,offers,trail,s,profile) for s in transfer]
                        r={'firm':firm,'book':book,'width':width,'symbols':sorted(universe),'tier':tier,'cost':cost,'train':summarize(tr,len(profile['eval_targets'])),'transfer':summarize(te,len(profile['eval_targets'])),'cohorts':tr+te}
                        results.append(r)
                        print('EVAL',firm,book,width,tier,cost,r['train'],r['transfer'],flush=True)
    output=Path(args.out);output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps({'schema':'phase2-discovery/v1','source_manifest':manifest,'results':results,'raw_new_counts':dict(Counter(o.engine for g in novel.values() for o in g)),'limitations':'Development proxy; overlapping cohorts, provider parity absent, no live release. Breadth uses fixed candidate set not full market universe.'},allow_nan=False))
    # Only select nominees on training results at both friction levels.
    # Transfer is reported, never used to optimize the nomination.
    candidates=[]
    for r in results:
        if r['cost']!='base':continue
        stress=next(x for x in results if x['cost']=='adverse' and all(x[k]==r[k] for k in ('firm','book','width','tier')))
        a,b=r['train'],stress['train']
        if a['completed'] and b['completed']:
            candidates.append((min(a['completed'],b['completed']),min(a['by_day']['30'],b['by_day']['30']),r,stress))
    nominees=[]
    for firm in ('CFT_2STEP','HYRO_BYBIT_2STEP','BREAKOUT_1STEP_MANUAL'):
        subset=[x for x in candidates if x[2]['firm']==firm]
        if not subset:continue
        _,_,r,stress=max(subset,key=lambda x:(x[0],x[1]))
        offers=rows_for(all_offers,set(r['symbols']),books[r['book']])
        for cost,slip in [('base',.0005),('adverse',.001)]:
            campaign.TAKER,campaign.SLIP=.0006,slip
            profile=deepcopy(profiles[firm]);profile['payout_harvest']={'mid_month':.05,'month_end_min':.05}
            fo=[funded_candidate(tape,offers,trail,s,min(s+30*DAY,END),profile) for s in MONTH_STARTS if s+30*DAY<=END]
            row={'firm':firm,'book':r['book'],'width':r['width'],'tier':r['tier'],'cost':cost,'monthly_starts':len(fo),'with_modeled_withdrawal':sum(bool(x['payouts']) for x in fo),'cohorts':fo,'note':'Same entry and exit identity, separate funded risk wrapper.'}
            nominees.append(row);print('FUNDED_NOMINEE',firm,r['book'],r['width'],cost,row['with_modeled_withdrawal'],len(fo),flush=True)
    output.with_name(output.stem+'-funded.json').write_text(json.dumps(nominees,allow_nan=False))
    instant=[]
    for book,engines in books.items():
        offers=rows_for(all_offers,set(ordered),engines)
        for cost,slip in [('base',.0005),('adverse',.001)]:
            campaign.TAKER,campaign.SLIP=.0006,slip
            cohort=[]
            for start in MONTH_STARTS:
                if start+90*DAY>END:continue
                sim=DiscoveryInstant(tape,offers,trail,start,start+90*DAY,'FUNDED',risk=.0035)
                x=sim.run()
                cohort.append({'start':start,'days_to_review':(sim.target_at-start)/DAY if sim.target_at is not None else None,'failure':x['failure'],'balance':x['balance'],'drawdown':x['drawdown'],'qualifying_days':len(sim.qualifying_days)})
            row={'book':book,'cost':cost,'width':args.width,'starts':len(cohort),'by30':sum(x['days_to_review'] is not None and x['days_to_review']<=30 for x in cohort),'by90':sum(x['days_to_review'] is not None for x in cohort),'cohorts':cohort}
            instant.append(row);print('INSTANT',book,cost,args.width,row['by30'],row['by90'],row['starts'],flush=True)
    output.with_name(output.stem+'-instant.json').write_text(json.dumps(instant,allow_nan=False))
    personal=personal_screen(tape,novel,trail,ordered,(3,10) if args.width==10 else (15,20,30))
    output.with_name(output.stem+'-personal.json').write_text(json.dumps({'results':personal,'limitations':'Hourly-marked research proxy; H4 stop relative to fill, not exact 15m release parity. No mixed product, no provider execution.'},allow_nan=False))

if __name__=='__main__':main()
