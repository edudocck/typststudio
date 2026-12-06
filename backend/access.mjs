import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export function accessManager(BASE, legacyToken, fail) {
 const dir=path.join(BASE,'workspaces'), stateFile=path.join(BASE,'access','keys.json');
 const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
 const legacyHash=hash(legacyToken), now=()=>new Date().toISOString();
 const uuid=()=>crypto.randomUUID();
 let state;
 function save(next){const tmp=stateFile+'.'+uuid()+'.tmp';try{fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(tmp,stateFile);state=next;}finally{fs.rmSync(tmp,{force:true});}}
 function edit(fn){const next=structuredClone(state);const result=fn(next);save(next);return result;}
 try{state=JSON.parse(fs.readFileSync(stateFile,'utf8'));if(state.version!==1||!state.workspaces?.some(w=>w.id==='privat')||!Array.isArray(state.keys))throw Error('Ungültige Zugangsdatenbank');}
 catch(e){if(e.code!=='ENOENT')throw e;save({version:1,workspaces:[{id:'privat',name:'Privat',limitMiB:512,created:now()}],keys:[]});}
 function workspace(id){const w=state.workspaces.find(w=>w.id===id);if(!w)throw fail(404,'Arbeitsbereich nicht gefunden');return w;}
 function paths(id){workspace(id);return id==='privat'?{root:path.join(BASE,'projects'),out:path.join(BASE,'output','projects')}:{root:path.join(dir,id,'projects'),out:path.join(dir,id,'output')};}
 function authenticate(req){const h=req.headers.authorization||'';if(!/^Bearer [0-9a-f]{64}$/.test(h))return null;const digest=hash(h.slice(7));if(crypto.timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(legacyHash,'hex'))){if(!state.bootstrapLastUsed||Date.now()-Date.parse(state.bootstrapLastUsed)>60000)edit(s=>{s.bootstrapLastUsed=now();});return {id:'bootstrap',name:'Hauptzugang',role:'admin',workspace:'privat'};}
  const k=state.keys.find(k=>crypto.timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(k.hash,'hex')));if(!k||!k.active||(k.expires&&Date.parse(k.expires)<=Date.now()))return null;
  if(!k.lastUsed||Date.now()-Date.parse(k.lastUsed)>60000){edit(s=>{s.keys.find(x=>x.id===k.id).lastUsed=now();});}return publicKey(k);
 }
 function publicKey({hash,...k}){return k;}
 function label(v){if(typeof v!=='string'||!v.trim()||v.length>100||/[\x00-\x1f\x7f]/.test(v))throw fail(400,'Ungültige Bezeichnung');return v.trim();}
 function limit(v){if(!Number.isInteger(v)||v<16||v>1024)throw fail(400,'Speicherlimit: 16–1024 MiB');return v;}
 function expiry(v){if(v===null||v===''||v===undefined)return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v||Date.parse(v)<=Date.now())throw fail(400,'Ablaufdatum muss in der Zukunft liegen');return v;}
 async function size(p){let n=0;try{for(const e of await fsp.readdir(p,{withFileTypes:true})){const f=path.join(p,e.name);if(e.isSymbolicLink())throw fail(400,'Symbolische Links sind unzulässig');if(e.isDirectory())n+=await size(f);else if(e.isFile())n+=(await fsp.stat(f)).size;else throw fail(400,'Unzulässige Datei');}return n;}catch(e){if(e.code==='ENOENT')return 0;throw e;}}
 async function usage(id){const {root,out}=paths(id);return (await size(root))+(await size(out))+(await size(id==='privat'?path.join(BASE,'personal-fonts'):path.join(dir,id,'fonts')));}
 async function quota(id,extra=0,force=false){const w=workspace(id);if((extra>=0||force)&&(await usage(id))+extra>w.limitMiB*1024**2)throw fail(413,'Speicherlimit des Arbeitsbereichs erreicht');if(extra>0){const d=await fsp.statfs(BASE);if(d.bavail*d.bsize-extra<256*1024**2)throw fail(507,'Server-Speicherreserve unterschritten');}}
 async function overview(){return {workspaces:await Promise.all(state.workspaces.map(async w=>({...w,usedBytes:await usage(w.id)}))),keys:[{id:'bootstrap',name:'Hauptzugang',role:'admin',workspace:'privat',active:true,protected:true,expires:null,lastUsed:state.bootstrapLastUsed||null},...state.keys.map(publicKey)]};}
 async function createWorkspace(d){if(state.workspaces.length>=50)throw fail(409,'Maximal 50 Arbeitsbereiche');const w={id:uuid(),name:label(d.name),limitMiB:limit(d.limitMiB??128),created:now()};const p=path.join(dir,w.id);await fsp.mkdir(p,{mode:0o750});try{await fsp.mkdir(path.join(p,'projects'),{mode:0o750});await fsp.mkdir(path.join(p,'output'),{mode:0o750});edit(s=>s.workspaces.push(w));}catch(e){await fsp.rm(p,{recursive:true,force:true});throw e;}return w;}
 function updateWorkspace(id,d){workspace(id);return edit(s=>{const w=s.workspaces.find(w=>w.id===id);if('name'in d)w.name=label(d.name);if('limitMiB'in d)w.limitMiB=limit(d.limitMiB);return w;});}
 function createKey(d){if(state.keys.length>=200)throw fail(409,'Maximal 200 zusätzliche Schlüssel');workspace(d.workspace);const token=crypto.randomBytes(32).toString('hex');const k={id:uuid(),name:label(d.name),workspace:d.workspace,role:'user',active:true,expires:expiry(d.expires),created:now(),lastUsed:null,hash:hash(token)};edit(s=>s.keys.push(k));return {key:publicKey(k),token};}
 function updateKey(id,d){if(id==='bootstrap')throw fail(403,'Hauptzugang ist geschützt');return edit(s=>{const k=s.keys.find(k=>k.id===id);if(!k)throw fail(404,'Schlüssel nicht gefunden');if('active'in d){if(typeof d.active!=='boolean')throw fail(400,'Ungültiger Status');k.active=d.active;}if('name'in d)k.name=label(d.name);if('expires'in d)k.expires=expiry(d.expires);return publicKey(k);});}
 function rotate(id){if(id==='bootstrap')throw fail(403,'Hauptzugang ist geschützt');const token=crypto.randomBytes(32).toString('hex');return edit(s=>{const k=s.keys.find(k=>k.id===id);if(!k)throw fail(404,'Schlüssel nicht gefunden');k.hash=hash(token);k.lastUsed=null;return {key:publicKey(k),token};});}
 function deleteKey(id){if(id==='bootstrap')throw fail(403,'Hauptzugang ist geschützt');return edit(s=>{const i=s.keys.findIndex(k=>k.id===id);if(i<0)throw fail(404,'Schlüssel nicht gefunden');s.keys.splice(i,1);return {deleted:true};});}
 async function createAgent(d){
  const name=label(d.name),expires=expiry(d.expires),token=crypto.randomBytes(32).toString('hex');
  if(state.keys.length>=200)throw fail(409,'Maximal 200 zusätzliche Schlüssel');
  let w,created=false;
  if(d.workspace&&d.workspace!=='new'){w=workspace(d.workspace);}
  else{if(state.workspaces.length>=50)throw fail(409,'Maximal 50 Arbeitsbereiche');w={id:uuid(),name,limitMiB:limit(d.limitMiB??128),created:now()};created=true;}
  const k={id:uuid(),name,workspace:w.id,role:'user',type:'agent',active:true,expires,created:now(),lastUsed:null,hash:hash(token)};
  const p=path.join(dir,w.id);let made=false;
  try{
   if(created){await fsp.mkdir(p,{mode:0o750});made=true;await fsp.mkdir(path.join(p,'projects'),{mode:0o750});await fsp.mkdir(path.join(p,'output'),{mode:0o750});}
   edit(s=>{if(s.keys.length>=200||created&&s.workspaces.length>=50)throw fail(409,'Zugangslimit erreicht');if(created)s.workspaces.push(w);s.keys.push(k);});
   return {key:publicKey(k),token,workspace:w};
  }catch(e){if(made)await fsp.rm(p,{recursive:true,force:true});throw e;}
 }
 function keysFor(id){workspace(id);return state.keys.filter(k=>k.workspace===id).map(publicKey);}
 return {authenticate,workspace,paths,quota,overview,createWorkspace,updateWorkspace,createKey,updateKey,rotate,deleteKey,usage,keysFor,createAgent};
}
