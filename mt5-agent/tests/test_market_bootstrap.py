"""History seeding stays bounded, repeatable and distinct from ongoing feed updates."""
import unittest
from unittest.mock import MagicMock,patch
from config import Config
from market_data import MarketDataPublisher,REQUIRED_SYMBOLS,SCANNER_TIMEFRAMES
class BootstrapTests(unittest.TestCase):
 def setUp(self):
  scope=patch.object(Config,'DATA_ONLY',True);scope.start();self.addCleanup(scope.stop)
 def make(self):
  cloud,terminal=MagicMock(),MagicMock();terminal.check_connection.return_value=True;terminal.get_symbol_info.side_effect=lambda s:{'broker_symbol':s}
  def data(symbol,broker,frames,bars=140):return {'canonical_symbol':symbol,'broker_symbol':broker,'candles':[dict(timeframe=tf,open_time=f'{i:08d}',open=1,high=2,low=1,close=1.5) for tf in frames for i in range(bars)]}
  terminal.get_market_data.side_effect=data;cloud.publish_market_data.return_value=True;return MarketDataPublisher(cloud,terminal),cloud,terminal
 def test_four_bounded_batches_seed_all_history_then_publish_only_recent_bars(self):
  p,c,t=self.make();self.assertTrue(p.publish('account'));self.assertEqual(c.publish_market_data.call_count,4)
  for call in c.publish_market_data.call_args_list:
   self.assertEqual(len(call.args[1]),len(REQUIRED_SYMBOLS));self.assertTrue(all(len(f['candles'])<=1000 for f in call.args[1]))
  keys={(x['timeframe'],x['open_time']) for call in c.publish_market_data.call_args_list for x in call.args[1][0]['candles']};self.assertEqual(len(keys),4000)
  self.assertTrue(p.publish('account'));self.assertEqual(c.publish_market_data.call_count,5);self.assertEqual(t.get_market_data.call_args.kwargs['bars'],60)
 def test_failed_batch_is_retried_and_new_account_gets_own_seed(self):
  p,c,t=self.make();c.publish_market_data.side_effect=[True,False];self.assertFalse(p.publish('account'));c.publish_market_data.side_effect=None;c.publish_market_data.reset_mock();self.assertTrue(p.publish('account'));self.assertEqual(c.publish_market_data.call_count,4);self.assertEqual(t.get_market_data.call_args.kwargs['bars'],1000)
  c.publish_market_data.reset_mock();self.assertTrue(p.publish('other-account'));self.assertEqual(c.publish_market_data.call_count,4)
 @patch.dict('os.environ', {'VIP_MARKET_DATA':'TRUE'})
 def test_partial_vip_history_seeds_each_frame_when_it_becomes_available(self):
  publisher, cloud, terminal = self.make()
  read = terminal.get_market_data.side_effect
  missing = {'EURUSD', 'DXY'}
  terminal.get_symbol_info.side_effect = lambda s: None if s in missing else {'broker_symbol':s}
  def without_daily(symbol, broker, frames, bars):
   return read(symbol, broker, [tf for tf in frames if not (symbol=='EURGBP' and tf=='1d' and missing)], bars)
  terminal.get_market_data.side_effect = without_daily
  self.assertTrue(publisher.publish('owner'))
  self.assertTrue(all(c.kwargs['vip_analysis'] for c in cloud.publish_market_data.call_args_list))
  self.assertTrue(all(len(f['candles'])<=1000 for call in cloud.publish_market_data.call_args_list for f in call.args[1]))
  self.assertEqual({f['canonical_symbol'] for f in cloud.publish_market_data.call_args.args[1]} & missing, set())
  missing.clear()
  terminal.get_market_data.reset_mock()
  self.assertTrue(publisher.publish('owner'))
  requests = [(c.args[0],c.args[2],c.kwargs['bars']) for c in terminal.get_market_data.call_args_list]
  self.assertIn(('DXY',['4h'],1000),requests)
  self.assertIn(('EURGBP',['1d'],1000),requests)
  self.assertIn(('EURGBP',list(SCANNER_TIMEFRAMES),60),requests)
  self.assertIn(('EURUSD',[*SCANNER_TIMEFRAMES,'1d'],1000),requests)
  self.assertTrue(publisher.publish('owner'))
  self.assertEqual(terminal.get_market_data.call_args.kwargs['bars'],60)
 def test_normal_feed_rejects_missing_required_symbol(self):
  publisher, cloud, terminal = self.make()
  with patch.dict('os.environ',{'VIP_MARKET_DATA':''}):
   terminal.get_symbol_info.side_effect=lambda s:None if s=='EURUSD' else {'broker_symbol':s}
   self.assertFalse(publisher.publish('owner'))
   cloud.publish_market_data.assert_not_called()
if __name__=='__main__':unittest.main()
