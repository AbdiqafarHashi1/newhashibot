/** Runtime provenance for an owner-authorized configuration. Historical evidence is separate. */
export interface OwnerApprovedRuntimeProvenance {
 id:string;
 version:string;
 configuration_hash:string;
}
export function ownerApprovedRuntimeSource(p:OwnerApprovedRuntimeProvenance):string{
 return `owner_approved_release:${p.id}:${p.version}:${p.configuration_hash}`;
}
export function ownerApprovedRuntimeProvenance(c:{config_source?:string;owner_approved_release?:OwnerApprovedRuntimeProvenance}):OwnerApprovedRuntimeProvenance|null{
 const p=c.owner_approved_release;
 return p&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/i.test(p.id)&&/^\d{4}-\d{2}-\d{2}$/.test(p.version)&&/^fnv1a64:[0-9a-f]{16}$/.test(p.configuration_hash)&&c.config_source===ownerApprovedRuntimeSource(p)?p:null;
}
