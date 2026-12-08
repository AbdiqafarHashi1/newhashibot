"""Windows MT5 venue for the multi-firm prop runner."""
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import re
from time import time

from runner_common import (
    SYMBOLS, SkipEntry, dec, equal_lot_quantity, level, lot_or_qty, position_key,
    read_state, run_cli, split_half, utc_month,
)

MAGIC = 697205
MT5_ROOTS = dict(zip(SYMBOLS,('BTCUSD','ETHUSD','SOLUSD','XRPUSD','BNBUSD','DOGEUSD',
                            'AVAXUSD','LINKUSD','SUIUSD','ADAUSD')))


def map_symbols(suffix='', overrides=None):
    if not re.fullmatch(r'[A-Za-z0-9._-]{0,12}',suffix) or set(overrides or {})-set(SYMBOLS):
        raise ValueError('Invalid broker symbol suffix or mapping')
    result = {symbol:(overrides or {}).get(symbol,base+suffix) for symbol,base in MT5_ROOTS.items()}
    if len(set(result.values()))!=len(SYMBOLS) or any(
            not re.fullmatch(r'[A-Za-z0-9._-]{1,32}',name) for name in result.values()):
        raise ValueError('Invalid or ambiguous broker symbol mapping')
    return result


def mt5_lots(base_units,contract_size,step,minimum,maximum,*,split=False):
    size = dec(contract_size)
    if size<=0:
        raise ValueError('Invalid MT5 trade contract size')
    lots = lot_or_qty(dec(base_units)/size,step,minimum,maximum)
    return equal_lot_quantity(lots,step,minimum) if split else lots


def basis_ok(bid,ask,mark):
    return 0<bid<=ask and mark>0 and max(abs(bid-mark),abs(ask-mark),ask-bid)/mark<=.0035


def day_anchor(now):
    cutoff = now//86400*86400+5*60
    return cutoff if now>=cutoff else cutoff-86400


def comment(draft):
    return 'hb'+position_key(draft['id'])


def cash(deal):
    return sum(float(getattr(deal,key,0.)) for key in ('profit','commission','swap','fee'))


def check_rows(value):
    if value is None:
        raise ValueError('MT5 did not return complete broker evidence')
    return value


