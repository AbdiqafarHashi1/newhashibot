from unittest import TestCase
from unittest.mock import patch

from crypto_prop_2step_campaign import CAPITAL, Campaign, Tape, epoch
from crypto_prop_2step_data import HOUR,SYMBOLS
from crypto_prop_2step_signals import DAY,DONCHIAN,FVG,MONDAY,Signal,four_hour,weekly

TIME=epoch('2025-01-07')


def bar(at, o=100.,h=101.,l=99.,c=100.,v=100.):
    return dict(t=at,o=o,h=h,l=l,c=c,v=v)


def fixture(btc_close=100., funding=None):
    sources={k:{s:{} for s in SYMBOLS} for k in ('klines','markPriceKlines','fundingRate')}
    for s in SYMBOLS:
        for at in (TIME-HOUR,TIME,TIME+HOUR,TIME+2*HOUR):
            prior=at==TIME-HOUR and s=='BTCUSDT'
            candle=bar(at,c=(btc_close if prior else 100.),h=max(101.,btc_close) if prior else 101.,
                       l=min(99.,btc_close) if prior else 99.)
            for k in ('klines','markPriceKlines'):
                sources[k][s][at]=candle
    if funding is not None:
        sources['fundingRate']['BTCUSDT'][TIME]=(8.,funding)
    return Tape(sources)


def account(stage='PHASE_1',tape=None):
    run=Campaign(tape or fixture(),{},{s:{} for s in SYMBOLS},TIME,TIME+DAY,stage)
    run.month='2025-01'
    run.day=TIME//DAY
    return run


