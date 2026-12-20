// Pure research functions. Inputs use UTC close times. No DB, trading or model APIs.
export const intervals = { '5m':300000, '15m':900000, '1h':3600000 };
export const holds = { '5m':12, '15m':16, '1h':48 };
const mean = a => a.reduce((x,y)=>x+y,0)/a.length;
const top = a => Math.max(...a.map(b=>b.high));
const bottom = a => Math.min(...a.map(b=>b.low));
export function aggregate(rows, base, frame) {
  const width=intervals[frame], n=width/intervals[base];
  if (!Number.isInteger(n)||n<1) throw Error('Invalid frame');
  const groups=[];
  for(let i=n-1;i<rows.length;i++) {
    const last=rows[i];
    if (last.at%width) continue;
    const block=rows.slice(i-n+1,i+1);
    if (!block.every((b,j)=>last.at-b.at===(n-1-j)*intervals[base])) continue;
    const bar={at:last.at,open:block[0].open,high:top(block),low:bottom(block),close:last.close};
    if (block.every(b=>b.volume>=0)) bar.volume=block.reduce((v,b)=>v+b.volume,0);
    if (block.every(b=>b.ask)) bar.ask={open:block[0].ask.open,high:top(block.map(b=>b.ask)),
      low:bottom(block.map(b=>b.ask)),close:last.ask.close};
    groups.push(bar);
  }
  return groups;
}
export function verified(b) {
  const prices=p=>[p.open,p.high,p.low,p.close].every(x=>Number.isFinite(x)&&x>0)
    &&p.high>=Math.max(p.open,p.close)&&p.low<=Math.min(p.open,p.close);
  return Number.isSafeInteger(b.at)&&prices(b)&&(!b.ask||(prices(b.ask)&&
    ['open','close','high','low'].every(k=>b.ask[k]>=b[k])));
}
const hour=3600000;
const ny=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit'});
const lon=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/London',hourCycle:'h23',hour:'2-digit'});
function openWindow(at) {
  const london=Number(lon.format(at)),york=Number(ny.format(at));
  return (london>=8&&london<11)||(york>=8&&york<11);
}
// There is deliberately no fallback volume. Tick count and exchange turnover
// are not interchangeable. Only actual exchange volume is used for VWAP.
export function findPatterns(rows,i,frame,market) {
  const bars=rows.slice(Math.max(0,i-31),i+1), b=bars.at(-1);
  if (!b||bars.length<32||!intervals[frame]||
      bars.some((r,j)=>!verified(r)||b.at-r.at!==(31-j)*intervals[frame])) return [];
  const prior=bars.slice(0,-1),p=prior.at(-1);
  const atr=mean(prior.slice(-14).map((r,j)=>Math.max(r.high,prior[16+j].close)-Math.min(r.low,prior[16+j].close)));
  if (!(atr>0&&b.high>b.low)) return [];
  const channel=prior.slice(-20),hi=top(channel),lo=bottom(channel),span=hi-lo;
  const d=Math.sign(b.close-b.open);
  if (!d||span<=0) return [];
  const edge=d>0?lo:hi, far=d>0?hi:lo;
  const wick=d>0?b.low:b.high, opposite=d>0?b.high:b.low;
  const finish=d*(b.close-wick)/(b.high-b.low);
  const range=prior.slice(-8),move=d*(p.close-channel[0].open);
  const fast=mean(range.map(r=>r.close)), slow=mean(channel.map(r=>r.close));
  const aligned=move>=atr&&d*(fast-slow)>0;
  const ideas=[];
  function add(rule,anchor,target) {
    const floor=frame==='5m'?1.05:frame==='15m'?1.3:1.75;
    const stop=b.close-d*Math.max(floor*atr,d*(b.close-anchor)+.2*atr);
    if (stop>0&&target>0&&d*(target-b.close)>0) ideas.push({at:b.at,d,rule,frame,market,stop,target,atr});
  }
  if (finish<.66) return [];
  if(frame!=='1h') {
    if(d*(wick-edge)<0&&d*(b.close-edge)>0&&d*(far-b.close)>0)
      add('sweep',wick,far);
    if(aligned&&d*(wick-fast)<=0&&d*(b.close-fast)>0&&d*(p.close-fast)>0)
      add('pullback',d>0?Math.min(wick,p.low):Math.max(wick,p.high),far);
    const quiet=mean(range.slice(-4).map(x=>x.high-x.low))<.85*atr;
    if(quiet&&d*(b.close-far)>0&&d*(b.close-far)<.7*atr&&b.high-b.low>1.15*atr)
      add('expansion',wick,far+d*span);
    if(frame==='5m'&&market==='crypto'&&channel.every(r=>Number.isFinite(r.volume)&&r.volume>0)) {
      const vwap=channel.reduce((s,r)=>s+(r.high+r.low+r.close)*r.volume/3,0)/channel.reduce((s,r)=>s+r.volume,0);
      if(aligned&&d*(p.close-vwap)<=0&&d*(b.close-vwap)>0) add('vwap-reclaim',wick,far);
    }
    if(frame==='15m'&&market!=='crypto'&&openWindow(b.at)) {
      const day=Math.floor(b.at/(24*hour))*24*hour;
      // A complete, fixed 00:00-06:00 UTC range must precede the trade.
      const asia=rows.slice(Math.max(0,i-72),i).filter(r=>r.at>day&&r.at<=day+6*hour);
      if(asia.length===24&&asia.every((r,k)=>verified(r)&&r.at===day+(k+1)*900000)){
        const level=d>0?bottom(asia):top(asia),dest=d>0?top(asia):bottom(asia);
        if(d*(wick-level)<0&&d*(b.close-level)>0) add('session-sweep',wick,dest);
        if(market==='gold'&&b.high-b.low>1.3*atr&&d*(p.close-dest)<=0&&d*(b.close-dest)>0)
          add('gold-session-break',wick,dest+d*(top(asia)-bottom(asia)));
      }
    }
  }
  if (frame!=='5m'&&aligned) {
    // Require a breakout BEFORE this candle and only its first return to the level.
    for(let barsBack=1;barsBack<=4;barsBack++){
      const old=prior.slice(-20-barsBack,-barsBack),burst=prior.slice(-barsBack);
      const broken=d>0?top(old):bottom(old);
      if(d*(burst[0].close-broken)<=0||d*(wick-broken)>0||d*(b.close-broken)<=0||
        burst.slice(1).some(r=>d*((d>0?r.low:r.high)-broken)<=0)) continue;
      add('first-retest',wick,broken+d*(top(old)-bottom(old)));break;
    }
  }
  if(frame==='1h'&&aligned){
    const end=prior.findLastIndex(r=>r.at%(4*hour)===0);
    const blocks=end>=11?prior.slice(end-11,end+1):[];
    if(blocks.length===12&&d*(blocks[11].close-blocks[0].open)>0&&d*(blocks[11].close-blocks[7].close)>0){
      if(d*(b.close-far)>0&&d*(b.close-far)<atr)
        add('donchian-4h',d>0?bottom(range.slice(-3)):top(range.slice(-3)),far+d*span);
      if(d*(wick-slow)<=0&&d*(b.close-slow)>0&&d*(opposite-far)<0)
        add('swing-reclaim',wick,far);
    }
  }
  return ideas;
}
