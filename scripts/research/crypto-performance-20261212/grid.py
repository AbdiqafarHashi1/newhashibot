"""Frozen 104 mechanism/entry/exit configurations. No prices read here."""
from pathlib import Path
from itertools import combinations
import json, hashlib

ROOT=Path(__file__).resolve().parents[3]
OUT=ROOT/'docs/research/crypto-performance-20261212'
FAMILIES=('C1_FVG','C2_DONCHIAN','C6_EMA20_50_PULLBACK','H4_PULLBACK_HOURLY_PROXY','OPENING_FLOW_PERSISTENCE','BTC_FLOW_PROPAGATION')
EXITS=('FULL_1R_48H','FULL_2R_72H','HALF_1R_RUN_3R_96H','TRAIL_2ATR_120H')

def configurations():
 rows=[]
 for family in FAMILIES:
  for variant in range(3):
   for exit_policy in EXITS:
    rows.append(dict(id=f'S{len(rows)+1:03}',families=[family],variant=variant,exit=exit_policy,
      mechanism='new_hypothesis' if family in FAMILIES[4:] else 'retained_entry_new_exit_or_filter'))
 for exit_policy in EXITS[1:3]:
  for pair in combinations(FAMILIES,2):
   rows.append(dict(id=f'C{len(rows)+1:03}',families=list(pair),variant=1,exit=exit_policy,mechanism='predeclared_combination'))
  rows.append(dict(id=f'C{len(rows)+1:03}',families=[*FAMILIES[:3],*FAMILIES[4:]],variant=1,exit=exit_policy,mechanism='predeclared_combination'))
 assert len(rows)==104 and len({r['id'] for r in rows})==104
 return rows

CONTROLS=[
 dict(id='CONTROL_CELL47',families=list(FAMILIES[:3]),variant=0,exit='CELL47_NATIVE',mechanism='retained_control'),
 dict(id='CONTROL_PERSONAL_H4',families=[FAMILIES[3]],variant=0,exit='H4_5R_768H',mechanism='retained_hourly_proxy_control'),
 dict(id='DIAGNOSTIC_OFF_PHASE',families=['OFF_PHASE_FLOW'],variant=1,exit=EXITS[1],mechanism='negative_control_not_selection_candidate'),
]

def freeze():
 OUT.mkdir(parents=True,exist_ok=True)
 payload={'schema':'crypto-performance-grid/v1','frozen_before_outcomes':True,'configs':configurations(),'controls':CONTROLS,
  'mechanism_count':6,'new_mechanisms':list(FAMILIES[4:]),'entry_variant_count':3,'exit_packages':list(EXITS),
  'development':['2025-01-01','2026-01-01'],'reused_chronological_validation':['2026-01-01','2026-11-01'],
  'excluded_from_all_data':['2026-11-01','2027-01-01'],'costs_bps_per_side':{'ordinary':[6,5],'adverse':[6,10]},
  'personal_scenarios':{'risk_pct':[1,2,3,4],'slots':[1,2,3]},'selection_limit_per_mode':2}
 encoded=(json.dumps(payload,indent=2,sort_keys=True)+'\n').encode()
 target=OUT/'grid.json'
 if target.exists() and target.read_bytes()!=encoded:raise RuntimeError('Frozen grid differs; amend protocol explicitly before outcome analysis')
 target.write_bytes(encoded)
 (OUT/'grid.sha256').write_text(hashlib.sha256(encoded).hexdigest()+'\n')
 return payload

if __name__=='__main__':
 print(json.dumps({'grid_sha256':hashlib.sha256((json.dumps(freeze(),indent=2,sort_keys=True)+'\n').encode()).hexdigest(),'configurations':104}))
