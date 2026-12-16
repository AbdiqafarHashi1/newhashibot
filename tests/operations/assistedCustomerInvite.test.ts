import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleAdminCustomerInvite, type InviteDatabase} from '../../supabase/functions/_shared/admin-customer-invite.ts';
import {MANUAL_MPESA_PHONE, isCurrentManualRecipient, manualMpesaWhatsAppUrl} from '../../src/lib/manualMpesaContact.ts';

function fixture(options: {role?: string; authorized?: boolean; reserve?: string; sendError?: boolean; ambiguous?: boolean; receiptError?: boolean} = {}) {
  const calls: {name: string; args: Record<string,unknown>}[] = [], invitations: {email: string; options: unknown}[]=[];
  const db = {
    auth: {getUser: async()=>({data:{user:options.authorized===false?null:{id:'verified-admin'}},error:null}), admin:{inviteUserByEmail:async(email:string,input:unknown)=>{
      invitations.push({email,options:input});if(options.ambiguous)throw Error('Provider timeout with secret data');
      return {data:{user:options.sendError?null:{id:'new-customer'}},error:options.sendError?Error('Secret provider details'):null};
    }}},
    from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{id:'verified-admin',role:options.role??'admin'},error:null})})})}),
    rpc:async(name:string,args:Record<string,unknown>)=>{calls.push({name,args});return name==='reserve_assisted_customer_invite'?{data:{state:options.reserve??'RESERVED',invitation_id:'invitation-id'},error:null}:{data:{state:options.sendError?'UNAVAILABLE':'INVITED'},error:options.receiptError?Error('storage failure'):null};},
  } as InviteDatabase;
  const invoke=(body:unknown={email:' Payer@example.test ',full_name:' New Customer '},origin='https://hashibot.example')=>handleAdminCustomerInvite(new Request('https://edge.example/invite',{method:'POST',headers:{Authorization:'Bearer real-user-token','Content-Type':'application/json'},body:JSON.stringify(body)}),db,origin);
  return {db,invoke,calls,invitations};
}
test('WhatsApp handoff uses the corrected destination and treats all supplied details as editable support text',()=>{
  assert.equal(MANUAL_MPESA_PHONE,'0748895235');
  assert.equal(isCurrentManualRecipient('0748895235'),true);assert.equal(isCurrentManualRecipient('0748895225'),false);
  const url=new URL(manualMpesaWhatsAppUrl({plan:'VIP 30 days',reference:'uk12345678',signupEmail:'buyer@example.test',name:'Customer\nname',telegramContact:'@buyer',publicReference:'HBM-ABC'}));
  assert.equal(url.origin,'https://wa.me');assert.equal(url.pathname,'/254748895235');
  const message=url.searchParams.get('text')!;
  for(const value of ['VIP 30 days','UK12345678','buyer@example.test','Customer name','@buyer','HBM-ABC','access follows account confirmation and payment approval'])assert.ok(message.includes(value));
  assert.ok(new URL(manualMpesaWhatsAppUrl()).searchParams.get('text')!.includes('request signup assistance'));
});
test('only a verified current administrator can invoke the invitation provider',async()=>{
  for(const options of [{authorized:false},{role:'user'}]){const f=fixture(options);const result=await f.invoke();assert.equal(result.status,options.authorized===false?401:403);assert.equal(f.invitations.length,0);assert.equal(f.calls.length,0);}
  const f=fixture();const result=await handleAdminCustomerInvite(new Request('https://edge.example',{method:'POST',body:'{}'}),f.db,'https://hashibot.example');assert.equal(result.status,401);assert.equal(f.invitations.length,0);
});
test('invitation sends the explicit app opt-in and configured callback, with no password, role or auto-confirm authority',async()=>{
  const f=fixture();const result=await f.invoke();assert.equal(result.status,200);assert.deepEqual(await result.json(),{state:'INVITED'});
  assert.deepEqual(f.invitations,[{email:'payer@example.test',options:{data:{full_name:'New Customer',hashibot_application:'fresh-launch-v1'},redirectTo:'https://hashibot.example/accept-invitation'}}]);
  assert.deepEqual(f.calls,[{name:'reserve_assisted_customer_invite',args:{p_actor:'verified-admin',p_email:'payer@example.test',p_name:'New Customer'}},{name:'complete_assisted_customer_invite',args:{p_id:'invitation-id',p_customer_id:'new-customer',p_success:true}}]);
  for(const extra of [{role:'admin'},{password:'chosen-by-owner'},{email_confirm:true},{redirectTo:'https://attacker.example'},{app_metadata:{role:'admin'}}]){const rejected=fixture();assert.equal((await rejected.invoke({email:'payer@example.test',full_name:'Customer',...extra})).status,422);assert.equal(rejected.invitations.length,0);}
  const invalid=fixture();assert.equal((await invalid.invoke(undefined,'https://attacker.example/path')).status,503);assert.equal(invalid.invitations.length,0);
});
test('existing accounts and reserved sends do not dispatch another invitation',async()=>{
  for(const state of ['ALREADY_REGISTERED','AWAITING_CONFIRMATION','INVITATION_PENDING']){const f=fixture({reserve:state});assert.deepEqual(await(await f.invoke()).json(),{state});assert.equal(f.invitations.length,0);assert.equal(f.calls.length,1);}
  const old=fixture({reserve:'LEGACY_IDENTITY_NOT_ENROLLED'});const blocked=await old.invoke();assert.equal(blocked.status,409);assert.deepEqual(await blocked.json(),{state:'LEGACY_IDENTITY_NOT_ENROLLED'});assert.equal(old.invitations.length,0);
});
test('provider errors and ambiguous sends never claim onboarding completion or retry automatically',async()=>{
  const failed=fixture({sendError:true});assert.equal((await failed.invoke()).status,503);assert.equal(failed.invitations.length,1);assert.equal(failed.calls[1].args.p_success,false);
  const uncertain=fixture({ambiguous:true});const response=await uncertain.invoke();assert.deepEqual(await response.json(),{state:'INVITATION_UNCONFIRMED'});assert.equal(uncertain.invitations.length,1);assert.equal(uncertain.calls.length,1,'reservation is kept after ambiguous send');
  const receipt=fixture({receiptError:true});assert.equal((await receipt.invoke()).status,503);assert.equal(receipt.invitations.length,1);
});
