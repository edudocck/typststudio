import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const REPO='https://github.com/edudocck/typststudio.git';
const RAW='https://raw.githubusercontent.com/edudocck/typststudio/';
const valid=v=>/^\d{1,4}\.\d{1,4}\.\d{1,4}(?:\.\d{1,4})?$/.test(v);
function newer(a,b){const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<4;i++){const d=(x[i]||0)-(y[i]||0);if(d)return d>0;}return false;}
export function updateManager(BASE,VERSION,run,fail){
 const dir=path.join(BASE,'update'), inbox=path.join(dir,'inbox'), request=path.join(inbox,'request.json');
 async function status(){let s={state:'idle'};try{s=JSON.parse(await fs.readFile(path.join(dir,'status.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}try{await fs.access(request);if(s.state!=='running')s={state:'queued'};}catch(e){if(e.code!=='ENOENT')throw e;}return {...s,current:VERSION,repository:REPO};}
 async function check(){try{const {stdout}=await run('/usr/bin/git',['ls-remote','--exit-code',REPO,'refs/heads/main']);const sha=stdout.trim().split(/\s+/)[0];if(!/^[a-f0-9]{40}$/.test(sha))throw fail(502,'GitHub main nicht verfügbar');const {stdout:raw}=await run('/usr/bin/curl',['-fsS','--proto','=https','--max-time','15',RAW+sha+'/VERSION']);const version=raw.trim();if(!valid(version))throw fail(502,'Keine gültige VERSION in GitHub');return {current:VERSION,version,sha,available:newer(version,VERSION)};}catch(e){if(e.status)throw e;throw fail(502,'GitHub nicht erreichbar oder Repository enthält noch keine VERSION auf main');}}
 async function queue(d){if(!/^[a-f0-9]{40}$/.test(d.sha||''))throw fail(400,'Ungültiger Commit');const state=await status(),compiler=await compilerStatus();if(['queued','running'].includes(state.state)||['queued','running'].includes(compiler.state))throw fail(409,'Update läuft bereits');const v=await check();if(!v.available||v.sha!==d.sha)throw fail(409,'Keine passende neuere Version; erneut prüfen');const tmp=path.join(inbox,'.'+crypto.randomUUID());try{await fs.writeFile(tmp,JSON.stringify({sha:v.sha,version:v.version}),{mode:0o600,flag:'wx'});await fs.rename(tmp,request);}finally{await fs.rm(tmp,{force:true});}return {queued:true,version:v.version,sha:v.sha};}
 
 const compilerRequest=path.join(inbox,'compiler-request.json'),compilerMarker=path.join(dir,'compiler-enabled'),compilerStatusFile=path.join(dir,'compiler-status.json');
 const compilerEnabled=async()=>{try{const st=await fs.lstat(compilerMarker);return st.isFile()&&st.uid===0&&st.nlink===1&&(st.mode&0o022)===0;}catch{return false;}};
 async function compilerStatus(){let data={state:'idle'};try{data=JSON.parse(await fs.readFile(compilerStatusFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}try{await fs.access(compilerRequest);if(data.state!=='running')data={state:'queued'};}catch(e){if(e.code!=='ENOENT')throw e;}return {...data,enabled:await compilerEnabled()};}
 async function compilerCheck(){
  const {stdout:installed}=await run(path.join(BASE,'bin/typst'),['--version']),match=installed.match(/\b(\d+\.\d+\.\d+)\b/);if(!match)throw fail(502,'Installierte Typst-Version nicht ermittelbar');
  let release;try{const {stdout}=await run('/usr/bin/curl',['-fsS','--proto','=https','--max-time','15','--max-filesize','1048576','-H','Accept: application/vnd.github+json','https://api.github.com/repos/typst/typst/releases/latest']);release=JSON.parse(stdout);}catch{throw fail(502,'Offizielle Typst-Releases konnten nicht abgefragt werden');}
  const version=String(release.tag_name||'').replace(/^v/,'');if(!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)||release.draft||release.prerelease)throw fail(502,'Kein stabiler Typst-Release ermittelbar');
  const arch=({x64:'x86_64',arm64:'aarch64'})[process.arch],asset=release.assets?.find(a=>a.name==='typst-'+arch+'-unknown-linux-musl.tar.xz'),digest=typeof asset?.digest==='string'&&/^sha256:[a-f0-9]{64}$/.test(asset.digest)?asset.digest:null;
  return {current:match[1],installed:installed.trim(),version,available:newer(version,match[1]),enabled:await compilerEnabled(),verifiedAsset:!!digest,releaseUrl:'https://github.com/typst/typst/releases/tag/v'+version,command:'sudo '+path.join(BASE,'bin/typst')+' update '+version};
 }
 async function compilerQueue(d){
  const c=await compilerCheck(),s=await compilerStatus(),a=await status();if(!c.enabled)throw fail(409,'Compiler-Helfer ist noch nicht eingerichtet');if(!c.available||!c.verifiedAsset||d.version!==c.version)throw fail(409,'Kein verifizierbares passendes Compiler-Update; erneut prüfen');
  if(['queued','running'].includes(s.state)||['queued','running'].includes(a.state))throw fail(409,'Ein Update läuft bereits');
  const tmp=path.join(inbox,'.compiler-'+crypto.randomUUID());try{await fs.writeFile(tmp,JSON.stringify({version:c.version}),{mode:0o600,flag:'wx'});await fs.rename(tmp,compilerRequest);}finally{await fs.rm(tmp,{force:true});}return {queued:true,version:c.version};
 }
 return {status,check,queue,compilerCheck,compilerStatus,compilerQueue};

}
