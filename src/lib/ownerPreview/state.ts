/** Legacy presentation exports retained for source compatibility. Production has no preview login or administrator bypass. */
export const PREVIEW_FLAG = 'hashibot.owner-preview.v1';
export const isOwnerPreview = () => false;
export const isAdminPass = () => false;
export function enterAdminWorkspace(destination='/admin/launch') {
  const next=destination.startsWith('/admin/')?destination:'/admin/launch';
  window.location.assign('/login?returnTo='+encodeURIComponent(next));
}
export function enterOwnerPreview(destination='/admin/launch'){enterAdminWorkspace(destination);}
export function exitOwnerPreview(){window.sessionStorage.removeItem(PREVIEW_FLAG);window.location.replace('/');}
export function resetOwnerPreview(){window.location.reload();}
export const demonstrationLabel = 'DEMONSTRATION EVIDENCE — simulated; not verified performance, payment, membership or certification.';
