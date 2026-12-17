// Private .env files are never bundled. The authorized download creates its
// account-scoped .env in memory only after provisioning succeeds.
export const agentFiles=import.meta.glob<string>([
 '/mt5-agent/*.py','/mt5-agent/*.ps1','/mt5-agent/*.cmd','/mt5-agent/.env.example','/mt5-agent/README.md','/mt5-agent/requirements.txt',
 '/mt5-agent/gold_turbo/**/*.py','/mt5-agent/mql5/**/*.mq5',
],{query:'?raw',import:'default'});
export async function loadMT5AgentFiles(){
 const files:Record<string,string>={};
 await Promise.all(Object.entries(agentFiles).map(async([path,read])=>{files[path.slice(1)]=await read();}));
 return files;
}
