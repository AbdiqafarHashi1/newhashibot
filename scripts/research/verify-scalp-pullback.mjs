// Run from the repository root, using the development data in the release notes.
import {discoverStrategyCandidates as before} from '../../.tmp/base366/supabase/functions/_shared/strategy-gpt-candidates.ts'
import {spaceCryptoSetup as oldSpacing} from '../../.tmp/base366/supabase/functions/_shared/strategy-spacing.ts'
import assert from 'node:assert/strict'
import {readFileSync as read,readdirSync as ls} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates as find, admitStrategyCandidate as admit} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {spaceCryptoSetup as space,alignStrategyStop as align} from '../../supabase/functions/_shared/strategy-spacing.ts';
import {cryptoSignalConfirmation as confirm} from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';
const src={source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',identity:'test',priceBasis:'trade',url:null}
const ticks={AVAXUSDT:.001,DOTUSDT:.0001,SOLUSDT:.01,LINKUSDT:.001,ADAUSDT:.0001,BTCUSDT:.1,XRPUSDT:.0001,DOGEUSDT:.00001,BNBUSDT:.01,ETHUSDT:.01};
const avg=v=>v.reduce((a,b)=>a+b,0)/v.length;
const [, ,archive,mode,local]=process.argv
if(!archive||!['base','stress'].includes(mode))throw Error('Use ARCHIVE base|stress [LOCAL_DIRECTORY]')
const data=[]
if(local)for(const f of ls(local).filter(f=>f.startsWith('market367-'))){
 let s=f.slice(10,-5)
 data.push(['Dec',s,JSON.parse(read(local+'/'+f))])
}
const gz=ls(archive).find(f=>f.startsWith('klines-DOGEUSDT-5m-1793404800000-1795737600000'))
data.push(['Nov','DOGEUSDT',JSON.parse(gunzipSync(read(archive+'/'+gz))).map(r=>[r[0]+300000,...r.slice(1,5).map(Number)])])
let hist=[],original=0,added=0,windows=0
for(let [group,s,rows] of data){
 const bars=rows.map(([at,open,high,low,close])=>({at,open,high,low,close,volume:0}))
 for(let i=59;i<bars.length-12;i++){
  const b=bars.slice(i-59,i+1),last=b.at(-1),now=last.at+100,tickSize=ticks[s]
  if(!tickSize)throw Error(s)
  if(group==='Nov'&&now<Date.parse('2026-11-01T00:00Z'))continue;
  const o=scannerObservation(s,'vip_crypto','5m',b,src,[],now)
  if(!o||bars[i+12].at!==last.at+12*300000)continue
  const pre=find(o,{now,tracks:['SCALP']}).candidates
  const n=bars[i+1].open,spread=Math.max(tickSize,n*.0002);
  const q={sourceSymbol:s,...src,bid:n-spread/2,ask:n+spread/2,observedAt:now,tickSize}
  const policy={roundTripFeeBps:11,slippageBps:mode==='stress'?10:5,fundingBps:1,spreadReserveFraction:1,costEvidenceId:'test',minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000}
  function test(raw,name){
   const c0=space(raw,b),dd=raw.side==='buy'?1:-1
   const c=align(c0,tickSize)
   const a=admit(c,q,policy,now)
   if(!a.eligible||confirm(c,b,a).length)return false
   const entry=a.entryPrice,cost=a.modeledCostPerUnit,risk=dd*(entry-c.stop)
   for(let j=1;j<=12;j++){
    const x=bars[i+j];let exit
    if(dd>0?x.low<=c.stop:x.high>=c.stop)exit=dd*(x.open-c.stop)<0?x.open:c.stop
    else if(dd>0?x.high>=c.tp1:x.low<=c.tp1)exit=c.tp1
    else if(j===12)exit=x.close
    if(exit){hist.push({group,s,t:last.at,end:x.at,name,net:(dd*(exit-entry)-cost)/(risk+cost),side:dd,id:c.id});break}
   }
   return true
  }

  windows++
  const baseline=before(o,{now,tracks:['SCALP']}).candidates
  for(const c of baseline){
   const same=pre.find(p=>p.id===c.id)
   assert.deepEqual(same,c)
   assert.deepEqual(space(same,b),oldSpacing(c,b))
   original++
  }
  for(const c of pre.filter(p=>p.evidence.trigger==='EARLY_SCALP_PULLBACK')){
   added++
   const spaced=space(c,b)
   assert(Math.abs(spaced.stop-c.referenceEntry)+1e-10>=c.evidence.rolling15mRange)
   test(c,'early')
  }
 }
}
console.log({mode,windows,original,added})
for(const group of ['Nov','Dec']){
 const free={},chosen=hist.filter(x=>x.group===group&&(!free[x.s]||free[x.s]<=x.t)&&(free[x.s]=x.end))
 console.log({group, n:chosen.length, positive:chosen.filter(x=>x.net>0).length,meanR:chosen.length?avg(chosen.map(x=>x.net)).toFixed(3):null})
}
