/** Build a reviewable local release; this script never calls a deployment API or loads secrets.
 * Usage: node scripts/build-telegram-presentation-release.mjs [--base <git-ref>]
 * Defaults to the merge base with origin/main and includes staged, unstaged and new function files.
 */
import {build,version as esbuildVersion} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access,mkdir,mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {dirname,extname,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const output=join(root,'.tmp','telegram-presentation-release');
const schema='telegram-presentation-release/v1';
const externals=['npm:*','jsr:*','https:*','node:*'];
const fontLicenses=new Map([
  ['supabase/functions/_shared/subscriber-media-display-font.ts','supabase/functions/_shared/subscriber-media-display-font.LICENSE.txt'],
]);
const sha256=value=>createHash('sha256').update(value).digest('hex');
const posix=value=>value.split(sep).join('/');
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
const unique=items=>[...new Set(items)].sort();
const exists=async path=>{try{await access(path);return true;}catch{return false;}};

let requestedBase;
for(let i=2;i<process.argv.length;i++){
  if(process.argv[i]==='--base'&&process.argv[i+1])requestedBase=process.argv[++i];
  else throw Error('Usage: node scripts/build-telegram-presentation-release.mjs [--base <git-ref>]');
}
const baseCommit=requestedBase?git('rev-parse','--verify',requestedBase+'^{commit}').trim():git('merge-base','HEAD','origin/main').trim();
const headCommit=git('rev-parse','HEAD').trim();
function changedFunctionPaths(){
  return unique([
    ...git('diff','--name-only','--no-renames','-z',baseCommit,'--','supabase/functions').split('\0'),
    ...git('ls-files','--others','--exclude-standard','-z','--','supabase/functions').split('\0'),
  ].filter(Boolean));
}
const changedPaths=changedFunctionPaths(),changed=new Set(changedPaths);
if(!changedPaths.length)throw Error('No changed or new supabase/functions files compared with '+baseCommit);

// One captured byte sequence per local input, shared by every entrypoint build.
// A final comparison rejects a release assembled while its input files were being edited.
const captured=new Map();
function capture(path){
  const absolute=resolve(path);if(!captured.has(absolute))captured.set(absolute,readFile(absolute));
  return captured.get(absolute);
}
const capturePlugin={name:'capture-release-inputs',setup(builder){
  builder.onLoad({filter:/\.(?:[cm]?[jt]sx?|json)$/,namespace:'file'},async args=>{
    const suffix=extname(args.path),loader=suffix==='.json'?'json':suffix.endsWith('tsx')?'tsx':suffix.endsWith('jsx')?'jsx':suffix.endsWith('ts')?'ts':'js';
    return{contents:await capture(args.path),loader,resolveDir:dirname(args.path)};
  });
}};
const entries=[];
for(const entry of await readdir(join(root,'supabase/functions'),{withFileTypes:true})){
  if(!entry.isDirectory()||entry.name.startsWith('_'))continue;
  const path=`supabase/functions/${entry.name}/index.ts`;
  if(await exists(join(root,path)))entries.push({name:entry.name,path});
}
entries.sort((a,b)=>a.name.localeCompare(b.name));
if(!entries.length)throw Error('No Edge Function entrypoints found');

const inspected=[],selected=[];
for(let start=0;start<entries.length;start+=4){
  await Promise.all(entries.slice(start,start+4).map(async entry=>{
    let result;
    try{
      result=await build({
        absWorkingDir:root,entryPoints:[entry.path],outfile:join(output,entry.name,'index.ts'),
        bundle:true,platform:'neutral',format:'esm',write:false,metafile:true,
        external:externals,logLevel:'silent',plugins:[capturePlugin],
      });
    }catch(error){
      const messages=Array.isArray(error?.errors)?error.errors.map(item=>item.text).join('; '):'local bundling failed';
      throw Error('Cannot trace '+entry.name+': '+messages);
    }
    const inputNames=Object.keys(result.metafile.inputs).map(path=>posix(relative(root,resolve(root,path)))).sort();
    const licenses=inputNames.flatMap(path=>fontLicenses.has(path)?[fontLicenses.get(path)]:[]);
    const changedInputs=inputNames.filter(path=>changed.has(path));
    const changedLicenses=licenses.filter(path=>changed.has(path));
    inspected.push({name:entry.name,entrypoint:entry.path,inputs:inputNames,affected:changedInputs.length+changedLicenses.length>0});
    if(!changedInputs.length&&!changedLicenses.length)return;
    if(result.outputFiles.length!==1)throw Error('Expected one standalone bundle for '+entry.name);

    // The glyph atlas is font software. Carry its supplied license inside every redistributed bundle.
    // A deployment tool may upload index.ts alone, so a neighboring license file is insufficient.
    const licenseHeaders=[];
    for(const path of licenses){
      const license=(await capture(join(root,path))).toString('utf8');
      if(license.includes('*/'))throw Error('Unexpected comment terminator in bundled license');
      licenseHeaders.push('/*! Bundled font license: '+path+'\n'+license+'\n*/\n');
    }
    const bytes=Buffer.concat([Buffer.from(licenseHeaders.join('')),Buffer.from(result.outputFiles[0].contents)]);
    const inputs=[];
    for(const path of unique([...inputNames,...licenses])){
      if(path.startsWith('../')||path.startsWith('/'))throw Error('Release input outside repository: '+path);
      const source=await capture(join(root,path));inputs.push({path,sha256:sha256(source),bytes:source.length,...(licenses.includes(path)?{kind:'license'}:{})});
    }
    selected.push({
      name:entry.name,sourceEntry:entry.path,releaseEntry:`${entry.name}/index.ts`,bytes:bytes.length,sha256:sha256(bytes),
      changedInputs,changedLicenses,inputs,sourceClosureSha256:sha256(JSON.stringify(inputs)),
      deploymentConfiguration:{verifyJwt:'PRESERVE_EXISTING_LIVE_SETTING',automaticOverrides:false},
      bytesToWrite:bytes,
    });
  }));
}
selected.sort((a,b)=>a.name.localeCompare(b.name));inspected.sort((a,b)=>a.name.localeCompare(b.name));
if(!selected.length)throw Error('Changed files do not intersect an Edge Function dependency graph');
for(const [path,promise] of captured){
  const original=await promise,current=await readFile(path);
  if(!original.equals(current))throw Error('Input changed while building; rerun: '+posix(relative(root,path)));
}
if(JSON.stringify(changedFunctionPaths())!==JSON.stringify(changedPaths)||git('rev-parse','HEAD').trim()!==headCommit)
  throw Error('Function change set or Git HEAD changed while building; rerun');

const changedFiles=[];
for(const path of changedPaths){
  const bytes=await exists(join(root,path))?await readFile(join(root,path)):null;
  changedFiles.push({path,sha256:bytes?sha256(bytes):null,bytes:bytes?.length??0,deleted:bytes===null});
}
const includedInputs=new Set(selected.flatMap(item=>item.inputs.map(input=>input.path)));
const functions=selected.map(({bytesToWrite,...item})=>item);
const manifest={
  schema,createdAt:new Date().toISOString(),baseCommit,headCommit,sourceState:'WORKING_TREE',
  selectionMethod:'Intersection of changed/new supabase/functions paths with transitive esbuild metafile inputs; adjacent font licenses follow their importing module.',
  build:{esbuildVersion,bundle:true,platform:'neutral',format:'esm',external:externals,externalRuntimeImportsExecuted:false,secretsLoaded:false},
  deployment:{performed:false,verifyJwt:'PRESERVE_EXISTING_LIVE_SETTING',liveConfigurationIncluded:false},
  changedFiles,entrypointsInspected:entries.length,requiredFunctions:functions.map(item=>item.name),functions,
  unaffectedFunctions:inspected.filter(item=>!item.affected).map(item=>item.name),
  changesNotInSelectedBundles:changedPaths.filter(path=>!includedInputs.has(path)),
  releaseSha256:sha256(JSON.stringify(functions.map(item=>({name:item.name,sha256:item.sha256,sourceClosureSha256:item.sourceClosureSha256})))),
};

await mkdir(join(root,'.tmp'),{recursive:true});
const staging=await mkdtemp(join(root,'.tmp','telegram-presentation-release-build-'));
try{
  for(const item of selected){await mkdir(join(staging,item.name));await writeFile(join(staging,item.releaseEntry),item.bytesToWrite);}
  const json=JSON.stringify(manifest,null,2)+'\n';
  await writeFile(join(staging,'manifest.json'),json);
  await writeFile(join(staging,'manifest.sha256'),sha256(json)+'  manifest.json\n');
  if(await exists(output)){
    const prior=JSON.parse(await readFile(join(output,'manifest.json'),'utf8'));
    if(prior.schema!==schema)throw Error('Refusing to replace a directory not owned by this release builder');
    await rm(output,{recursive:true});
  }
  await rename(staging,output);
}catch(error){await rm(staging,{recursive:true,force:true});throw error;}
console.log(JSON.stringify({
  manifest:posix(relative(root,join(output,'manifest.json'))),baseCommit,entrypointsInspected:entries.length,
  requiredFunctions:manifest.requiredFunctions,bundleBytes:functions.reduce((sum,item)=>sum+item.bytes,0),releaseSha256:manifest.releaseSha256,
  verifyJwt:'PRESERVE_EXISTING_LIVE_SETTING',deploymentPerformed:false,
},null,2));
