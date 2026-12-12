/** Owner identity is configured server-side; user-editable metadata is never authority. */
export function configuredOwnerAllowed(configuredId:string|undefined,user:{id:string;email_confirmed_at?:string|null}|null):boolean {
  return Boolean(configuredId&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(configuredId)&&user?.id===configuredId&&user.email_confirmed_at);
}
