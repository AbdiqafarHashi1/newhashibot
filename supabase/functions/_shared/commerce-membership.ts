/** Shared project Auth is not HashiBot enrollment. Do not infer membership from JWT metadata. */
export async function confirmedCommerceMember(db:any,user:{id?:string;email_confirmed_at?:string|null}|null):Promise<boolean>{
 if(!user?.id||!user.email_confirmed_at)return false;
 const {data,error}=await db.from('hashibot_profiles').select('id').eq('id',user.id).maybeSingle();
 return !error&&data?.id===user.id;
}
