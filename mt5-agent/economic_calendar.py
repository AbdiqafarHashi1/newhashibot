"""Read account-bound MT5 calendar evidence; missing/invalid evidence never clears news risk."""
import json
import re
from datetime import datetime,timezone
from pathlib import Path

def read_economic_calendar(path,login,server,now=None,common_data_path=None):
    if not path:return None
    try:
        if str(path).upper()=='AUTO':
            # The folder comes from this connected terminal's native API, never
            # from a guessed Windows profile or a search across other accounts.
            if not isinstance(common_data_path,(str,Path)) or not common_data_path or not re.fullmatch(r'[1-9][0-9]{0,18}',str(login)):return None
            common=Path(common_data_path)
            if not common.is_absolute():return None
            path=common/'Files'/f'hashibot-calendar-{login}.json'
        file=Path(path)
        if file.stat().st_size>16384:return None
        value=json.loads(file.read_text(encoding='utf-8-sig'))
        at=datetime.fromisoformat(value['observed_at'].replace('Z','+00:00')).timestamp()
        current=(now or datetime.now(timezone.utc)).timestamp()
        currencies={'USD','EUR','GBP','JPY','AUD','CAD','CHF'}
        if value.get('schema_version')!='mt5-economic-calendar/v1' or value.get('complete') is not True or type(value.get('high_impact_in_window')) is not bool or str(value.get('account_login'))!=str(login) or value.get('server')!=server or not 0<=current-at<=60 or type(value.get('buffer_minutes')) is not int or not 30<=value['buffer_minutes']<=1440 or not isinstance(value.get('currencies'),list) or not currencies.issubset(set(value['currencies'])):return None
        return value
    except (OSError,ValueError,KeyError,TypeError,AttributeError):return None

def read_bound_terminal_calendar(path,client,login,server,now=None):
    """Re-read native identity for a long-lived local consumer on every check."""
    try:
        account=client.get_account_info()
        terminal=client.get_terminal_info()
        if account.get('connected') is not True or terminal.get('connected') is not True or str(account.get('login'))!=str(login) or account.get('server')!=server:return None
        return read_economic_calendar(path,login,server,now,terminal.get('commondata_path'))
    except (OSError,ValueError,TypeError,AttributeError,RuntimeError):return None
