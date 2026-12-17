import json,tempfile,unittest
from unittest.mock import MagicMock
from pathlib import Path
from datetime import datetime,timezone
from economic_calendar import read_economic_calendar,read_bound_terminal_calendar
class CalendarTests(unittest.TestCase):
 def test_source_binding_freshness_and_completeness(self):
  now=datetime(2026,10,18,3,tzinfo=timezone.utc)
  value={'schema_version':'mt5-economic-calendar/v1','observed_at':now.isoformat(),'complete':True,'high_impact_in_window':False,'buffer_minutes':30,'currencies':['USD','EUR','GBP','JPY','AUD','CAD','CHF'],'account_login':'123','server':'demo'}
  with tempfile.TemporaryDirectory() as directory:
   p=Path(directory)/'calendar.json';p.write_text(json.dumps(value));self.assertFalse(read_economic_calendar(p,123,'demo',now)['high_impact_in_window']);self.assertIsNone(read_economic_calendar(p,999,'demo',now));value['complete']=False;p.write_text(json.dumps(value));self.assertIsNone(read_economic_calendar(p,123,'demo',now));p.write_text('broken');self.assertIsNone(read_economic_calendar(p,123,'demo',now))
 def test_auto_uses_current_native_folder_and_retains_every_evidence_gate(self):
  now=datetime(2026,10,18,3,tzinfo=timezone.utc)
  value={'schema_version':'mt5-economic-calendar/v1','observed_at':now.isoformat(),'complete':True,'high_impact_in_window':False,'buffer_minutes':30,'currencies':['USD','EUR','GBP','JPY','AUD','CAD','CHF'],'account_login':'123','server':'demo','server_utc_offset_minutes':120}
  with tempfile.TemporaryDirectory() as directory:
   common=Path(directory)/'Native Common é';(common/'Files').mkdir(parents=True)
   file=common/'Files'/'hashibot-calendar-123.json';file.write_text(json.dumps(value))
   self.assertEqual(read_economic_calendar('AUTO',123,'demo',now,common),value)
   for path in (None,'','relative/folder',Path(directory)/'other-terminal'):
    self.assertIsNone(read_economic_calendar('AUTO',123,'demo',now,path))
   for login in ('../123','123/../../calendar',None,True,0):
    self.assertIsNone(read_economic_calendar('AUTO',login,'demo',now,common))
   for change in ({'account_login':'456'},{'server':'other'},{'observed_at':'2026-10-18T02:58:59Z'},{'observed_at':'2026-10-18T03:00:01Z'},{'complete':False},{'high_impact_in_window':'false'},{'currencies':['USD']},{'buffer_minutes':1}):
    file.write_text(json.dumps({**value,**change}));self.assertIsNone(read_economic_calendar('AUTO',123,'demo',now,common),change)
   file.write_text(' '*16385);self.assertIsNone(read_economic_calendar('AUTO',123,'demo',now,common))
   file.write_text(json.dumps(value));self.assertEqual(read_economic_calendar(file,123,'demo',now),value,'explicit legacy paths remain supported')
 def test_local_consumer_rechecks_identity_and_connection_without_refreshing_old_file(self):
  now=datetime(2026,10,18,3,tzinfo=timezone.utc)
  value={'schema_version':'mt5-economic-calendar/v1','observed_at':now.isoformat(),'complete':True,'high_impact_in_window':False,'buffer_minutes':30,'currencies':['USD','EUR','GBP','JPY','AUD','CAD','CHF'],'account_login':'123','server':'demo'}
  with tempfile.TemporaryDirectory() as directory:
   common=Path(directory);(common/'Files').mkdir();file=common/'Files'/'hashibot-calendar-123.json';file.write_text(json.dumps(value))
   client=MagicMock();client.get_account_info.return_value={'login':123,'server':'demo','connected':True};client.get_terminal_info.return_value={'connected':True,'commondata_path':str(common)}
   self.assertEqual(read_bound_terminal_calendar('AUTO',client,123,'demo',now),value)
   client.get_account_info.return_value['login']=456;self.assertIsNone(read_bound_terminal_calendar('AUTO',client,123,'demo',now))
   client.get_account_info.return_value={'login':123,'server':'other','connected':True};self.assertIsNone(read_bound_terminal_calendar('AUTO',client,123,'demo',now))
   client.get_account_info.return_value={'login':123,'server':'demo','connected':True};client.get_terminal_info.return_value['connected']=False;self.assertIsNone(read_bound_terminal_calendar('AUTO',client,123,'demo',now))
   self.assertEqual(json.loads(file.read_text()),value,'a failed connection/identity check cannot re-stamp old evidence')
if __name__=='__main__':unittest.main()