class Mt5Venue:
    name = 'mt5'

    def __init__(self,config,mt5=None):
        if config['environment']=='testnet':
            raise ValueError('MT5 supports broker demo and live accounts')
        if mt5 is None:
            import MetaTrader5 as mt5
        self.api,self.config = mt5,config
        self.mapping = map_symbols(config.get('symbol_suffix',''),config.get('symbols'))
        self.reverse = {venue:symbol for symbol,venue in self.mapping.items()}
        terminal = Path(config['terminal_path'])
        if not terminal.is_file() or not mt5.initialize(str(terminal),portable=config.get('portable',True)):
            raise ValueError('MT5 initialization failed; check the dedicated, logged-in terminal')
        self.account()

    def account(self):
        acc = check_rows(self.api.account_info())
        mode = 'DEMO' if acc.trade_mode==self.api.ACCOUNT_TRADE_MODE_DEMO else 'LIVE'
        if (str(acc.login)!=str(self.config['login']) or acc.server!=self.config['server']
                or acc.currency!='USD' or mode!=self.config['environment'].upper()):
            raise ValueError('MT5 login, server, currency or environment does not match the bound account')
        return dict(account_id='mt5-'+sha256(f'{acc.server}:{acc.login}'.encode()).hexdigest()[:24],
                    environment=mode,equity=float(acc.equity),balance=float(acc.balance))

    def info(self,name):
        if not self.api.symbol_select(name,True):
            raise ValueError('Mapped MT5 symbol is unavailable')
        item = check_rows(self.api.symbol_info(name))
        if str(item.currency_profit)!='USD' or item.trade_contract_size<=0 or item.trade_tick_size<=0:
            raise ValueError('MT5 symbol must have USD profit and valid contract/tick specs')
        return item

    def tick(self,name,now):
        tick = check_rows(self.api.symbol_info_tick(name))
        if abs(now-tick.time)>30 or not 0<tick.bid<=tick.ask:
            raise ValueError('MT5 symbol quote stale or invalid')
        return tick

    def positions(self):
        result = {}
        for p in check_rows(self.api.positions_get()):
            symbol = self.reverse.get(p.symbol)
            if not symbol or symbol in result:
                raise ValueError('Dedicated MT5 terminal contains unknown or multiple same-symbol positions')
            size = self.info(p.symbol).trade_contract_size
            result[symbol] = dict(position_id=str(p.identifier),ticket=int(p.ticket),venue_symbol=p.symbol,
                comment=p.comment,magic=p.magic,side='long' if p.type==self.api.POSITION_TYPE_BUY else 'short',
                quantity=float(p.volume*size),venue_qty=float(p.volume),entry_price=float(p.price_open),
                mark=float(p.price_current),stop_loss=float(p.sl))
        return result

    def pending(self):
        return len(check_rows(self.api.orders_get()))

    def owns(self,position,draft):
        return position['magic']==MAGIC and position['comment']==comment(draft)

    def deal_interval(self,start,end):
        utc = lambda t:datetime.fromtimestamp(t,timezone.utc)
        return check_rows(self.api.history_deals_get(utc(start),utc(end)))

    def deals(self,record):
        return check_rows(self.api.history_deals_get(position=int(record['id'])))

    def snapshot_inputs(self,account,profile,stage,now,book):
        if profile=='BRIGHT_2STEP':
            truth = read_state(Path(self.config['provider_snapshot']))
            if (not isinstance(truth,dict) or truth.get('account_id')!=account['account_id']
                    or truth.get('provider_contract')!='BRIGHT_2STEP_CURRENT' or not 0<=now-truth['as_of']<=300):
                raise ValueError('Fresh account-bound Bright provider snapshot required')
            day = int(truth['day_open_at'])
            fields = {key:truth[key] for key in ('provider_contract','day_open_equity','day_open_balance',
                'provider_profitable_days','provider_payout_cycle_first_trade_at','provider_funded_entry_allowed')
                      if key in truth}
        else:
            day = day_anchor(now)
            fields = dict(day_open_balance=account['balance']-sum(cash(d) for d in self.deal_interval(day,now)))
        boundary = utc_month(now)
        closing = now-boundary<=60
        start = utc_month(boundary-1) if closing else boundary
        net = sum(cash(d) for d in self.deal_interval(start,now)
                  if d.type in (self.api.DEAL_TYPE_BUY,self.api.DEAL_TYPE_SELL)
                  and (not closing or d.time<boundary))
        positions = self.positions()
        return dict(**fields,day_open_at=day,booked_month_profit=net,
                    gross_notional=sum(p['quantity']*p['mark'] for p in positions.values()))

    def quotes(self,now,market,*,open_symbols):
        quotes,blocked = {},set()
        for symbol,name in self.mapping.items():
            try:
                self.info(name)
                tick = self.tick(name,now)
                quotes[symbol] = dict(venue_symbol=name,reference=(tick.ask+tick.bid)/2,observed_at=now)
                if symbol not in open_symbols and not basis_ok(tick.bid,tick.ask,market.mark(symbol,now)):
                    blocked.add(symbol)
            except (ValueError,OSError):
                blocked.add(symbol)
        return quotes,blocked

    def filling(self,info):
        if info.filling_mode & 1:
            return self.api.ORDER_FILLING_FOK
        if info.filling_mode & 2:
            return self.api.ORDER_FILLING_IOC
        if info.trade_exemode == self.api.SYMBOL_TRADE_EXECUTION_MARKET:
            raise ValueError('No market-execution filling strategy supported')
        return self.api.ORDER_FILLING_RETURN

    def transmit(self,request):
        # Reassert terminal identity immediately before each side effect.
        self.account()
        result = self.api.order_send(request)
        if result is None or result.retcode not in (self.api.TRADE_RETCODE_DONE,self.api.TRADE_RETCODE_PLACED,
                                                     self.api.TRADE_RETCODE_DONE_PARTIAL):
            raise RuntimeError('MT5 order was not confirmed')

    def execute(self,draft,market):
        symbol,name,action = draft['symbol'],draft['venue_symbol'],draft['action']
        if self.mapping.get(symbol)!=name:
            raise ValueError('Draft MT5 symbol differs from the configured binding')
        info,tick,api = self.info(name),self.tick(name,int(time())),self.api
        long = draft['side']=='long'
        if action=='ENTRY':
            if symbol in self.positions() or not basis_ok(tick.bid,tick.ask,market.mark(symbol,int(time()))):
                raise SkipEntry('MT5 position already open or live spread/basis exceeds 0.35%')
            quote = tick.ask if long else tick.bid
            distance = abs(draft['estimated_fill']-draft['stop_loss'])
            stop = level(draft['stop_loss'],info.trade_tick_size,draft['side'])
            actual = (dec(quote)-stop)*(1 if long else -1)
            minimum = dec(info.point)*int(info.trade_stops_level)
            if actual<=0 or actual<minimum or actual>dec(distance)*dec('1.02'):
                raise SkipEntry('MT5 quote drift or broker stop-distance limit')
            c2 = draft['exit_policy']['target_fraction']==.5
            approved = dec(draft['quantity'])*min(dec(1),dec(distance)/actual)
            size = mt5_lots(approved,info.trade_contract_size,info.volume_step,
                            info.volume_min,info.volume_max,split=c2)
            target = level(dec(quote)+(1 if long else -1)*actual*dec(draft['exit_policy']['target_r']),
                           info.trade_tick_size,draft['side'])
            self.transmit(dict(action=api.TRADE_ACTION_DEAL,symbol=name,volume=float(size),
                type=api.ORDER_TYPE_BUY if long else api.ORDER_TYPE_SELL,price=quote,sl=float(stop),
                tp=0. if c2 else float(target),magic=MAGIC,comment=comment(draft),
                deviation=int(self.config.get('deviation_points',5)),type_filling=self.filling(info)))
        else:
            p = self.positions().get(symbol)
            if not p or p['position_id']!=draft['position_id'] or p['magic']!=MAGIC or p['side']!=draft['side']:
                raise ValueError('Draft no longer matches the owned MT5 position')
            if action=='REPLACE_STOP':
                stop = level(draft['stop_loss'],info.trade_tick_size,p['side'])
                if (long and stop<=dec(p['stop_loss'])) or (not long and stop>=dec(p['stop_loss'])):
                    return {'stop':float(stop)}
                raw = check_rows(api.positions_get(ticket=p['ticket']))
                if len(raw)!=1:
                    raise ValueError('Position changed before stop update')
                self.transmit(dict(action=api.TRADE_ACTION_SLTP,position=p['ticket'],symbol=name,sl=float(stop),
                                   tp=float(raw[0].tp),magic=MAGIC))
                return {'stop':float(stop)}
            if action not in ('CLOSE','TP1'):
                raise ValueError('Unknown MT5 action')
            size = split_half(p['venue_qty'],info.volume_step,info.volume_min,position_open=True) if action=='TP1' else dec(p['venue_qty'])
            self.transmit(dict(action=api.TRADE_ACTION_DEAL,position=p['ticket'],symbol=name,volume=float(size),
                type=api.ORDER_TYPE_SELL if long else api.ORDER_TYPE_BUY,price=tick.bid if long else tick.ask,
                magic=MAGIC,comment=comment(draft),deviation=int(self.config.get('deviation_points',5)),
                type_filling=self.filling(info)))
        return {}

    def closed(self,record):
        deals = self.deals(record)
        outs = [row for row in deals if row.entry in (self.api.DEAL_ENTRY_OUT,self.api.DEAL_ENTRY_OUT_BY)]
        if not outs:
            return None
        size = self.info(record['intent']['venue_symbol']).trade_contract_size
        if sum(d.volume for d in outs)*size<record['initial_qty']*(1-1e-8):
            return None
        return dict(closed_at=max(int(d.time) for d in outs),position_id=record['id'],
                    net=sum(cash(d) for d in deals))

    def action_proven(self,draft,position):
        history = self.deals({'id':draft['position_id']})
        closed = sum(d.volume for d in history if d.comment==comment(draft)
                     and d.entry in (self.api.DEAL_ENTRY_OUT,self.api.DEAL_ENTRY_OUT_BY))
        size = self.info(draft['venue_symbol']).trade_contract_size
        return abs(closed*size-draft['quantity']/2) <= draft['quantity']*1e-8

    def tp1_filled(self,p,record):
        if p['quantity']>record['initial_qty']*.50000001:
            return False
        partial = dict(id='tp1-'+record['intent']['id'],position_id=record['id'],
                       venue_symbol=p['venue_symbol'],quantity=record['initial_qty'])
        return self.action_proven(partial,p)

    def next_protection(self,p,record,actions):
        side = 1 if p['side']=='long' else -1
        draft = {k:p[k] for k in ('position_id','venue_symbol','side','quantity')}
        draft['symbol'] = record['intent']['symbol']
        draft['id'] = 'tp1-'+record['intent']['id']
        target = record['entry']+side*1.5*abs(record['entry']-record['initial_stop'])
        if draft['id'] not in actions and p['quantity']>=record['initial_qty']:
            tick = self.tick(p['venue_symbol'],int(time()))
            if side*((tick.bid if side==1 else tick.ask)-target)>=0:
                return dict(draft,action='TP1')
        if (record.get('tp1_filled') or self.tp1_filled(p,record)) and side*(record['entry']-p['stop_loss'])>0:
            return dict(draft,id='be-'+record['intent']['id'],action='REPLACE_STOP',stop_loss=record['entry'])
        return None


if __name__ == '__main__':
    run_cli(Mt5Venue,'mt5')
