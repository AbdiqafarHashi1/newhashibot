import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {authorizeInternalOrAdmin} from '../_shared/internal-auth.ts';
import {ownershipFromRow,resolveEdgeProviderCredential} from '../_shared/execution-ownership.ts';
import {createOwnerDemoBybit} from '../_shared/owner-demo-bybit.ts';
import {advanceOwnerDemoLifecycle,ownerDemoPublicReceipt,parseDemoRequest,type DemoJournal,type DemoRun} from '../_shared/owner-demo-lifecycle.ts';

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const uuid=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const safeError=(error:unknown)=>String(error instanceof Error?error.message:error).match(/^[A-Z][A-Z0-9_:.-]{0,160}$/)?.[0]??'OWNER_DEMO_OPERATION_FAILED';

/** Manually invoked owner integration test. No scheduled execution, publication, AI artifact,
 * policy override, account resume, leverage change, or live provider route. */
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return json({success:false,error:'POST_REQUIRED'},405);
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 const auth=await authorizeInternalOrAdmin(req,db);
 if(!auth.ok)return json({success:false,error:auth.error},auth.status);
 let row:(DemoRun&Record<string,any>)|undefined;
 try{
  const body=await req.json();
  if(!body||typeof body!=='object'||Array.isArray(body)||!['start','advance','close','status'].includes(body.action)
   ||!uuid(body.customer_id)||!uuid(body.execution_account_id)||!uuid(body.run_id)
   ||Object.keys(body).some(k=>!['action','customer_id','execution_account_id','run_id','request'].includes(k))
   ||(body.action!=='start'&&body.request!==undefined))return json({success:false,error:'OWNER_DEMO_EXPLICIT_SCOPE_REQUIRED'},400);
  if(auth.method==='authenticated_jwt'){
   const bearer=req.headers.get('authorization')?.replace(/^Bearer\s+/i,'')??'';
   const {data,error}=await db.auth.getUser(bearer);
   if(error||data.user?.id!==body.customer_id)return json({success:false,error:'OWNER_DEMO_ACCOUNT_OWNER_REQUIRED'},403);
  }
  if(!['authenticated_jwt','hashibot_internal_secret','service_role'].includes(auth.method)){
   const {data,error}=await db.rpc('consume_owner_demo_invocation',{p_token:req.headers.get('x-hashibot-owner-demo-ticket'),p_body:body});
   if(error||data!==true)return json({success:false,error:'OWNER_DEMO_OPERATOR_TICKET_REQUIRED'},403);
  }
  const rpc=async(name:string,args:Record<string,unknown>)=>{
   const {data,error}=await db.rpc(name,args);if(error)throw Error(safeError(error.message));if(!data)throw Error('OWNER_DEMO_JOURNAL_UNAVAILABLE');return data;
  };
  const identity={p_owner:body.customer_id,p_account:body.execution_account_id,p_run:body.run_id};
  if(body.action==='status')return json({success:true,...ownerDemoPublicReceipt(await rpc('owner_demo_lifecycle_status',identity))});
  row=await rpc('claim_owner_demo_lifecycle',{...identity,p_request:body.action==='start'?parseDemoRequest(body.request):null});
  if(row!.completed_at)return json({success:row!.journal.state==='COMPLETE',...ownerDemoPublicReceipt(row!)});
  const save=async(journal:DemoJournal,release=false)=>{
   row=await rpc('save_owner_demo_lifecycle',{p_run:row!.id,p_token:row!.lease_token,p_version:row!.version,p_journal:journal,p_release:release});
  };
  try{
   const ownership=ownershipFromRow(row!.scope,'bybit');
   if(ownership.environment!=='demo')throw Error('OWNER_DEMO_ONLY');
   const credential=await resolveEdgeProviderCredential(db,ownership),venue=createOwnerDemoBybit(credential);
   // Bounded invocation. Native SL/TP orders and the durable journal survive an
   // edge timeout; advance/close resumes the same run after its short lease.
   const deadline=Date.now()+40_000;
   do{
    await advanceOwnerDemoLifecycle({run:row!,venue,save,forceClose:body.action==='close'});
    if(row!.completed_at||row!.journal.state==='RECOVERY_REQUIRED')break;
    if(Date.now()+8000>=deadline)break;
    await new Promise(resolve=>setTimeout(resolve,1000));
   }while(Date.now()<deadline);
   if(!row!.completed_at)await save(row!.journal,true);
  }catch(error){
   // Credential/preflight failure before any entry can release its temporary
   // account guard. An uncertain entry stays active and recoverable.
   if(row&&!row.completed_at){
    const journal=structuredClone(row.journal);journal.lastError=safeError(error);
    if(!journal.commands.entry){journal.state='ABORTED';journal.final={flat:journal.preflight?.flat??null,ownOrdersRemaining:0,noEntrySubmission:true};}
    else journal.state='RECOVERY_REQUIRED';
    await save(journal,true);
   }
  }
  return json({success:row!.journal.state==='COMPLETE',...ownerDemoPublicReceipt(row!)});
 }catch(error){return json({success:false,error:safeError(error),...(row?{run_id:row.id,recovery:'USE_SAME_RUN_ID; NEVER_START_A_REPLACEMENT_WHILE_UNFINISHED'}:{})},409);}
});
