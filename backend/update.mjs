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
 async function queue(d){if(!/^[a-f0-9]{40}$/.test(d.sha||''))throw fail(400,'Ungültiger Commit');const state=await status();if(['queued','running'].includes(state.state))throw fail(409,'Update läuft bereits');const v=await check();if(!v.available||v.sha!==d.sha)throw fail(409,'Keine passende neuere Version; erneut prüfen');const tmp=path.join(inbox,'.'+crypto.randomUUID());try{await fs.writeFile(tmp,JSON.stringify({sha:v.sha,version:v.version}),{mode:0o600,flag:'wx'});await fs.rename(tmp,request);}finally{await fs.rm(tmp,{force:true});}return {queued:true,version:v.version,sha:v.sha};}
 return {status,check,queue};
}