class CryptoProp2StepTest(TestCase):
    def test_stop_sizing_pays_taker_and_signed_funding_once(self):
        run=account(tape=fixture(funding=.0002))
        trade,mark=run.tape.prices(TIME)
        run.enter(Signal('BTCUSDT',FVG,1,97.),trade,mark)
        p=run.positions['BTCUSDT']
        self.assertAlmostEqual(p.entry,100.05)
        self.assertAlmostEqual(run.balance,CAPITAL-p.entry_fee)
        run.fund(mark)
        self.assertLess(p.carry,0)
        run.exit('BTCUSDT',97.,TIME+HOUR,'STOP')
        self.assertAlmostEqual(run.balance,CAPITAL*(1-.0125)+p.carry)
        self.assertAlmostEqual(run.trades[0]['net'],run.balance-CAPITAL)

    def test_btc_guard_and_two_position_slots(self):
        run=account(tape=fixture(btc_close=97.9))
        trade,mark=run.tape.prices(TIME)
        run.enter(Signal('ETHUSDT',FVG,1,97.),trade,mark)
        self.assertFalse(run.positions)
        run.enter(Signal('ETHUSDT',FVG,-1,103.),trade,mark)
        run.enter(Signal('ETHUSDT',MONDAY,-1,103.),trade,mark)
        run.enter(Signal('BTCUSDT',FVG,1,97.),trade,mark)
        run.enter(Signal('SOLUSDT',FVG,-1,103.),trade,mark)
        self.assertEqual(set(run.positions),{'BTCUSDT','ETHUSDT'})
        self.assertEqual(run.counters['btc_guard_rejected'],1)
        self.assertEqual(run.counters['concurrency_rejected'],2)

    def test_daily_breaker_keeps_positions_while_firm_floor_fails(self):
        run=account()
        trade,mark=run.tape.prices(TIME)
        run.enter(Signal('BTCUSDT',FVG,1,97.),trade,mark)
        run.observe(CAPITAL*.975,TIME)
        self.assertTrue(run.paused)
        self.assertTrue(run.positions)
        self.assertIsNone(run.failure)
        run.observe(CAPITAL*.949,TIME)
        self.assertEqual(run.failure,'DAILY_LOSS')

    def test_late_break_even_and_stop_before_target(self):
        run=account()
        trade,mark=run.tape.prices(TIME)
        run.enter(Signal('BTCUSDT',FVG,1,97.),trade,mark)
        p=run.positions['BTCUSDT']
        run.interval_exits({'BTCUSDT':bar(TIME,h=p.entry+1.1*p.distance,l=99.)},TIME+HOUR)
        self.assertEqual(p.stop,97.)
        run.interval_exits({'BTCUSDT':bar(TIME,h=p.entry+1.36*p.distance,l=99.)},TIME+HOUR)
        self.assertEqual(p.stop,p.entry)
        run.interval_exits({'BTCUSDT':bar(TIME,h=110.,l=99.)},TIME+HOUR)
        self.assertEqual(run.trades[-1]['reason'],'BE_STOP')

    def test_c2_no_fixed_target_ratchets_and_never_widens(self):
        run=account()
        run.trail['BTCUSDT'][TIME//(4*HOUR)*(4*HOUR)]=1.
        trade,mark=run.tape.prices(TIME)
        run.enter(Signal('BTCUSDT',DONCHIAN,1,2.,True),trade,mark)
        p=run.positions['BTCUSDT']
        self.assertIsNone(p.target)
        run.interval_exits({'BTCUSDT':bar(TIME,h=105.,l=99.)},TIME)
        self.assertAlmostEqual(p.stop,102.8)
        run.trail['BTCUSDT'][TIME//(4*HOUR)*(4*HOUR)]=2.
        run.interval_exits({'BTCUSDT':bar(TIME,o=104.,h=105.,l=103.,c=104.)},TIME)
        self.assertAlmostEqual(p.stop,102.8)

    def test_two_sequential_passes_then_one_gross_debit(self):
        run=account()
        quotes,_=run.tape.prices(TIME)
        for offset,stage in ((0,'PHASE_1'),(1,'PHASE_2')):
            run.balance=CAPITAL*(1.08 if stage=='PHASE_1' else 1.05)
            run.advance(quotes,TIME+offset*HOUR)
            self.assertEqual(run.balance,CAPITAL)
        self.assertEqual(run.stage,'FUNDED')
        self.assertEqual([p['stage'] for p in run.phases],['PHASE_1','PHASE_2'])
        run.book(1262.5,'price_pnl')
        run.peak=run.balance
        run.funded_lock(quotes,'o',TIME+3*HOUR)
        run.funded_lock(quotes,'c',TIME+4*HOUR)
        self.assertEqual(run.balance,CAPITAL)
        self.assertEqual(run.peak,CAPITAL)
        self.assertEqual(len(run.payouts),1)
        self.assertEqual(run.payouts[0]['cash80'],1010.)
        self.assertEqual(run.payouts[0]['cash90'],1136.25)

    def test_c3_next_hour_uses_original_monday_sweep(self):
        monday=epoch('2025-01-06')
        data=[bar(monday+i*HOUR) for i in range(24)]
        data.extend((bar(monday+24*HOUR,l=97.,c=98.),
                     bar(monday+25*HOUR,l=97.8,c=100.)))
        at,signal=next(weekly('BTCUSDT',data))
        self.assertEqual(at,monday+26*HOUR)
        self.assertEqual(signal.side,1)
        self.assertLess(signal.stop,97.)


    def test_fvg_confirmed_only_after_a_later_retest(self):
        rows=[bar(TIME+i*HOUR) for i in range(51*24)]
        start=rows[-1]['t']+HOUR
        for i,(o,h,l,c) in enumerate(((100.,101.,99.,100.),(100.,108.,99.,107.),
                                      (108.,110.,103.,109.),(106.,111.,102.,110.))):
            rows.extend(bar(start+(4*i+j)*HOUR,o,h,l,c) for j in range(4))
        with patch('crypto_prop_2step_signals.atr',side_effect=lambda x,n:[1.]*len(x)),              patch('crypto_prop_2step_signals.adx',side_effect=lambda x,n:[21.]*len(x)),              patch('crypto_prop_2step_signals.ema',side_effect=lambda x,n:[95.]*len(x)):
            signals,_=four_hour('BTCUSDT',rows)
        self.assertFalse(signals.get(start+12*HOUR))
        self.assertEqual(signals[start+16*HOUR],[Signal('BTCUSDT',FVG,1,100.5)])

    def test_c2_uses_preceding_donchian_and_volume(self):
        start=TIME//(4*HOUR)*(4*HOUR)
        rows=[bar(start+i*HOUR) for i in range(200*4)]
        rows.extend(bar(start+(800+j)*HOUR,102.,105.,101.,104.,200.) for j in range(4))
        with patch('crypto_prop_2step_signals.atr',side_effect=lambda x,n:[1.]*len(x)),              patch('crypto_prop_2step_signals.adx',side_effect=lambda x,n:[26.]*len(x)),              patch('crypto_prop_2step_signals.ema',side_effect=lambda x,n:[95.]*len(x)):
            signals,_=four_hour('BTCUSDT',rows)
        self.assertEqual(signals[start+804*HOUR],[Signal('BTCUSDT',DONCHIAN,1,2.,True)])
