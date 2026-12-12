/** Source snapshot only. No database, broker, or account mutation. */
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import {ownerApprovedExecutionReleases,ownerApprovedExecutionReleaseIds} from '../../../../supabase/functions/_shared/owner-approved-execution-catalog.ts';
import {defaultTierStrategies} from '../../../../supabase/functions/_shared/execution-tier-presets.ts';
import {executionStrategyPresets,executionCandidatePresets} from '../../../../supabase/functions/_shared/execution-strategy-presets.ts';
import {executionStrategyChoices} from '../../../../supabase/functions/_shared/execution-strategy-selection.ts';
import {executionCandidateModeAllowed} from '../../../../supabase/functions/_shared/execution-entry-strategies.ts';
import {PERSONAL_RISK_PROFILES} from '../../../../supabase/functions/_shared/personal-growth-policy.ts';
import {PHASE3_PROP_PROGRAMS} from '../../../../supabase/functions/_shared/phase3-prop-programs.ts';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const out=resolve(root,'docs/research/execution-breadth-20261212/forex');mkdirSync(out,{recursive:true});
const releases=ownerApprovedExecutionReleases().filter(r=>r.market==='FOREX');
const modes=['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'];
const rows=modes.map(mode=>{
 const provider=mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP';
 const ids=ownerApprovedExecutionReleaseIds(provider,'demo',mode,ownerApprovedExecutionReleases());
 const choices=executionStrategyChoices(provider,'demo',[],ids).filter(c=>executionCandidateModeAllowed(c.id,mode));
 return {provider,mode,defaultSourceIds:defaultTierStrategies(provider,'demo',mode,ids),ownerApprovedSelectableIds:ids,
   sandboxSelectableChoices:choices,presets:executionStrategyPresets(provider,'demo',mode,ids),candidatePresets:executionCandidatePresets(provider,mode,choices.map(c=>c.id),'demo'),
   actualDatabaseSelection:'NOT_OBSERVED',actualConnectedAccount:'NOT_OBSERVED'};
});
const sourceFiles=['execution-tier-presets.ts','execution-strategy-presets.ts','execution-strategy-selection.ts','strategy-deployment-policy.ts','strategy-placement-policy.ts','personal-growth-policy.ts','owner-approved-execution-catalog.ts','gold-turbo-lease.ts','phase3-prop-programs.ts'];
const hashes=Object.fromEntries(sourceFiles.map(f=>[f,createHash('sha256').update(readFileSync(resolve(root,'supabase/functions/_shared',f))).digest('hex')]));
const result={schema:'execution-breadth-forex-source-baseline/v1',asOf:'2026-12-12',sourceMainCommit:'08c9309450bddd31dd582912a119e26ed41294c4',rows,personalRiskProfiles:PERSONAL_RISK_PROFILES,providerResearchContracts:PHASE3_PROP_PROGRAMS,releases,hashes,interpretation:'Selectable source authority and preset defaults do not establish deployed database state, selected account portfolios, or performance qualification.'};
writeFileSync(resolve(out,'wired-baseline.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(rows.map(r=>({mode:r.mode,defaults:r.defaultSourceIds,ownerApproved:r.ownerApprovedSelectableIds.length,sandboxChoices:r.sandboxSelectableChoices.length}))));
