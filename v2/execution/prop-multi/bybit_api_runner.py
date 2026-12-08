"""Bybit UTA linear USDT venue for the multi-firm prop runner."""
from collections import defaultdict
from hashlib import sha256
import os
from pathlib import Path
from time import time

from runner_common import (
    SYMBOLS, SkipEntry, credit_profit, dec, equal_lot_quantity, fmt, level, lot_or_qty,
    position_key, read_state, run_cli, split_half, utc_month,
)

DAY = 86400


def bybit_quantity(value,step,minimum,maximum,*,split=False):
    result = lot_or_qty(value,step,minimum,maximum)
    return equal_lot_quantity(result,step,minimum) if split else result


def bybit_price(value,tick,side):
    return level(value,tick,side)


def order_link(draft):
    return 'hbp-'+position_key(draft['id'])


def label_for_environment(environment):
    return {'demo':(True,False),'testnet':(False,True),'live':(False,False)}[environment]


class BybitVenue:
    name = 'bybit'

    def __init__(self,config,client=None):
        self.config = config
        demo,testnet = label_for_environment(config['environment'])
        env_key = config.get('api_key_env','BYBIT_PROP_API_KEY')
        env_secret = config.get('api_secret_env','BYBIT_PROP_API_SECRET')
        key = os.environ.get(env_key,'')
        digest = sha256(key.encode()).hexdigest()
        if client is None:
            if not key or not os.environ.get(env_secret) or config.get('api_key_sha256')!=digest:
                raise ValueError('Set the dedicated Bybit API environment variables and exact key fingerprint')
            from pybit.unified_trading import HTTP
            client = HTTP(testnet=testnet,demo=demo,api_key=key,api_secret=os.environ[env_secret],
                          timeout=8,max_retries=1,force_retry=False,log_requests=False)
        self.api = client
        self.account_id = 'bybit-'+sha256(f'{config["environment"]}:{digest}'.encode()).hexdigest()[:24]
        self.book = None
        self.rules = {}

    def call(self,fn,**kwargs):
        result = fn(**kwargs)
        if result.get('retCode')!=0 or not isinstance(result.get('result'),dict):
            raise RuntimeError('Bybit did not return complete successful evidence')
        return result['result']

    def pages(self,fn,limit=50,**kwargs):
        cursor,seen = '',set()
        for _ in range(100):
            result = self.call(fn,limit=limit,**kwargs,**({'cursor':cursor} if cursor else {}))
            if not isinstance(result['list'],list):
                raise ValueError('Invalid Bybit page')
            yield from result['list']
            cursor = result.get('nextPageCursor','')
            if not cursor:
                return
            if cursor in seen:
                raise ValueError('Incomplete Bybit cursor traversal')
            seen.add(cursor)
        raise ValueError('Bybit evidence exceeded a complete query')

    def account(self):
        rows = self.call(self.api.get_wallet_balance,accountType='UNIFIED')['list']
        if len(rows)!=1 or any(r['coin']!='USDT' and dec(r['equity'])!=0 for r in rows[0]['coin']):
            raise ValueError('Bybit runner requires a dedicated USDT-only unified account')
        wallet = next(r for r in rows[0]['coin'] if r['coin']=='USDT')
        balance,equity = float(wallet['walletBalance']),float(wallet['equity'])
        if dec(wallet.get('spotBorrow','0'))!=0 or dec(wallet.get('borrowAmount','0'))!=0:
            raise ValueError('Borrowed collateral is unsupported')
        return dict(account_id=self.account_id,environment='LIVE' if self.config['environment']=='live' else 'DEMO',
                    balance=balance,equity=equity)

    def bind_book(self,book):
        self.book = book

    def positions(self):
        result = {}
        for p in self.pages(self.api.get_positions,category='linear',settleCoin='USDT'):
            if dec(p['size'])==0:
                continue
            symbol = p['symbol']
            if symbol not in SYMBOLS or int(p['positionIdx'])!=0 or symbol in result or p['side'] not in ('Buy','Sell'):
                raise ValueError('Bybit account must use one-way USDT positions in the configured universe')
            record = (self.book or {}).get('positions',{}).get(symbol)
            pending = [item['draft']['id'] for item in (self.book or {}).get('actions',{}).values()
                       if item['status']=='sent' and item['draft']['action']=='ENTRY' and item['draft']['symbol']==symbol]
            identifier = record['id'] if record else pending[0] if len(pending)==1 else 'unowned-'+symbol
            result[symbol] = dict(position_id=identifier,venue_symbol=symbol,quantity=float(p['size']),
                side='long' if p['side']=='Buy' else 'short',entry_price=float(p['avgPrice']),
                mark=float(p['markPrice']),stop_loss=float(p['stopLoss'] or 0))
        return result

    def pending(self):
        positions = self.positions()
        owned = {order_link(action['draft']) for action in (self.book or {}).get('actions',{}).values()
                 if action['draft']['action']=='TP1_ARM'}
        # Track entry/foreign orders for selection and admission. Owned conditional
        # protection and the one reduce-only C2 order must not disable guard closes.
        total = 0
        for order_filter in ('Order','StopOrder'):
            rows = self.pages(self.api.get_open_orders,category='linear',settleCoin='USDT',
                              openOnly=0,orderFilter=order_filter)
            for row in rows:
                symbol = row['symbol']
                native = row.get('stopOrderType') in ('StopLoss','TakeProfit') and symbol in positions
                own_tp = row.get('orderLinkId') in owned and row.get('reduceOnly') is True and symbol in positions
                total += not (native or own_tp)
        return total

    def ticker(self,symbol):
        rows = self.call(self.api.get_tickers,category='linear',symbol=symbol)['list']
        if len(rows)!=1 or rows[0]['symbol']!=symbol:
            raise ValueError('Invalid Bybit ticker')
        bid,ask = float(rows[0]['bid1Price']),float(rows[0]['ask1Price'])
        if not 0<bid<=ask:
            raise ValueError('Invalid Bybit bid/ask')
        return bid,ask

    def quotes(self,now,market,*,open_symbols):
        quotes,blocked = {},set()
        for symbol in SYMBOLS:
            try:
                bid,ask = self.ticker(symbol)
                quotes[symbol] = dict(venue_symbol=symbol,reference=(bid+ask)/2,observed_at=now)
            except Exception:
                blocked.add(symbol)
        return quotes,blocked

    def instrument(self,symbol):
        expires,rule = self.rules.get(symbol,(0,None))
        if expires>time():
            return rule
        rows = self.call(self.api.get_instruments_info,category='linear',symbol=symbol)['list']
        if (len(rows)!=1 or rows[0]['symbol']!=symbol or rows[0]['settleCoin']!='USDT'
                or rows[0]['contractType']!='LinearPerpetual' or rows[0]['status']!='Trading'):
            raise ValueError('Bybit instrument is not a trading USDT perpetual')
        data = rows[0]
        lot = data['lotSizeFilter']
        rule = dict(step=lot['qtyStep'],minimum=lot['minOrderQty'],maximum=lot['maxMktOrderQty'],
                    min_notional=lot.get('minNotionalValue','0'),tick=data['priceFilter']['tickSize'])
        self.rules[symbol] = (time()+3600,rule)
        return rule

    def ranges(self,fn,start,end,**kwargs):
        # Bybit rejects history requests wider than seven days.
        for low in range(start,end+1,6*DAY):
            yield from self.pages(fn,startTime=1000*low,endTime=1000*min(end,low+6*DAY-1)+999,**kwargs)

    def financial(self,start,end,book):
        # Keep completed day records; query the current/unfinished day fresh.
        cache = book.setdefault('bybit_transactions',{})
        floor = start//DAY*DAY
        for day in range(floor,end+1,DAY):
            key = str(day)
            if day<end//DAY*DAY and key in cache:
                records = cache[key]
            else:
                records = list(self.ranges(self.api.get_transaction_log,day,min(end,day+DAY-1),
                                           accountType='UNIFIED',category='linear',currency='USDT'))
                if day+DAY+180<=end:
                    cache[key] = records
            yield from (row for row in records if start*1000<=int(row['transactionTime'])<=(end+1)*1000-1)

    def snapshot_inputs(self,account,profile,stage,now,book):
        from crypto_prop_profiles import selection
        day = now//DAY*DAY
        month = utc_month(now-1 if now-utc_month(now)<=60 else now)
        started = int(self.config.get('stage_started_at_by_stage',{}).get(stage,self.config['stage_started_at']))
        if not 0<started<=now:
            raise ValueError('Verified stage start UTC epoch is required')
        daily,day_net,month_net = defaultdict(float),0.,0.
        for row in self.financial(min(day,month,started),now,book):
            when,change = int(row['transactionTime'])//1000,float(row['change'])
            if when>=day:
                day_net += change
            if row['type'] not in ('TRADE','SETTLEMENT','FUNDING'):
                continue
            if when>=started:
                daily[when//DAY*DAY] += change
            if month<=when and (month==utc_month(now) or when<utc_month(now)):
                month_net += change
        expected_balance = account['balance']-day_net
        carried = any(r['started']<day for r in book['positions'].values()) or any(
            row.get('opened_at',day)<day<=row['closed_at'] for row in book['closed'])
        if carried:
            proof = read_state(Path(self.config['provider_snapshot'])) if self.config.get('provider_snapshot') else None
            if (not isinstance(proof,dict) or proof.get('account_id')!=account['account_id']
                    or proof.get('day_open_at')!=day or not 0<=now-proof.get('as_of',0)<=DAY):
                raise ValueError('Hyro rollover with open exposure requires the verified midnight equity snapshot')
            day_equity = float(proof['day_open_equity'])
        else:
            day_equity = expected_balance
        positions = self.positions()
        target = selection(profile,stage)['eval_targets'].get(stage)
        return dict(day_open_at=day,day_open_balance=day_equity,booked_month_profit=month_net,
                    daily_loss_fixed_basis=True,marked_daily_pnl=account['equity']-day_equity,
                    credited_evaluation_profit=credit_profit(self.config['starting_balance'],target,daily.values()) if target else 0,
                    gross_notional=sum(p['quantity']*p['mark'] for p in positions.values()))

    def order_evidence(self,draft):
        request = dict(category='linear',symbol=draft['symbol'],orderLinkId=order_link(draft))
        for fn in (self.api.get_open_orders,self.api.get_order_history):
            rows = self.call(fn,**request)['list']
            exact = [r for r in rows if r.get('orderLinkId')==order_link(draft)]
            if exact:
                return exact[0]
        return None

    def owns(self,position,draft):
        row = self.order_evidence(draft)
        return (row is not None and row['orderStatus']=='Filled' and row['side']==('Buy' if draft['side']=='long' else 'Sell')
                and dec(row['cumExecQty'])==dec(position['quantity']))

    def execute(self,draft,market):
        symbol,action = draft['symbol'],draft['action']
        if symbol not in SYMBOLS or draft['venue_symbol']!=symbol:
            raise ValueError('Bybit draft is not bound to a supported instrument')
        rule,side = self.instrument(symbol),draft['side']
        long = side=='long'
        pos = self.positions().get(symbol)
        if action=='ENTRY':
            if pos:
                raise SkipEntry('Bybit symbol already has a position')
            bid,ask = self.ticker(symbol)
            quote = ask if long else bid
            stop = bybit_price(draft['stop_loss'],rule['tick'],side)
            distance = (dec(quote)-stop)*(1 if long else -1)
            expected = abs(draft['estimated_fill']-draft['stop_loss'])
            if distance<=0 or distance>dec(expected)*dec('1.02'):
                raise SkipEntry('Bybit quote drift or invalid stop distance')
            c2 = draft['exit_policy']['target_fraction']==.5
            approved = dec(draft['quantity'])*min(dec(1),dec(expected)/distance)
            qty = bybit_quantity(approved,rule['step'],rule['minimum'],rule['maximum'],split=c2)
            if qty*dec(quote)<dec(rule['min_notional']):
                raise SkipEntry('Bybit size below instrument minimum notional')
            request = dict(category='linear',symbol=symbol,side='Buy' if long else 'Sell',orderType='Market',
                           qty=fmt(qty),positionIdx=0,orderLinkId=order_link(draft),tpslMode='Full',
                           slTriggerBy='MarkPrice',stopLoss=fmt(stop))
            if not c2:
                target = bybit_price(dec(quote)+(1 if long else -1)*distance*dec(draft['exit_policy']['target_r']),
                                     rule['tick'],side)
                request.update(takeProfit=fmt(target),tpTriggerBy='MarkPrice')
            self.call(self.api.place_order,**request)
        else:
            if not pos or pos['position_id']!=draft['position_id'] or pos['side']!=side:
                raise ValueError('Draft no longer matches the owned Bybit position')
            if action=='REPLACE_STOP':
                stop = bybit_price(draft['stop_loss'],rule['tick'],side)
                if (long and stop>dec(pos['stop_loss'])) or (not long and stop<dec(pos['stop_loss'])):
                    self.call(self.api.set_trading_stop,category='linear',symbol=symbol,
                              positionIdx=0,tpslMode='Full',stopLoss=fmt(stop),slTriggerBy='MarkPrice')
                return {'stop':float(stop)}
            if action not in ('CLOSE','TP1_ARM'):
                raise ValueError('Unknown Bybit action')
            request = dict(category='linear',symbol=symbol,side='Sell' if long else 'Buy',
                           positionIdx=0,reduceOnly=True,orderLinkId=order_link(draft))
            if action=='TP1_ARM':
                qty = split_half(pos['quantity'],rule['step'],rule['minimum'],position_open=True)
                request.update(orderType='Limit',timeInForce='GTC',qty=fmt(qty),
                               price=fmt(bybit_price(draft['target_price'],rule['tick'],side)))
            else:
                request.update(orderType='Market',qty=fmt(pos['quantity']))
            self.call(self.api.place_order,**request)
        return {}

    def tp_draft(self,position,record):
        side = 1 if position['side']=='long' else -1
        target = record['entry']+1.5*side*abs(record['entry']-record['initial_stop'])
        return dict(id='tp1-'+record['intent']['id'],action='TP1_ARM',symbol=record['intent']['symbol'],
            **{k:position[k] for k in ('position_id','venue_symbol','side','quantity')},target_price=target)

    def action_proven(self,draft,position):
        order = self.order_evidence(draft)
        return bool(order and order['reduceOnly'] is True and order['orderStatus'] in ('New','PartiallyFilled','Filled'))

    def tp1_filled(self,position,record):
        if position['quantity']>record['initial_qty']*.50000001:
            return False
        row = self.order_evidence(self.tp_draft(position,record))
        return bool(row and row['orderStatus']=='Filled' and dec(row['cumExecQty'])==dec(row['qty']))

    def next_protection(self,position,record,actions):
        target = self.tp_draft(position,record)
        if target['id'] not in actions and position['quantity']==record['initial_qty']:
            return target
        side = 1 if position['side']=='long' else -1
        if (record.get('tp1_filled') or self.tp1_filled(position,record)) and side*(record['entry']-position['stop_loss'])>0:
            return dict(target,id='be-'+record['intent']['id'],action='REPLACE_STOP',stop_loss=record['entry'])
        return None

    def closed(self,record):
        symbol,now = record['intent']['symbol'],int(time())
        rows = list(self.ranges(self.api.get_closed_pnl,record['started'],now,category='linear',symbol=symbol))
        retired = {order for event in (self.book or {}).get('closed',[]) for order in event.get('order_ids',[])}
        observed = {row['orderId']:row for row in rows if int(row['createdTime'])>=1000*record['started']
                    and row['orderId'] not in retired}
        if not observed:
            return None
        qty = sum(dec(row['closedSize']) for row in observed.values())
        if qty<dec(record['initial_qty']):
            return None
        if qty!=dec(record['initial_qty']):
            raise ValueError('Bybit closure size does not match the journaled position')
        return dict(position_id=record['id'],closed_at=max(int(row['updatedTime'])//1000 for row in observed.values()),
                    net=sum(float(row['closedPnl']) for row in observed.values()),order_ids=sorted(observed))


if __name__ == '__main__':
    run_cli(BybitVenue,'bybit')
