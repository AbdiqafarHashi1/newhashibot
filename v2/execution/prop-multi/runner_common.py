"""Shared closed-candle feeder and restart-safe bridge for the prop planner."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from time import sleep, time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0,str(ROOT/'scripts/execution'))
import crypto_prop_admin as admin
from prop_state_io import exclusive, read_state, save_atomic

HOUR = 3600
SYMBOLS = admin.SYMBOL_UNIVERSE


class SkipEntry(ValueError):
    """A draft was rejected locally before transmission."""


def dec(value):
    result = Decimal(str(value))
    if not result.is_finite():
        raise ValueError('Non-finite provider value')
    return result


def quantize(value, step, *, up=False):
    value, step = dec(value),dec(step)
    if value < 0 or step <= 0:
        raise ValueError('Invalid provider step or value')
    units = (value/step).to_integral_value(rounding=ROUND_CEILING if up else ROUND_FLOOR)
    return units*step


def lot_or_qty(value, step, minimum, maximum):
    result = quantize(min(dec(value),dec(maximum)),step)
    if result <= 0 or result < dec(minimum):
        raise SkipEntry('Size below broker minimum after rounding down')
    return result


def split_half(quantity, step, minimum, *, position_open=False):
    quantity = dec(quantity)
    half = quantize(quantity/2,step)
    if half*2 != quantity or half < dec(minimum):
        if position_open:
            raise ValueError('Confirmed position cannot be divided into two exact venue lots')
        raise SkipEntry('C2 size must split into two valid, equal venue lots')
    return half


def equal_lot_quantity(quantity, step, minimum):
    # Align entry size to two venue increments before submitting a C2 order.
    total = quantize(quantity,2*dec(step))
    split_half(total,step,minimum)
    return total


def level(value, tick, side):
    return quantize(value,tick,up=side=='long')


def fmt(value):
    return format(dec(value),'f')


def position_key(order):
    return sha256(order.encode()).hexdigest()[:20]


def stop_protected(position):
    return position.get('stop_loss',0)>0


def read_config(path):
    config = json.loads(path.read_text(encoding='utf-8-sig'))
    if config['environment'] not in ('demo','testnet','live'):
        raise ValueError('Invalid venue environment')
    admin.number(config['starting_balance'],.01)
    return config


def request_json(host,path,fields=None,*,payload=None,headers=None):
    query = urlencode(fields or {})
    req = Request(host+path+('?' + query if query else ''),data=payload,headers=headers or {})
    with urlopen(req,timeout=10) as response:
        return json.load(response)


class BinanceMarket:
    HOST = 'https://fapi.binance.com'

    def __init__(self,count=2000,get=request_json):
        if type(count) is not int or not 1800<=count<=2800:
            raise ValueError('Set 1800–2800 closed hourly candles')
        self.count,self.get,self.boundary,self.frames = count,get,0,None

    def symbol_frame(self,symbol,boundary):
        prior = (self.frames or {}).get(symbol,[])
        start = boundary-self.count*HOUR
        available = {b['t']:b for b in prior if start<=b['t']<boundary}
        cursor = max(available,default=start-HOUR)+HOUR
        if available and min(available)!=start:
            available,cursor = {},start
        while cursor<boundary:
            count = min(1000,(boundary-cursor)//HOUR)
            rows = self.get(self.HOST,'/fapi/v1/klines',dict(symbol=symbol,interval='1h',
                startTime=cursor*1000,endTime=(cursor+count*HOUR)*1000-1,limit=count))
            if not isinstance(rows,list) or len(rows)!=count:
                raise ValueError('Binance candle page is incomplete')
            for i,row in enumerate(rows):
                at = cursor+i*HOUR
                if row[0] != at*1000 or row[6] != (at+HOUR)*1000-1:
                    raise ValueError('Non-contiguous or unclosed Binance data')
                available[at] = dict(t=at,o=float(row[1]),h=float(row[2]),l=float(row[3]),
                                     c=float(row[4]),v=float(row[5]))
            cursor += count*HOUR
        return [available[at] for at in range(start,boundary,HOUR)]

    def hour(self,now):
        boundary = now//HOUR*HOUR
        if now<boundary+5 or self.boundary==boundary:
            return self.frames
        if boundary*1000>self.get(self.HOST,'/fapi/v1/time')['serverTime']:
            raise ValueError('Waiting for confirmed Binance boundary')
        with ThreadPoolExecutor(max_workers=4) as pool:
            result = list(pool.map(lambda symbol:self.symbol_frame(symbol,boundary),SYMBOLS))
        self.frames,self.boundary = dict(zip(SYMBOLS,result)),boundary
        return self.frames

    def mark(self,symbol,now):
        row = self.get(self.HOST,'/fapi/v1/premiumIndex',{'symbol':symbol})
        if row['symbol']!=symbol or abs(now-int(row['time'])/1000)>30:
            raise ValueError('Stale Binance mark')
        return admin.number(float(row['markPrice']),1e-12)


def credit_profit(starting,target,booked_daily):
    """Credit closed results only. Losses remain uncapped."""
    cap = .4*starting*target
    return sum(min(float(net),cap) for net in booked_daily)


def utc_month(at):
    dt = datetime.fromtimestamp(at,timezone.utc)
    return int(dt.replace(day=1,hour=0,minute=0,second=0,microsecond=0).timestamp())


def desired_preset(path,venue):
    manifest = read_state(HERE/'gui_bridge_presets.json')
    chosen = read_state(path)
    if not isinstance(chosen,dict):
        raise ValueError('Select a preset and stage in the GUI or preset file')
    profile,stage = chosen['firm_profile'],chosen['account_stage']
    spec = next((row for row in manifest['presets'] if row['firm_profile']==profile),None)
    if spec is None or spec['runner']!=venue or stage not in spec['stages']:
        raise ValueError('Preset and stage are incompatible with the runner')
    return profile,stage


def selection_changed(profile,stage,state):
    return (
        (profile,stage)!=(state['firm_profile'],state['account_stage'])
        or admin.fingerprint(admin.selection(profile,stage))!=state['profile_hash']
    )


class Runner:
    """One writer per account lane. Broker acknowledgments are confirmed from venue truth."""
    def __init__(self,venue,config,root,*,submit=False,allow_live=False,feed=None):
        self.venue,self.config,self.root = venue,config,root.resolve()
        self.submit,self.allow_live,self.market = submit,allow_live,feed or BinanceMarket(config.get('warmup',2000))
        self.journal_path,self.planner_path = self.root/'journal.json',self.root/'planner.json'
        self.status_path = self.root/'status.json'
        self.now = lambda:int(time())
        self.book = None

    def save(self):
        save_atomic(self.journal_path,self.book)

    def bind(self,account):
        if account['environment']=='LIVE' and not self.allow_live:
            raise ValueError('Live account requires explicit live mode')
        key = dict(account_id=account['account_id'],environment=account['environment'],
                   starting_balance=self.config['starting_balance'],submit=self.submit)
        if self.book is None:
            self.book = dict(binding=key,actions={},positions={},closed=[],acks=[],rollover=None)
            self.save()
        if self.book['binding']!=key:
            raise ValueError('Account, environment or write mode mismatches this runtime directory')

    def reconcile(self,positions):
        for symbol, observed in positions.items():
            if symbol not in self.book['positions']:
                pending = [item['draft'] for item in self.book['actions'].values()
                           if item['status']=='sent' and item['draft']['action']=='ENTRY'
                           and item['draft']['symbol']==symbol]
                if len(pending)!=1 or not self.venue.owns(observed,pending[0]):
                    raise ValueError('Unowned broker inventory')
                intent = pending[0]
                if not stop_protected(observed):
                    raise ValueError('Observed entry has no native stop. Check the account immediately')
                direction = 1 if intent['side']=='long' else -1
                if (observed['side']!=intent['side'] or observed['quantity']>intent['quantity']*(1+1e-8)
                        or direction*(observed['stop_loss']-intent['stop_loss'])<-1e-9):
                    raise ValueError('Observed position exceeds approved size or stop, or has the wrong side')
                self.book['positions'][symbol] = dict(
                    id=observed['position_id'],started=intent['as_of'],intent=intent,
                    initial_qty=observed['quantity'],entry=observed['entry_price'],
                    initial_stop=observed['stop_loss'],favorable=observed['entry_price'])
                self.save()
            record = self.book['positions'][symbol]
            side = 1 if observed['side']=='long' else -1
            if (observed['position_id']!=record['id'] or observed['side']!=record['intent']['side']
                    or observed['quantity']>record['initial_qty']*(1+1e-8) or not stop_protected(observed)
                    or side*(observed['stop_loss']-record['initial_stop']) < -1e-9):
                raise ValueError('Inventory or native protection has diverged')
            record['favorable'] = side*max(side*record['favorable'],side*observed['mark'])
        closed = []
        for symbol,item in list(self.book['positions'].items()):
            if symbol in positions:
                continue
            event = self.venue.closed(item)
            if event is None:
                continue
            closed.append((symbol,event))
        for symbol,event in sorted(closed,key=lambda row:(row[1]['closed_at'],row[1]['position_id'])):
            if self.book['closed'] and event['closed_at']<self.book['closed'][-1]['closed_at']:
                raise ValueError('Out-of-order provider closure requires reconciliation')
            if any(row['position_id']==event['position_id'] for row in self.book['closed']):
                raise ValueError('Duplicate provider position closure')
            event['opened_at'] = self.book['positions'][symbol]['started']
            event['sequence'] = len(self.book['closed'])+1
            self.book['closed'].append(event)
            del self.book['positions'][symbol]
        self.save()

    def acknowledge(self,entry):
        entry['status'] = 'done'
        if not entry.get('internal'):
            self.book['acks'].append(entry['draft']['id'])
        self.save()

    def resolve(self,positions):
        unresolved = False
        for action in self.book['actions'].values():
            if action['status']!='sent':
                continue
            draft = action['draft']
            position = positions.get(draft.get('symbol'))
            if draft['action']=='ENTRY':
                result = position is not None and self.venue.owns(position,draft) and stop_protected(position)
            elif draft['action']=='CLOSE':
                result = position is None and any(c['position_id']==draft['position_id'] for c in self.book['closed'])
            elif draft['action']=='REPLACE_STOP':
                side = 1 if draft['side']=='long' else -1
                result = bool(position and side*(position['stop_loss']-action.get('stop',draft['stop_loss']))>=-1e-9)
            else:
                result = self.venue.action_proven(draft,position)
            if not position and draft['action'] in ('TP1','TP1_ARM','REPLACE_STOP'):
                result |= any(c['position_id']==draft['position_id'] for c in self.book['closed'])
            if result:
                self.acknowledge(action)
            else:
                unresolved = True
        return unresolved

    def send(self,draft,*,internal=False):
        if draft['id'] in self.book['actions']:
            return False
        action = dict(draft=draft,status='sent',internal=internal)
        self.book['actions'][draft['id']] = action
        self.save()
        if not internal and draft['action']=='ENTRY' and self.now()-draft['as_of']>30:
            action['not_sent'] = 'Entry decision is stale at dispatch'
            self.acknowledge(action)
            return False
        if not self.submit or draft['action'] in ('STAGE_REVIEW','PAYOUT_REVIEW'):
            self.acknowledge(action)
            return False
        try:
            result = self.venue.execute(draft,self.market)
            if isinstance(result,dict):
                action.update(result)
                self.save()
        except SkipEntry as error:
            # SkipEntry is reserved for a locally rejected, never-transmitted action.
            action['not_sent'] = str(error)
            self.acknowledge(action)
            return False
        return True

    def position_snapshot(self,positions):
        result = []
        for symbol,p in positions.items():
            r = self.book['positions'][symbol]
            if r['intent']['exit_policy']['target_fraction']==.5 and not r.get('tp1_filled'):
                r['tp1_filled'] = self.venue.tp1_filled(p,r)
            result.append(dict(symbol=symbol,position_id=p['position_id'],venue_symbol=p['venue_symbol'],
                               side=p['side'],quantity=p['quantity'],entry_price=r['entry'],
                               stop_loss=p['stop_loss'],favorable_price=r['favorable'],
                               strategy=r['intent']['strategy'],tp1_filled=r.get('tp1_filled',False)))
        return result

    def protection(self,positions):
        for symbol,position in positions.items():
            item = self.book['positions'][symbol]
            if item['intent']['exit_policy']['target_fraction']!=.5:
                continue
            draft = self.venue.next_protection(position,item,self.book['actions'])
            if draft:
                return self.send(draft,internal=True)
        return False

    def tick(self):
        with exclusive(self.journal_path), exclusive(self.planner_path):
            self.book = read_state(self.journal_path)
            profile,stage = desired_preset(self.root/'selection.json',self.venue.name)
            state = read_state(self.planner_path)
            now = self.now()
            account = self.venue.account()
            self.bind(account)
            if hasattr(self.venue,'bind_book'):
                self.venue.bind_book(self.book)
            positions = self.venue.positions()
            self.reconcile(positions)
            if self.resolve(positions) or set(self.book['positions'])-positions.keys():
                self.status('Awaiting authoritative broker reconciliation')
                return
            # Resume a persisted planner draft if the process stopped before
            # copying it to the execution journal. Expired entries are dropped.
            if state:
                for order in (state.get('last_result') or {}).get('orders',()):
                    if order['id'] in self.book['actions']:
                        continue
                    if (order['action'] not in ('STAGE_REVIEW','PAYOUT_REVIEW') and now-order['as_of']>30
                            or order['action']=='ENTRY' and selection_changed(profile,stage,state)):
                        action = dict(draft=order,status='not_sent',not_sent='Expired draft or selection change')
                        self.book['actions'][order['id']] = action
                        self.acknowledge(action)
                    elif self.send(order):
                        self.status('Submitted recovered draft')
                        return
            requested = (profile,stage)
            active = (state['firm_profile'],state['account_stage']) if state else requested
            # Keep old account rules supervising inventory during a GUI change.
            switching = state and selection_changed(profile,stage,state)
            flat = not positions and self.venue.pending()==0
            caught_up = (not state or state['closed_sequence']==len(self.book['closed'])
                         and set(state['pending_ids'])<=set(self.book['acks']))
            ready = flat and caught_up
            active_profile, active_stage = active if switching and not ready else requested
            if switching and ready and stage!=active[1]:
                anchor = self.config.get('stage_started_at_by_stage',{}).get(stage)
                if type(anchor) is not int or not state.get('runner_stage_started_at',0)<anchor<=now:
                    self.status('Stage switch requires the new verified account-stage start')
                    active_profile,active_stage = active
                    ready = False
            try:
                args = self.venue.snapshot_inputs(account,active_profile,active_stage,now,self.book)
            except (ValueError,OSError):
                if self.submit:
                    self.protection(positions)
                raise
            self.save()
            snapshot = dict(account,**args,as_of=now,starting_balance=self.config['starting_balance'],
                            positions=self.position_snapshot(positions),pending_orders=self.venue.pending(),
                            closed_sequence=len(self.book['closed']),
                            closed_since_cursor=self.book['closed'][state['closed_sequence'] if state else 0:],
                            ack_ids=list(set(self.book['acks']) & set(state.get('pending_ids',[]))) if state else [])
            if state is None or switching:
                if ready and snapshot['pending_orders']==0:
                    state = admin.select_profile(state,
                        dict(firm_profile=profile,account_stage=stage,expected_revision=state['revision'] if state else 0,
                             snapshot=snapshot),now,allow_live=self.allow_live)
                    state['runner_stage_started_at'] = self.config.get('stage_started_at_by_stage',{}).get(
                        stage,self.config.get('stage_started_at',now))
                    save_atomic(self.planner_path,state)
                elif state is None:
                    raise ValueError('Enroll the runner while the account is flat')
                # A requested preset change must not generate more old-preset entries.
                if selection_changed(profile,stage,state):
                    snapshot['provider_entries_allowed'] = False
            boundary = now//HOUR*HOUR
            # Check account guard/harvest on every tick, even without the public feed.
            req = dict(expected_revision=state['revision'],snapshot=snapshot)
            month_end = utc_month(now)
            if 0 <= now-month_end <= 60:
                req['month_end_at'] = month_end
            if self.market.boundary!=boundary and now>=boundary+5:
                try:
                    self.market.hour(now)
                except Exception:
                    self.status('Market feed not ready; managing existing native protection')
            if self.market.boundary==boundary and now>=boundary+5 and state['last_signal_at']<boundary:
                quotes,blocked = self.venue.quotes(now,self.market,open_symbols=positions)
                # Required quotes for active C2 runners must exist before sending the frame.
                needed = {p['symbol'] for p in snapshot['positions'] if p.get('tp1_filled') and boundary%(4*HOUR)==0}
                if needed<=quotes.keys():
                    req.update(market=self.market.frames,quotes=quotes,blocked_entry_symbols=sorted(blocked))
            if now<=state['as_of'] and state['last_result'] is not None:
                return
            result = admin.plan(state,req,now,allow_live=self.allow_live)
            save_atomic(self.planner_path,state)
            self.save()
            if (self.submit and all(order['action']=='ENTRY' for order in result['orders'])
                    and self.protection(positions)):
                self.status('Native protection action pending confirmation',result)
                return
            for order in result['orders']:
                if self.send(order):
                    self.status('Broker submission pending confirmation',result)
                    return
            self.status('Monitoring' if self.submit else 'Dry run',result)

    def status(self,message,result=None):
        previous = read_state(self.status_path) or {}
        save_atomic(self.status_path,dict(at=self.now(),message=message,submit=self.submit,
                                         latest=result if result is not None else previous.get('latest')))


def run_cli(provider,name):
    parser = ArgumentParser()
    parser.add_argument('--config',type=Path,required=True)
    parser.add_argument('--runtime-dir',type=Path,required=True)
    parser.add_argument('--once',action='store_true')
    parser.add_argument('--check',action='store_true',help='Validate the preset and config offline')
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--dry-run',action='store_true',help='Read venue only and acknowledge simulated drafts')
    modes.add_argument('--submit',action='store_true',help='Allow broker orders on the bound account')
    parser.add_argument('--allow-live',action='store_true',help='Authorize the configured LIVE environment')
    args = parser.parse_args()
    config = read_config(args.config)
    if config['environment']=='live' and not args.allow_live:
        parser.error('For a live account explicitly add --allow-live')
    if args.allow_live and config['environment']!='live':
        parser.error('--allow-live requires environment=live')
    profile,stage = desired_preset(args.runtime_dir/'selection.json',name)
    if args.check:
        print(f'{profile}/{stage}, {config["environment"]}, offline validation OK')
        return
    runner = Runner(provider(config),config,args.runtime_dir,submit=args.submit,allow_live=args.allow_live)
    identity = admin.identifier(runner.venue.account()['account_id'])
    lease = Path.home()/'.hashibridge-prop-locks'/(identity+'.json')
    with exclusive(lease):
        while True:
            try:
                runner.tick()
            except Exception as error:
                # SDK/HTTP failures may carry private provider details.
                message = str(error) if type(error) in (ValueError,SkipEntry) else type(error).__name__
                runner.status('Blocked: '+message)
                print('Blocked: '+message,flush=True)
                if args.once:
                    raise SystemExit(1) from None
            if args.once:
                return
            sleep(3)
