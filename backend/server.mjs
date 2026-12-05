import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns/promises';
import {accessManager} from './access.mjs';
import {fontManager} from './fonts.mjs';
import {updateManager} from './update.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile), BASE=path.dirname(path.dirname(fileURLToPath(import.meta.url))), FRONT=path.join(BASE,'frontend'), TOKEN=process.env.API_TOKEN, VERSION='0.3.8';
if(!TOKEN) throw Error('API_TOKEN fehlt');
let busy=false,remoteBusy=false;
const MAX=16*1024*1024, MAXPROJECT=64*1024*1024;
const fail=(status,message)=>Object.assign(Error(message),{status});
const access=accessManager(BASE,TOKEN,fail);
const fonts=fontManager(BASE,access,run,fail), updates=updateManager(BASE,VERSION,run,fail);
const idCheck=id=>{if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw fail(400,'Ungültige Projekt-ID');return id;};
function rel(p){if(typeof p!=='string'||p.length>500||!p||p.split('/').length>16||p.split('/').some(s=>!s||s.length>120||s==='.'||s==='..'||s.startsWith('.')||/[\\\x00-\x1f\x7f:]/.test(s)))throw fail(400,'Ungültiger Dateipfad');return p;}
async function exists(p){try{await fs.lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function locate(root,p,missing=false){let cur=root;const pieces=rel(p).split('/');for(let i=0;i<pieces.length;i++){cur=path.join(cur,pieces[i]);try{const st=await fs.lstat(cur);if(st.isSymbolicLink()||(st.isFile()&&st.nlink!==1)||(!st.isFile()&&!st.isDirectory())||(i<pieces.length-1&&!st.isDirectory()))throw fail(400,'Unzulässiger Pfad');}catch(e){if(e.code==='ENOENT'&&missing&&i===pieces.length-1)return cur;throw e;}}return cur;}
async function project(ROOT,id){const p=path.join(ROOT,idCheck(id));const s=await fs.lstat(p);if(!s.isDirectory()||s.isSymbolicLink())throw fail(404,'Projekt fehlt');return p;}
async function walk(dir,prefix=''){let result=[];for(const e of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'de'))){if(e.isSymbolicLink())throw fail(400,'Symbolische Links sind unzulässig');if(e.name.startsWith('.'))continue;const p=prefix+e.name;if(e.isDirectory()){result.push({path:p,type:'folder'});result.push(...await walk(path.join(dir,e.name),p+'/'));}else if(e.isFile()){const st=await fs.stat(path.join(dir,e.name));if(st.nlink!==1)throw fail(400,'Hardlinks sind unzulässig');result.push({path:p,type:'file',size:st.size});}else throw fail(400,'Unzulässige Datei');if(result.length>3000)throw fail(413,'Zu viele Dateien');}return result;}
async function safeTree(p){for(const e of await fs.readdir(p,{withFileTypes:true})){const f=path.join(p,e.name),st=await fs.lstat(f);if(st.isSymbolicLink()||(!st.isDirectory()&&!st.isFile())||(st.isFile()&&st.nlink!==1))throw fail(400,'Links und Spezialdateien sind unzulässig');if(st.isDirectory())await safeTree(f);}}
async function meta(p){try{return JSON.parse(await fs.readFile(path.join(p,'.studio.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw e;}}
async function atomic(p,data){const tmp=path.join(path.dirname(p),'.tmp-'+crypto.randomUUID());try{await fs.writeFile(tmp,data,{mode:0o640,flag:'wx'});await fs.rename(tmp,p);}finally{await fs.rm(tmp,{force:true});}}
async function saveMeta(p,m){await atomic(path.join(p,'.studio.json'),JSON.stringify(m));}
async function mainFile(p){const m=await meta(p);const files=(await walk(p)).filter(e=>e.type==='file'&&e.path.endsWith('.typ')&&e.path!==styleCodeName);return files.some(e=>e.path===m.main)?m.main:files.find(e=>e.path==='main.typ')?.path||files[0]?.path||null;}
async function invalidate(OUT,id){await fs.rm(path.join(OUT,id),{recursive:true,force:true});}
async function run(program,args,cwd=BASE){return exec(program,args,{cwd,env:{PATH:'/usr/bin:/bin',HOME:BASE,XDG_CACHE_HOME:path.join(BASE,'cache'),LANG:'C.UTF-8'},timeout:30000,killSignal:'SIGKILL',maxBuffer:1024*1024});}
async function body(req){let n=0,parts=[];for await(const b of req){n+=b.length;if(n>MAX*1.4)throw fail(413,'Anfrage zu groß');parts.push(b);}try{const d=JSON.parse(Buffer.concat(parts).toString('utf8'));if(!d||typeof d!=='object'||Array.isArray(d))throw Error();return d;}catch{throw fail(400,'Ungültiges JSON');}}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
async function readBinary(file){const st=await fs.stat(file);if(!st.isFile()||st.size>MAXPROJECT)throw fail(413,'Datei zu groß');return fs.readFile(file);}
async function binary(res,file,type,name){return sendBinary(res,await readBinary(file),type,name);}
function sendBinary(res,b,type,name){res.writeHead(200,{'Content-Type':type,'Content-Length':b.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(name?{'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(name)}`}:{})});res.end(b);}
function decode(d){if(typeof d!=='string'||d.length>MAX*1.34+8||!/^[A-Za-z0-9+/]*={0,2}$/.test(d))throw fail(400,'Ungültiger Upload');const b=Buffer.from(d,'base64');if(b.length>MAX)throw fail(413,'Datei zu groß');return b;}
async function quota(p,extra=0){const items=await walk(p);if(items.reduce((a,e)=>a+(e.size||0),0)+extra>MAXPROJECT)throw fail(413,'Projektlimit 64 MiB überschritten');}
async function locked(fn){if(busy)throw fail(409,'Dienst beschäftigt');busy=true;try{return await fn();}finally{busy=false;}}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.ttf':'font/ttf','.woff':'font/woff','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.txt':'text/plain'};

// BEGIN MEDIA 030
const mediaExt=/\.(png|jpe?g|svg|webp|gif|pdf|csv|json|xml|ya?ml|toml|bib|txt|md|typ)$/i;
const mediaText=/\.(typ|txt|md|csv|json|xml|bib|svg|ya?ml|toml)$/i;
function mediaKind(p){return /\.(png|jpe?g|svg|webp|gif)$/i.test(p)?'image':/\.pdf$/i.test(p)?'pdf':/\.(csv|json|xml|ya?ml|toml|bib)$/i.test(p)?'data':/\.(typ|md|txt)$/i.test(p)?'text':'other';}
function publicIPv4(ip){
 if(net.isIP(ip)!==4)return false;
 const [a,b,c]=ip.split('.').map(Number);
 return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===88&&c===99)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
function remoteURL(s){
 if(typeof s!=='string'||s.length>2048)throw fail(400,'Ungültige URL');
 let u;try{u=new URL(s);}catch{throw fail(400,'Ungültige URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443'||!u.hostname||u.hostname.endsWith('.local')||u.hostname.endsWith('.internal')||u.hostname==='localhost'||u.hostname.includes(':')||net.isIP(u.hostname)&&!publicIPv4(u.hostname))throw fail(400,'Nur öffentliche HTTPS-Adressen ohne Zugangsdaten und Sonderports sind erlaubt');
 return u;
}
async function resolvePublic(host){
 let timeout;
 try{
  const a=await Promise.race([dns.lookup(host,{family:4,all:true}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(fail(408,'DNS-Zeitlimit')),5000);})]);
  if(!a.length||a.some(x=>!publicIPv4(x.address)))throw fail(400,'Nicht öffentliche Zieladresse gesperrt');
  return a[0].address;
 }catch(e){if(e.status)throw e;throw fail(422,'DNS-Auflösung fehlgeschlagen');}finally{clearTimeout(timeout);}
}
async function importRemote(url){
 const deadline=Date.now()+25000;
 for(let redirects=0;redirects<=3;redirects++){
  const u=remoteURL(url),ip=await resolvePublic(u.hostname),left=deadline-Date.now();if(left<=0)throw fail(408,'Download-Zeitlimit');
  const result=await new Promise((resolve,reject)=>{
   let finished=false,timeout;
   const finish=(err,result)=>{if(finished)return;finished=true;clearTimeout(timeout);err?reject(err):resolve(result);};
   const req=https.request({hostname:ip,port:443,servername:net.isIP(u.hostname)?undefined:u.hostname,checkServerIdentity:(_,cert)=>tls.checkServerIdentity(u.hostname,cert),path:u.pathname+u.search,method:'GET',agent:false,headers:{Host:u.host,Accept:'*/*','Accept-Encoding':'identity','User-Agent':'TypstStudio/0.3.8'}},res=>{
    if([301,302,303,307,308].includes(res.statusCode)){const loc=res.headers.location;res.destroy();if(!loc)return finish(fail(422,'Weiterleitung ohne Ziel'));try{return finish(null,{redirect:new URL(loc,u).href});}catch{return finish(fail(400,'Ungültige Weiterleitung'));}}
    if(res.statusCode!==200){res.destroy();return finish(fail(422,'Download HTTP '+res.statusCode));}
    if(Number(res.headers['content-length'])>MAX){res.destroy();return finish(fail(413,'Datei größer als 16 MiB'));}
    if(res.headers['content-encoding']&&!/^identity$/i.test(res.headers['content-encoding'])){res.destroy();return finish(fail(422,'Komprimierte HTTP-Antwort nicht unterstützt'));}
    const chunks=[];let n=0;
    res.on('data',b=>{n+=b.length;if(n>MAX){finish(fail(413,'Datei größer als 16 MiB'));res.destroy();}else chunks.push(b);});
    res.on('end',()=>finish(null,{data:Buffer.concat(chunks)}));res.on('error',()=>finish(fail(422,'Download fehlgeschlagen')));res.on('aborted',()=>finish(fail(422,'Download abgebrochen')));
   });
   timeout=setTimeout(()=>{finish(fail(408,'Download-Zeitlimit'));req.destroy();},left);req.on('error',()=>finish(fail(422,'HTTPS-Download fehlgeschlagen')));req.end();
  });
  if(result.redirect){url=result.redirect;continue;}return result.data;
 }
 throw fail(422,'Zu viele Weiterleitungen');
}
function resolveAsset(source,ref){
 if(!ref||/^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref)||ref.includes('\\')||ref.includes('\x00'))return '';
 const p=path.posix.normalize(ref.startsWith('/')?ref.slice(1):path.posix.join(path.posix.dirname(source),ref));
 return p==='..'||p.startsWith('../')||p==='.'?'':p;
}
function assetReferences(source,content){
 const out=[];let fence=false,block=false;
 for(const [i,line] of content.split('\n').entries()){
  if(/^\s*(?:\x60{3,}|~{3,})/.test(line)){fence=!fence;continue;}
  if(fence)continue;
  if(block){if(line.includes('*/'))block=false;continue;}
  if(/^\s*\/\*/.test(line)){block=!line.includes('*/');continue;}
  if(/^\s*\/\//.test(line))continue;
  const patterns=/\.md$/i.test(source)?[/!?\[[^\]\n]*\]\(([^)\s]+)\)/g]:[/(?:\b(?:image|read|csv|json|yaml|xml|toml|bibliography)\s*\(|#(?:include|import)\s+)("(?:\\.|[^"\\])*")/g];
  for(const re of patterns)for(const m of line.matchAll(re)){
   let ref=m[1];if(!/\.md$/i.test(source)){try{ref=JSON.parse(ref);}catch{continue;}}
   const target=resolveAsset(source,ref);if(target)out.push({target,source,line:i+1});
  }
 }
 return out;
}
async function mediaIndex(p){
 const entries=await walk(p),files=entries.filter(e=>e.type==='file'),hashes=new Map(),refs=new Map();
 for(const e of files){
  if(/\.(typ|md)$/i.test(e.path)&&e.size<=2*1024*1024){const source=await fs.readFile(await locate(p,e.path),'utf8');for(const r of assetReferences(e.path,source)){if(!refs.has(r.target))refs.set(r.target,[]);if(refs.get(r.target).length<20)refs.get(r.target).push({file:r.source,line:r.line});}}
  if(!mediaExt.test(e.path))continue;
  const hash=crypto.createHash('sha256').update(await fs.readFile(await locate(p,e.path))).digest('hex');
  e.sha256=hash;e.kind=mediaKind(e.path);if(!hashes.has(hash))hashes.set(hash,[]);hashes.get(hash).push(e.path);
 }
 const media=files.filter(e=>e.sha256&&e.path!==styleConfigName).map(e=>({...e,references:refs.get(e.path)||[],duplicateCount:hashes.get(e.sha256).length-1,duplicates:hashes.get(e.sha256).filter(x=>x!==e.path).slice(0,20)}));
 const categories={image:0,pdf:0,data:0,text:0,other:0};for(const e of files)categories[mediaKind(e.path)]+=e.size;
 return {files:media,folders:entries.filter(e=>e.type==='folder').map(e=>e.path),projectBytes:files.reduce((n,e)=>n+e.size,0),categories,duplicateGroups:[...hashes.values()].filter(x=>x.length>1)};
}
async function writeMedia(p,id,workspace,OUT,d,bytes){
 const name=rel(d.path);if(!mediaExt.test(name))throw fail(400,'Dateiformat nicht unterstützt');
 if(bytes.length>MAX||(mediaText.test(name)&&bytes.length>2*1024*1024))throw fail(413,'Datei zu groß');
 const dest=await locate(p,name,true);
 const hash=crypto.createHash('sha256').update(bytes).digest('hex'),duplicates=[];
 for(const e of await walk(p))if(e.type==='file'&&e.size===bytes.length){const h=crypto.createHash('sha256').update(await fs.readFile(await locate(p,e.path))).digest('hex');if(h===hash)duplicates.push(e.path);}
 if(duplicates.length&&!d.allowDuplicate)return {saved:false,duplicate:true,paths:duplicates.slice(0,20),duplicateCount:duplicates.length,sha256:hash};
 if(await exists(dest))throw fail(409,'Zieldatei existiert');
 await quota(p,bytes.length);await access.quota(workspace,bytes.length);await atomic(dest,bytes);await invalidate(OUT,id);
 return {saved:true,path:name,sha256:hash,bytes:bytes.length};
}
// END MEDIA 030


// BEGIN STYLES 035
const defaultStyles=[{"id":"merksatz","label":"Merksatz","group":"Wissensvermittlung","icon":"!","accent":"#3275ae","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"definition","label":"Definition","group":"Wissensvermittlung","icon":"D","accent":"#3275ae","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"fachbegriff","label":"Fachbegriff","group":"Wissensvermittlung","icon":"F","accent":"#3275ae","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"beispiel","label":"Beispiel","group":"Wissensvermittlung","icon":"B","accent":"#3275ae","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"zusatzwissen","label":"Zusatzwissen","group":"Wissensvermittlung","icon":"+","accent":"#3275ae","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"zusammenfassung","label":"Zusammenfassung","group":"Wissensvermittlung","icon":"Σ","accent":"#3275ae","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"ausgangssituation","label":"Ausgangssituation","group":"Aufgaben und Lernaktivitäten","icon":"A","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"arbeitsauftrag","label":"Arbeitsauftrag","group":"Aufgaben und Lernaktivitäten","icon":"→","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":true,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"uebungsaufgabe","label":"Übungsaufgabe","group":"Aufgaben und Lernaktivitäten","icon":"Ü","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":true,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"lernziel","label":"Lernziel","group":"Aufgaben und Lernaktivitäten","icon":"◎","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"transferaufgabe","label":"Transferaufgabe","group":"Aufgaben und Lernaktivitäten","icon":"↔","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":true,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"vertiefungsaufgabe","label":"Vertiefungsaufgabe","group":"Aufgaben und Lernaktivitäten","icon":"+","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":true,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"reflexion","label":"Reflexion","group":"Aufgaben und Lernaktivitäten","icon":"?","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"diskussion","label":"Diskussionsimpuls","group":"Aufgaben und Lernaktivitäten","icon":"?","accent":"#9a641e","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"hinweis","label":"Hinweis","group":"Hilfestellungen","icon":"i","accent":"#527b68","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"praxistipp","label":"Praxistipp","group":"Hilfestellungen","icon":"!","accent":"#527b68","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"warnung","label":"Warnung","group":"Hilfestellungen","icon":"!","accent":"#527b68","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"hilfe","label":"Hilfestellung","group":"Hilfestellungen","icon":"?","accent":"#527b68","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"fehler","label":"Typischer Fehler","group":"Hilfestellungen","icon":"×","accent":"#527b68","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"anleitung","label":"Anleitung","group":"Hilfestellungen","icon":"→","accent":"#527b68","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"musterloesung","label":"Musterlösung","group":"Ergebnissicherung und Leistungskontrolle","icon":"✓","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":true,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"loesungsweg","label":"Lösungsweg","group":"Ergebnissicherung und Leistungskontrolle","icon":"→","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":true,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"ergebnis","label":"Ergebnis","group":"Ergebnissicherung und Leistungskontrolle","icon":"=","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"selbstkontrolle","label":"Selbstkontrolle","group":"Ergebnissicherung und Leistungskontrolle","icon":"✓","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"checkliste","label":"Checkliste","group":"Ergebnissicherung und Leistungskontrolle","icon":"✓","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"pruefungsaufgabe","label":"Prüfungsaufgabe","group":"Ergebnissicherung und Leistungskontrolle","icon":"P","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":true,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"bewertungskriterien","label":"Bewertungskriterien","group":"Ergebnissicherung und Leistungskontrolle","icon":"✓","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":true,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"antwortfeld","label":"Antwortfeld","group":"Ergebnissicherung und Leistungskontrolle","icon":"✎","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":true},{"id":"notizfeld","label":"Notizfeld","group":"Ergebnissicherung und Leistungskontrolle","icon":"✎","accent":"#7865a0","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":true},{"id":"formel","label":"Formel","group":"Fachspezifische Elemente","icon":"ƒ","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"rechenbeispiel","label":"Rechenbeispiel","group":"Fachspezifische Elemente","icon":"=","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"zitat","label":"Zitat","group":"Fachspezifische Elemente","icon":"„","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"quellenhinweis","label":"Quellenhinweis","group":"Fachspezifische Elemente","icon":"Q","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"gesetzestext","label":"Gesetzestext","group":"Fachspezifische Elemente","icon":"§","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"rezept","label":"Rezept","group":"Fachspezifische Elemente","icon":"R","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"experiment","label":"Experiment","group":"Fachspezifische Elemente","icon":"E","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"codebeispiel","label":"Quellcodebeispiel","group":"Fachspezifische Elemente","icon":"<>","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"materialsammlung","label":"Materialsammlung","group":"Fachspezifische Elemente","icon":"M","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"vertiefung","label":"Vertiefung","group":"Fachspezifische Elemente","icon":"+","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false},{"id":"digitalmaterial","label":"Digitales Zusatzmaterial","group":"Fachspezifische Elemente","icon":"↗","accent":"#52718a","background":"#f5f7fa","color":"#222222","font":"","size":10,"weight":"regular","stroke":0.8,"radius":4,"padding":8,"spacing":6,"heading":true,"showIcon":true,"numbered":false,"teacher":false,"breakable":true,"hidden":false,"favorite":false,"field":false}];
const styleBase="// Typst Studio: automatisch erzeugte Stilbibliothek\n#let studio-lehrkraft = sys.inputs.at(\"studio-mode\", default: \"schueler\") == \"lehrkraft\"\n#let studio-aufgaben = counter(\"studio-aufgaben\")\n#let studio-punkte = counter(\"studio-punkte\")\n#let studio-gesamtpunkte() = context studio-punkte.final().first()\n#let studio-box(body, title: \"\", icon: \"\", accent: black, bg: white, ink: black, font: \"\", size: 10pt, weight: \"regular\", stroke-width: 1pt, radius: 4pt, padding: 8pt, spacing: 6pt, heading: true, numbered: false, teacher: false, breakable: true, field: false, punkte: 0, dauer: none, sozialform: none, niveau: none, zeilen: 3) = {\n  if not teacher or studio-lehrkraft {\n    if numbered { studio-aufgaben.step() }\n    if punkte > 0 { studio-punkte.update(n => n + punkte) }\n    block(width: 100%, fill: bg, stroke: stroke-width + accent, radius: radius, inset: padding, above: spacing, below: spacing, breakable: breakable)[\n      #set text(size: size, fill: ink, weight: weight)\n      #let content = [\n        #if heading [\n          #text(fill: accent, weight: \"bold\")[\n            #if icon != \"\" [#icon #h(3pt)]\n            #title#if numbered [ #context studio-aufgaben.display()]\n          ]\n          #linebreak()\n        ]\n        #if punkte > 0 or dauer != none or sozialform != none or niveau != none [\n          #text(size: 8pt, fill: accent)[\n            #if punkte > 0 [#punkte P. #h(5pt)]\n            #if dauer != none [#dauer #h(5pt)]\n            #if sozialform != none [#sozialform #h(5pt)]\n            #if niveau != none [Niveau #niveau]\n          ]\n          #linebreak()\n        ]\n        #body\n        #if field {\n          for i in range(calc.min(30, calc.max(1, zeilen))) {\n            v(9pt)\n            line(length: 100%, stroke: .4pt + gray)\n          }\n        }\n      ]\n      #if font != \"\" { text(font: font, content) } else { content }\n    ]\n  }\n}\n";
const styleConfigName='stile.json',styleCodeName='stile.typ';
function cleanStyle(s){
 if(!s||typeof s!=='object'||!/^[a-z][a-z0-9-]{0,47}$/.test(s.id)||s.id.startsWith('studio-')||['text','block','page','image','table','heading','list','enum','figure','line','quote','raw','strong','emph','link','align','counter','context','set','show','let','import','include','if','else','for','while','return','break','continue','none','auto','true','false','math','std','rect','circle','box','grid','stack','read','json','csv','rgb','black','white','gray','sys','calc','range','v','h','str','int','content','label','state','query','metadata','par','document','outline','ref','cite','bibliography'].includes(s.id))throw fail(400,'Ungültiger oder reservierter Stilname');
 const str=(v,max)=>typeof v==='string'&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)?v:'';
 const color=(v,f)=>/^#[0-9a-f]{6}$/i.test(v)?v:f;
 const num=(v,a,b,f)=>typeof v==='number'&&Number.isFinite(v)?Math.max(a,Math.min(b,v)):f;
 const label=str(s.label,100),group=str(s.group,100);if(!label||!group)throw fail(400,'Bezeichnung und Gruppe erforderlich');
 return {id:s.id,label,group,icon:str(s.icon,12),...(s.iconSet===undefined?{}:{iconSet:['outline','color','mono','none','symbol'].includes(s.iconSet)?s.iconSet:'symbol'}),...(s.iconShape===undefined?{}:{iconShape:['book','bulb','task','warning','check','math','note','info','quote','code','link','target','recipe','experiment','folder','arrow'].includes(s.iconShape)?s.iconShape:'info'}),accent:color(s.accent,'#3275ae'),background:color(s.background,'#f5f7fa'),color:color(s.color,'#222222'),font:str(s.font,120),size:num(s.size,6,36,10),weight:['regular','medium','bold'].includes(s.weight)?s.weight:'regular',stroke:num(s.stroke,0,5,.8),radius:num(s.radius,0,24,4),padding:num(s.padding,0,36,8),spacing:num(s.spacing,0,36,6),heading:s.heading!==false,showIcon:s.showIcon!==false,numbered:!!s.numbered,teacher:!!s.teacher,breakable:s.breakable!==false,hidden:!!s.hidden,favorite:!!s.favorite,field:!!s.field};
}
function cleanLibrary(data){
 if(!Array.isArray(data)||data.length>120||!data.length)throw fail(400,'1 bis 120 Stile erforderlich');
 const styles=data.map(cleanStyle),ids=new Set();for(const s of styles){if(ids.has(s.id))throw fail(400,'Doppelter Stilname: '+s.id);ids.add(s.id);}return styles;
}
function legacyStyleSource(styles){
 const q=JSON.stringify;let out=styleBase;
 for(const s of styles)out+='\n#let '+s.id+'(body, punkte: 0, dauer: none, sozialform: none, niveau: none, zeilen: 3) = studio-box(body, title: '+q(s.label)+', icon: '+q(s.showIcon?s.icon:'')+', accent: rgb('+q(s.accent)+'), bg: rgb('+q(s.background)+'), ink: rgb('+q(s.color)+'), font: '+q(s.font)+', size: '+s.size+'pt, weight: '+q(s.weight)+', stroke-width: '+s.stroke+'pt, radius: '+s.radius+'pt, padding: '+s.padding+'pt, spacing: '+s.spacing+'pt, heading: '+s.heading+', numbered: '+s.numbered+', teacher: '+s.teacher+', breakable: '+s.breakable+', field: '+s.field+', punkte: punkte, dauer: dauer, sozialform: sozialform, niveau: niveau, zeilen: zeilen)\n';
 return out;
}

// BEGIN STYLE LIBRARY 037
const styleShapes={book:'M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3z M12 6v15',bulb:'M9 18h6 M10 21h4 M8 14a7 7 0 1 1 8 0l-1 2H9z',task:'M7 3h10v3h3v15H4V6h3z M8 3v4h8V3 M8 11h8 M8 15h8',warning:'M12 3 22 21H2z M12 9v5 M12 17v.2',check:'M4 12l5 5L20 6',math:'M5 5h14 M5 19h14 M7 12h10 M12 8v8',note:'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h6',info:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 11v6 M12 7v.2',quote:'M4 7h6v6H6l-2 4 M14 7h6v6h-4l-2 4',code:'M9 6 3 12l6 6 M15 6l6 6-6 6 M13 4l-2 16',link:'M9 15l6-6 M8 17l-2 2a4 4 0 0 1-5-5l5-5a4 4 0 0 1 5 0 M16 7l2-2a4 4 0 0 1 5 5l-5 5a4 4 0 0 1-5 0',target:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10 M12 12h.2',recipe:'M5 3v7 M9 3v7 M5 7h4 M7 10v11 M17 3v18 M17 3c-4 3-4 9 0 9',experiment:'M9 3h6 M10 3v7L4 20h16l-6-10V3 M8 15h8',folder:'M3 6h7l2 3h9v12H3z',arrow:'M3 12h18 M15 6l6 6-6 6'};
function styleShape(s){if(s.iconShape&&styleShapes[s.iconShape])return s.iconShape;const id=s.id;return /definition|fachbegriff|gesetz|vertiefung|zusammenfassung/.test(id)?'book':/merksatz|praxistipp/.test(id)?'bulb':/aufgabe|arbeitsauftrag|anleitung/.test(id)?'task':/warnung|fehler/.test(id)?'warning':/loesung|kontrolle|checkliste|ergebnis|bewertung/.test(id)?'check':/formel|rechen/.test(id)?'math':/antwort|notiz/.test(id)?'note':/zitat/.test(id)?'quote':/code/.test(id)?'code':/digital/.test(id)?'link':/lernziel/.test(id)?'target':/rezept/.test(id)?'recipe':/experiment/.test(id)?'experiment':/material/.test(id)?'folder':/ausgang|transfer/.test(id)?'arrow':'info';}
function iconSvg(s){
 const shape=styleShape(s),set=s.iconSet||'symbol',accent=/^#[0-9a-f]{6}$/i.test(s.accent)?s.accent:'#3275ae';
 if(!s.showIcon||set==='none'||set==='symbol')return null;
 const color=set==='mono'?'#222222':set==='color'?'#ffffff':accent;
 return '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">'+(set==='color'?'<rect x="0" y="0" width="24" height="24" rx="5" fill="'+accent+'"/>':'')+'<path d="'+styleShapes[shape]+'" fill="none" stroke="'+color+'" stroke-width="'+(set==='mono'?2:1.6)+'" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}
function styleSource037(styles){
 if(!styles.some(s=>s.iconSet&&s.iconSet!=='symbol'))return legacyStyleSource(styles);
 let out=legacyStyleSource(styles);
 for(const s of styles){const svg=iconSvg(s),old='icon: '+JSON.stringify(s.showIcon?s.icon:'')+', accent:',next=svg?'image(bytes('+JSON.stringify(svg)+'), width: 10pt)':s.iconSet==='none'?'""':null;if(!next)continue;const start=out.indexOf('\n#let '+s.id+'(body,');if(start<0)continue;const end=out.indexOf('\n',start+1),line=out.slice(start,end<0?undefined:end);out=out.slice(0,start)+line.replace(old,()=> 'icon: '+next+', accent:')+(end<0?'':out.slice(end));}
 return out;
}
function styleSource(styles){
 const old=styleSource037(styles);
 return old.replace('#if icon != "" [#icon #h(3pt)]','#if icon != "" [#box(baseline: 20%)[#icon]#h(4pt)]');
}
function initialStyles037(){return defaultStyles.map(s=>({...s,iconSet:'outline',iconShape:styleShape(s)}));}
async function styleAvailability(p){
 const c=await locate(p,styleCodeName,true),j=await locate(p,styleConfigName,true);
 return {code:await exists(c),config:await exists(j)};
}
async function ensureStyles037(p,workspace,OUT,id){
 const a=await styleAvailability(p);
 if(a.code&&a.config){
  const previous=await readStyles(p),code=await locate(p,styleCodeName),source=await fs.readFile(code,'utf8'),next=styleSource(previous.styles);
  if(source===next)return 'existing';
  if(source!==styleSource037(previous.styles))return 'custom';
  const delta=Buffer.byteLength(next)-Buffer.byteLength(source);
  await quota(p,delta);await access.quota(workspace,delta);
  await atomic(code,next);await invalidate(OUT,id);return 'migrated-header';
 }
 if(a.code&&!a.config){
  const source=await fs.readFile(await locate(p,styleCodeName),'utf8'),sets=[defaultStyles,initialStyles037()];
  const styles=sets.find(x=>source===styleSource(x)||source===styleSource037(x));
  if(!styles)return 'custom';
  const data=JSON.stringify({version:1,styles},null,2)+'\n';
  await quota(p,Buffer.byteLength(data));await access.quota(workspace,Buffer.byteLength(data));
  await atomic(await locate(p,styleConfigName,true),data);return await ensureStyles037(p,workspace,OUT,id);
 }
 if(a.config&&!a.code){const previous=await readStyles(p);await saveStyles(p,workspace,OUT,id,previous.styles);return 'restored-code';}
 await saveStyles(p,workspace,OUT,id,initialStyles037());return 'installed';
}
// END STYLE LIBRARY 037

async function readStyles(p){
 const file=await locate(p,styleConfigName,true);
 if(!await exists(file))return {installed:false,custom:await exists(await locate(p,styleCodeName,true)),styles:initialStyles037()};
 const st=await fs.stat(file);if(st.size>256*1024)throw fail(413,'Stilbibliothek zu groß');
 const data=JSON.parse(await fs.readFile(file,'utf8'));return {installed:true,styles:cleanLibrary(data.styles)};
}
async function saveStyles(p,workspace,OUT,id,styles){
 const conf=await locate(p,styleConfigName,true),code=await locate(p,styleCodeName,true);
 const previous=await readStyles(p);
 const oldCode=await exists(code)?await fs.readFile(code,'utf8'):null;
 if(oldCode!==null&&(!previous.installed||(oldCode!==styleSource(previous.styles)&&oldCode!==styleSource037(previous.styles))))throw fail(409,'stile.typ wurde manuell verändert. Bitte sichern und umbenennen; keine Datei wird überschrieben.');
 const next=styleSource(styles),data=JSON.stringify({version:1,styles},null,2)+'\n';
 const oldConf=await exists(conf)?await fs.readFile(conf,'utf8'):null;
 const delta=Buffer.byteLength(data)+Buffer.byteLength(next)-Buffer.byteLength(oldConf||'')-Buffer.byteLength(oldCode||'');
 await quota(p,delta);await access.quota(workspace,delta);
 try{await atomic(code,next);await atomic(conf,data);}catch(e){if(oldCode===null)await fs.rm(code,{force:true});else await atomic(code,oldCode);throw e;}
 await invalidate(OUT,id);return {installed:true,styles};
}
async function stylePreview(p,workspace,s){
 const source=styleSource([s])+'\n#set page(width: 105mm, height: auto, margin: 4mm)\n#set text(lang: "de")\n#'+s.id+(s.field?'(zeilen: 2)':'')+'[Beispieltext für diesen logischen Stil.]\n';
 const key=crypto.createHash('sha256').update(source).update(workspace).digest('hex');
 const cache=path.join(BASE,'cache'),dest=path.join(cache,'style035-'+key+'.png');
 if(await exists(dest))return readBinary(dest);
 const disk=await fs.statfs(BASE);if(disk.bavail*disk.bsize<320*1024**2)throw fail(507,'Speicherreserve unterschritten');
 const dir=await fs.mkdtemp(path.join(cache,'style-'));let bytes;
 try{await fonts.ensure(workspace);const src=path.join(dir,'sample.typ'),pdf=path.join(dir,'sample.pdf'),png=path.join(dir,'sample.png');await fs.writeFile(src,source);await run(path.join(BASE,'bin/typst'),['compile','--root',dir,'--input','studio-mode=lehrkraft',...fonts.args(workspace),src,pdf],dir);await run('/usr/bin/pdftoppm',['-f','1','-l','1','-scale-to','440','-png','-singlefile',pdf,png.slice(0,-4)],dir);bytes=await fs.readFile(png);if(bytes.length>512*1024)throw fail(413,'Vorschau zu groß');await atomic(dest,bytes);}
 finally{await fs.rm(dir,{recursive:true,force:true});}
 const entries=(await fs.readdir(cache)).filter(n=>/^style035-[a-f0-9]{64}\.png$/.test(n));if(entries.length>240){const dated=await Promise.all(entries.map(async n=>({n,t:(await fs.stat(path.join(cache,n))).mtimeMs})));for(const e of dated.sort((a,b)=>a.t-b.t).slice(0,entries.length-240))await fs.rm(path.join(cache,e.n),{force:true});}
 return bytes;
}
// END STYLES 035


// BEGIN ACCOUNTS 036
const accountFile=path.join(BASE,'access','accounts.json');
const accountHash=s=>crypto.createHash('sha256').update(s).digest('hex');
const accountSecret=()=>crypto.randomBytes(32).toString('hex');
const emailNorm=s=>typeof s==='string'?s.trim().toLowerCase():'';
function validEmail(s){return typeof s==='string'&&s.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(s);}
function passwordValid(s){return typeof s==='string'&&[...s].length>=8&&Buffer.byteLength(s)<=512&&[/\p{Lu}/u,/\p{Ll}/u,/\p{Nd}/u,/[^\p{L}\p{N}\s]/u].filter(r=>r.test(s)).length>=3;}
const scryptAsync=promisify(crypto.scrypt);
let hashBusy=false;
async function passwordHash(s,salt=crypto.randomBytes(16).toString('hex')){
 if(hashBusy)throw fail(429,'Bitte kurz erneut versuchen');
 hashBusy=true;try{return salt+':'+(await scryptAsync(s,salt,64,{N:32768,r:8,p:1,maxmem:64*1024**2})).toString('hex');}finally{hashBusy=false;}
}
async function passwordMatch(s,stored){if(typeof s!=='string'||Buffer.byteLength(s)>512)return false;const target=stored||'0'.repeat(32)+':'+ '0'.repeat(128);const actual=await passwordHash(s,target.split(':')[0]);return crypto.timingSafeEqual(Buffer.from(actual),Buffer.from(target));}
let accounts;
try{accounts=JSON.parse(await fs.readFile(accountFile,'utf8'));if(accounts.version!==1||!Array.isArray(accounts.users)||!Array.isArray(accounts.sessions))throw Error('Ungültige Kontodatenbank');}
catch(e){if(e.code!=='ENOENT')throw e;accounts={version:1,users:[],sessions:[],smtp:null};}
let accountQueue=Promise.resolve();
function editAccounts(fn){const next=accountQueue.then(async()=>{const copy=structuredClone(accounts);const result=await fn(copy);const tmp=accountFile+'.'+accountSecret()+'.tmp';try{await fs.writeFile(tmp,JSON.stringify(copy,null,2),{mode:0o600,flag:'wx'});await fs.rename(tmp,accountFile);accounts=copy;}finally{await fs.rm(tmp,{force:true});}return result;});accountQueue=next.catch(()=>{});return next;}
const publicUser=({password,reset,...u})=>u;
const findUser=id=>accounts.users.find(u=>u.id===id);
const accountByWorkspace=id=>accounts.users.find(u=>u.workspace===id);
const attempts=new Map();
function limitAttempt(key,max=8,period=900000){const now=Date.now();if(attempts.size>2000)for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k);if(attempts.size>4000)throw fail(429,'Zu viele Anfragen');let v=attempts.get(key);if(!v||v.until<=now)v={n:0,until:now+period};v.n++;attempts.set(key,v);if(v.n>max)throw fail(429,'Zu viele Versuche. Bitte später erneut versuchen.');}
function sessionCookie(req){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('typst_session='))?.slice(14)||'';}
function sessionIdentity(req){const raw=sessionCookie(req);if(!/^[a-f0-9]{64}$/.test(raw))return null;const session=accounts.sessions.find(s=>s.hash===accountHash(raw)&&s.expires>Date.now());const user=session&&findUser(session.user);return user&&user.active&&user.password?{id:user.id,name:user.name,role:user.role,workspace:user.workspace,account:true}:null;}
function secureRequest(req){return req.headers['x-forwarded-proto']==='https'||!!req.socket.encrypted;}
function cookieHeader(req,value,age){const scope=req.headers['x-forwarded-prefix']==='/typst'?'/typst/':'/';return 'typst_session='+value+'; Path='+scope+'; HttpOnly; SameSite=Strict; Secure'+(age!==null?'; Max-Age='+age:'');}
function requireBrowserOrigin(req){if(!secureRequest(req))throw fail(403,'HTTPS erforderlich');const origin=req.headers.origin;if(origin){let u;try{u=new URL(origin);}catch{throw fail(403,'Ungültiger Ursprung');}if(u.protocol!=='https:'||u.host!==req.headers.host)throw fail(403,'Fremder Ursprung');}else if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')throw fail(403,'Fremder Ursprung');}
async function accountBody(req){if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(415,'JSON erforderlich');let n=0,parts=[];for await(const chunk of req){n+=chunk.length;if(n>32768)throw fail(413,'Anfrage zu groß');parts.push(chunk);}try{const d=JSON.parse(Buffer.concat(parts));if(!d||typeof d!=='object'||Array.isArray(d))throw Error();return d;}catch{throw fail(400,'Ungültiges JSON');}}
function cleanSmtp(d,old){
 const host=String(d.host||'').trim(),port=Number(d.port),mode=d.mode,from=emailNorm(d.from),reply=emailNorm(d.reply),baseUrl=String(d.baseUrl||'').trim().replace(/\/+$/,'');
 let url;try{url=new URL(baseUrl);}catch{throw fail(400,'Öffentliche HTTPS-Adresse erforderlich');}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!['/','/typst'].includes(url.pathname)||url.port)throw fail(400,'HTTPS-Adresse mit / oder /typst erforderlich');
 if(!/^[a-z0-9.-]{1,253}$/i.test(host)||!Number.isInteger(port)||port<1||port>65535||!['tls','starttls'].includes(mode)||!validEmail(from)||reply&&!validEmail(reply))throw fail(400,'Ungültige SMTP-Konfiguration');
 const safe=(s,max)=>{if(typeof s!=='string'||s.length>max||/[\r\n\x00]/.test(s))throw fail(400,'Ungültige SMTP-Angabe');return s;};
 return {host,port,mode,from,reply,baseUrl,name:safe(d.name||'Typst Studio',100),user:safe(d.user||'',254),password:d.password?safe(d.password,1024):old?.password||''};
}
function smtpPublic(s){if(!s)return null;const {password,...rest}=s;return {...rest,hasPassword:!!password};}
const SMTP_SCRIPT="import json,sys,smtplib,ssl\nfrom email.message import EmailMessage\nfrom email.utils import formataddr\nd=json.load(sys.stdin);s=d['smtp'];m=EmailMessage()\nm['From']=formataddr((s['name'],s['from']));m['To']=d['to'];m['Subject']=d['subject']\nif s['reply']:m['Reply-To']=s['reply']\nm.set_content(d['text'])\nctx=ssl.create_default_context()\nif s['mode']=='tls':\n c=smtplib.SMTP_SSL(s['host'],s['port'],timeout=15,context=ctx)\nelse:\n c=smtplib.SMTP(s['host'],s['port'],timeout=15);c.ehlo();c.starttls(context=ctx);c.ehlo()\nwith c:\n if s['user']:c.login(s['user'],s['password'])\n c.send_message(m)\n";
let mailBusy=false;
async function sendAccountMail(to,subject,text,smtp=accounts.smtp){
 if(!smtp)throw fail(409,'SMTP zuerst konfigurieren');if(!validEmail(to))throw fail(400,'Ungültige E-Mail-Adresse');if(mailBusy)throw fail(429,'Mailversand beschäftigt');
 mailBusy=true;try{await new Promise((resolve,reject)=>{
  const child=spawn('/usr/bin/python3',['-c',SMTP_SCRIPT],{stdio:['pipe','ignore','ignore'],env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'}});let done=false;const finish=e=>{if(done)return;done=true;clearTimeout(timer);e?reject(e):resolve();};const timer=setTimeout(()=>{child.kill('SIGKILL');finish(fail(502,'SMTP-Zeitlimit'));},25000);
  child.on('error',()=>finish(fail(502,'SMTP-Versand fehlgeschlagen')));child.on('exit',code=>finish(code===0?null:fail(502,'SMTP-Versand fehlgeschlagen. Server, Zugangsdaten und TLS prüfen.')));child.stdin.on('error',()=>finish(fail(502,'SMTP-Versand fehlgeschlagen')));child.stdin.end(JSON.stringify({smtp,to,subject,text}));
 });}finally{mailBusy=false;}
}
async function issueReset(user,invitation=false){
 if(!accounts.smtp)throw fail(409,'SMTP zuerst konfigurieren');const raw=accountSecret();
 await editAccounts(s=>{const u=s.users.find(x=>x.id===user.id);if(!u?.active)throw fail(404,'Konto nicht verfügbar');u.reset={hash:accountHash(raw),expires:Date.now()+(invitation?48:1)*3600000};});
 const link=accounts.smtp.baseUrl+'/#reset='+raw;
 await sendAccountMail(user.email,invitation?'Einladung zu Typst Studio':'Typst Studio – Kennwort zurücksetzen',(invitation?'Sie wurden zu Typst Studio eingeladen. Wählen Sie Ihr Kennwort.':'Für Ihr Konto wurde ein neues Kennwort angefordert.')+'\n\n'+link+'\n\nDer Link ist einmalig und '+(invitation?'48 Stunden':'60 Minuten')+' gültig. Falls Sie dies nicht angefordert haben, ignorieren Sie diese Nachricht.');
}
async function accountRoutes(req,res,r,m,identity){
 if(!r.startsWith('/api/auth/')&&!r.startsWith('/api/admin/accounts')&&!r.startsWith('/api/admin/smtp')&&!r.startsWith('/api/account/'))return false;
 const admin=identity?.role==='admin',browser=identity?.account;
 if(m!=='GET')requireBrowserOrigin(req);
 const reply=(status,data)=>{json(res,status,data);return true;};
 if(r==='/api/auth/login'&&m==='POST'){
  const d=await accountBody(req),email=emailNorm(d.email);limitAttempt('login:'+email);limitAttempt('login-global',60,60000);
  const u=accounts.users.find(x=>x.email===email&&x.active);const ok=await passwordMatch(d.password,u?.password);if(!u||!u.password||!ok)throw fail(401,'E-Mail-Adresse oder Kennwort falsch');
  const raw=accountSecret(),age=d.remember?30*86400:12*3600;
  await editAccounts(s=>{const live=s.users.find(x=>x.id===u.id);if(!live?.active||live.password!==u.password)throw fail(401,'Anmeldung erneut versuchen');live.lastLogin=new Date().toISOString();s.sessions=s.sessions.filter(x=>x.expires>Date.now()).slice(-199);s.sessions.push({hash:accountHash(raw),user:u.id,expires:Date.now()+age*1000});});
  res.setHeader('Set-Cookie',cookieHeader(req,raw,d.remember?age:null));return reply(200,{ok:true});
 }
 if(r==='/api/auth/forgot'&&m==='POST'){
  const d=await accountBody(req),email=emailNorm(d.email);limitAttempt('forgot:'+email,3,3600000);limitAttempt('forgot-global',20,3600000);
  const u=accounts.users.find(x=>x.email===email&&x.active);if(u)try{await issueReset(u,!u.password);}catch{}return reply(200,{ok:true});
 }
 if(r==='/api/auth/reset'&&m==='POST'){
  const d=await accountBody(req);limitAttempt('reset-global',40,60000);
  if(!/^[a-f0-9]{64}$/.test(d.token||'')||!passwordValid(d.password))throw fail(400,'Ungültiger Link oder Kennwortanforderungen nicht erfüllt');
  const digest=accountHash(d.token),u=accounts.users.find(x=>x.active&&x.reset?.hash===digest&&x.reset.expires>Date.now());if(!u)throw fail(400,'Link ungültig oder abgelaufen');
  const password=await passwordHash(d.password);
  await editAccounts(s=>{const live=s.users.find(x=>x.id===u.id);if(!live?.active||live.reset?.hash!==digest||live.reset.expires<=Date.now())throw fail(400,'Link ungültig oder abgelaufen');live.password=password;delete live.reset;s.sessions=s.sessions.filter(x=>x.user!==u.id);});
  try{await sendAccountMail(u.email,'Typst Studio – Kennwort geändert','Das Kennwort Ihres Typst-Studio-Kontos wurde geändert.');}catch{}return reply(200,{ok:true});
 }
 if(r==='/api/auth/logout'&&m==='POST'){const digest=accountHash(sessionCookie(req));await editAccounts(s=>{s.sessions=s.sessions.filter(x=>x.hash!==digest);});res.setHeader('Set-Cookie',cookieHeader(req,'',0));return reply(200,{ok:true});}
 if(!identity)throw fail(401,'Nicht autorisiert');
 if(r==='/api/account/password'&&m==='POST'){
  if(!browser)throw fail(403,'Bitte mit E-Mail anmelden');const d=await accountBody(req),u=findUser(identity.id);limitAttempt('change:'+u.id);if(!passwordValid(d.password)||!await passwordMatch(d.oldPassword,u.password))throw fail(400,'Altes Kennwort falsch oder neues Kennwort zu schwach');const password=await passwordHash(d.password);await editAccounts(s=>{const live=s.users.find(x=>x.id===u.id);if(!live.active||live.password!==u.password)throw fail(409,'Konto wurde verändert');live.password=password;delete live.reset;s.sessions=s.sessions.filter(x=>x.user!==u.id);});res.setHeader('Set-Cookie',cookieHeader(req,'',0));try{await sendAccountMail(u.email,'Typst Studio – Kennwort geändert','Ihr Kennwort wurde geändert.');}catch{}return reply(200,{ok:true});
 }
 if(r==='/api/account/keys'&&browser){
  if(m==='GET')return reply(200,{keys:access.keysFor(identity.workspace)});
  if(m==='POST'){const d=await accountBody(req);return reply(201,access.createKey({workspace:identity.workspace,name:d.name}));}
  if(m==='DELETE'){const d=await accountBody(req);if(!access.keysFor(identity.workspace).some(k=>k.id===d.id))throw fail(404,'Schlüssel nicht gefunden');return reply(200,access.deleteKey(d.id));}
 }
 if(!admin)throw fail(403,'Nur Administrator');
 if(r==='/api/admin/smtp'&&m==='GET')return reply(200,{smtp:smtpPublic(accounts.smtp)});
 if(r==='/api/admin/smtp'&&m==='PUT'){const d=cleanSmtp(await accountBody(req),accounts.smtp);await editAccounts(s=>{s.smtp=d;});return reply(200,{smtp:smtpPublic(d)});}
 if(r==='/api/admin/smtp/test'&&m==='POST'){const d=await accountBody(req);await sendAccountMail(emailNorm(d.to),'Typst Studio – SMTP-Test','Der SMTP-Versand funktioniert.');return reply(200,{ok:true});}
 if(r==='/api/admin/accounts'&&m==='GET'){return reply(200,{users:await Promise.all(accounts.users.map(async u=>({...publicUser(u),hasPassword:!!u.password,usedBytes:await access.usage(u.workspace),limitMiB:access.workspace(u.workspace).limitMiB,projects:(await fs.readdir(access.paths(u.workspace).root,{withFileTypes:true})).filter(e=>e.isDirectory()).length})))});}
 if(r==='/api/admin/accounts'&&m==='POST'){
  const d=await accountBody(req),email=emailNorm(d.email),name=String(d.name||'').trim();if(!validEmail(email)||!name||name.length>100||/[\x00-\x1f]/.test(name))throw fail(400,'Name und E-Mail erforderlich');if(!accounts.smtp)throw fail(409,'SMTP zuerst konfigurieren');
  const bootstrap=d.bootstrap===true;
  const user=await editAccounts(async s=>{if(bootstrap&&(identity.id!=='bootstrap'||s.users.some(u=>u.role==='admin')))throw fail(403,'Administratorkonto bereits vorhanden');if(s.users.some(u=>u.email===email))throw fail(409,'E-Mail bereits vergeben');const workspace=bootstrap?'privat':(await access.createWorkspace({name,limitMiB:d.limitMiB??128})).id;const u={id:crypto.randomUUID(),email,name,workspace,role:bootstrap?'admin':'user',active:true,created:new Date().toISOString(),lastLogin:null};s.users.push(u);return u;});
  let mailed=true;try{await issueReset(user,true);}catch{mailed=false;}return reply(201,{user:publicUser(user),mailed});
 }
 const match=r.match(/^\/api\/admin\/accounts\/([a-f0-9-]+)(?:\/(invite))?$/);
 if(match){const u=findUser(match[1]);if(!u)throw fail(404,'Konto nicht gefunden');
  if(match[2]==='invite'&&m==='POST'){await issueReset(u,!u.password);return reply(200,{ok:true});}
  if(!match[2]&&m==='PATCH'){const d=await accountBody(req);if(u.role==='admin'&&d.active===false)throw fail(403,'Administratorkonto geschützt');if(d.limitMiB!==undefined)access.updateWorkspace(u.workspace,{limitMiB:d.limitMiB});await editAccounts(s=>{const live=s.users.find(x=>x.id===u.id);if(typeof d.active==='boolean'){live.active=d.active;if(!d.active){delete live.reset;s.sessions=s.sessions.filter(x=>x.user!==u.id);}}});return reply(200,{ok:true});}
  if(!match[2]&&m==='DELETE'){const d=await accountBody(req);if(u.role==='admin'||d.confirm!==u.email)throw fail(400,'Bestätigung erforderlich; Administrator geschützt');await editAccounts(s=>{const live=s.users.find(x=>x.id===u.id);live.active=false;delete live.reset;s.sessions=s.sessions.filter(x=>x.user!==u.id);});return reply(200,{ok:true,retained:true});}
 }
 throw fail(404,'Nicht gefunden');
}
// END ACCOUNTS 036


// BEGIN PDF INSPECTOR 037
async function pdfRevision(file){const st=await fs.stat(file);if(!st.isFile())throw fail(404,'PDF fehlt');return st.size+'-'+Math.round(st.mtimeMs)+'-'+st.ino;}
async function pdfPageCount(file){const {stdout}=await run('/usr/bin/pdfinfo',[file]);const m=stdout.match(/^Pages:\s+(\d+)/m);if(!m)throw fail(422,'PDF-Seitenzahl nicht ermittelbar');return Number(m[1]);}
async function pdfInspectPage(file,page,revision){
 if(!Number.isInteger(page)||page<1||page>10000)throw fail(400,'Ungültige Seitenzahl');
 if(await pdfRevision(file)!==revision)throw fail(409,'PDF wurde inzwischen neu kompiliert');
 const dir=await fs.mkdtemp(path.join(BASE,'cache','pdf-inspect-'));
 try{
  const png=path.join(dir,'page.png'),args=['-f',String(page),'-l',String(page)];
  const {stdout:xml}=await run('/usr/bin/pdftohtml',[...args,'-xml','-stdout','-i','-hidden','-nomerge','-zoom','1','-enc','UTF-8',file]);
  await run('/usr/bin/pdftoppm',[...args,'-scale-to','1600','-png','-singlefile',file,png.slice(0,-4)]);
  const st=await fs.stat(png);if(st.size>8*1024*1024)throw fail(413,'Vorschauseite zu groß');
  return {page,revision,xml,png:(await fs.readFile(png)).toString('base64')};
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
// END PDF INSPECTOR 037


const brandLogo038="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",brandFavicon038="UklGRqgBAABXRUJQVlA4IJwBAAAQCACdASogACAAPvVkqU4qpSOiMAgBUB6JbACxJUDc17UbaC7QN5hfARgHYDWBjG2gAtW2aPbyeT1trZdDDKyEbU5WNNQwZ/QAAP7+LxIaW1CW02UxzyHQX/lWXUtwyXaY9gUig3r7I+MfPpdMb6MyV39zrt6J5ks+06VMW4Fb763qydRg5fprwpv//9xPhlOiPMMOdZn5r7eyluejvy9JfcJZxGtJZpT1FV8zKP5+DTb/jQOkwiQQrSvpeoBIY8DQ7TP46cohrUchHU6GGq09U0g9efWPwasnZyxq4XLvjjkE9DhGnuiugfIigpigDlk9AaRTyABUn6hkzAjlObewtK9w2tA7R87R0nBWXqlunNKVCuyNKnN9l149xU5KV5BUBnO+3ZVM4Mxuqb3TfejIfj/97o3tiXVv0Cd64rME0jEEwnCP85wL32uxzpmdGCJFa5P1tWE9//Zjzn6rbnriRGaQdocMm2U8+KpcxDnjQVrv8uUkvrnEuZ+EsAw82h1D+yVYt/AAOoXxCzjtfvcebZSf56E9isH7hgAA";
let aboutCache038=null,aboutPromise038=null;
async function aboutVersions038(){
 if(aboutCache038&&Date.now()-aboutCache038.at<3600000)return aboutCache038.data;
 if(aboutPromise038)return aboutPromise038;
 aboutPromise038=(async()=>{
  const versions={node:process.version};
  const items=[['typst',path.join(BASE,'bin/typst'),['--version']],['poppler','/usr/bin/pdftoppm',['-v']],['python','/usr/bin/python3',['--version']],['fontconfig','/usr/bin/fc-match',['--version']],['git','/usr/bin/git',['--version']],['curl','/usr/bin/curl',['--version']]];
  for(const [key,program,args] of items){try{const {stdout,stderr}=await exec(program,args,{timeout:3000,maxBuffer:16384,env:{PATH:'/usr/bin:/bin',LANG:'C'}});versions[key]=(stdout||stderr).split('\n')[0].trim().slice(0,160);}catch{versions[key]='Nicht ermittelt';}}
  try{const p=JSON.parse(await fs.readFile(path.join(FRONT,'monaco','package.json'),'utf8'));versions.monaco=typeof p.version==='string'?p.version.slice(0,80):'Nicht ermittelt';}catch{versions.monaco='Nicht ermittelt';}
  const data={application:'EduScriptStudio',version:VERSION,versions};aboutCache038={at:Date.now(),data};return data;
 })();
 try{return await aboutPromise038;}finally{aboutPromise038=null;}
}

const server=http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),r=u.pathname,m=req.method;
 if(m==='GET'&&(r==='/brand-logo.webp'||r==='/favicon.webp'))return sendBinary(res,Buffer.from(r==='/brand-logo.webp'?brandLogo038:brandFavicon038,'base64'),'image/webp');
 if(m==='GET'&&r==='/api/about')return json(res,200,await aboutVersions038());
 if(m==='GET'&&(r==='/'||r==='/studio.css'||r==='/studio.js'||r.startsWith('/monaco/'))){const file=await locate(FRONT,r==='/'?'index.html':decodeURIComponent(r.slice(1)));const st=await fs.stat(file);if(!st.isFile())throw fail(404,'Nicht gefunden');const b=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':r.startsWith('/monaco/')?'public, max-age=86400':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; frame-src blob:; img-src 'self' blob: data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});return res.end(b);}
 const bearer=access.authenticate(req),identity=req.headers.authorization?bearer:sessionIdentity(req);
 if(identity&&accountByWorkspace(identity.workspace)?.active===false&&identity.id!=='bootstrap')throw fail(403,'Konto gesperrt');
 if(identity?.account&&m!=='GET')requireBrowserOrigin(req);
 if(await accountRoutes(req,res,r,m,identity))return;
 if(!identity)return json(res,401,{error:'Nicht autorisiert'});
 const workspace=identity.workspace,{root:ROOT,out:OUT}=access.paths(workspace);
 if(r==='/api/me'&&m==='GET')return json(res,200,{name:identity.name,role:identity.role,account:!!identity.account,workspace:access.workspace(workspace),usedBytes:await access.usage(workspace)});
 if(r.startsWith('/api/admin/')){
   if(identity.role!=='admin')throw fail(403,'Nur Administrator');
   if(r==='/api/admin/update/status'&&m==='GET')return json(res,200,await updates.status());
   if(r==='/api/admin/update/check'&&m==='GET')return json(res,200,await updates.check());
   if(r==='/api/admin/update'&&m==='POST'){const d=await body(req);return await locked(async()=>json(res,202,await updates.queue(d)));}
   if(r==='/api/admin/access'&&m==='GET')return json(res,200,await access.overview());
   if(r==='/api/admin/workspaces'&&m==='POST'){const d=await body(req);return await locked(async()=>json(res,201,await access.createWorkspace(d)));}
   if(r==='/api/admin/keys'&&m==='POST'){const d=await body(req);return json(res,201,access.createKey(d));}
   const a=r.match(/^\/api\/admin\/(workspaces|keys)\/([a-z0-9-]+)(?:\/(rotate))?$/);
   if(a){const [,kind,id,op]=a;
    if(kind==='workspaces'&&!op&&m==='PATCH')return json(res,200,access.updateWorkspace(id,await body(req)));
    if(kind==='keys'&&op==='rotate'&&m==='POST')return json(res,200,access.rotate(id));
    if(kind==='keys'&&!op&&m==='PATCH')return json(res,200,access.updateKey(id,await body(req)));
    if(kind==='keys'&&!op&&m==='DELETE')return json(res,200,access.deleteKey(id));
   }throw fail(404,'Nicht gefunden');
 }
 if(r==='/api/status'&&m==='GET')return json(res,200,{application:'EduScriptStudio',version:VERSION,typst:(await run(path.join(BASE,'bin/typst'),['--version'])).stdout.trim(),busy});
 if(r==='/api/fonts'&&m==='GET')return await locked(async()=>{await fonts.ensure(workspace);return json(res,200,{fonts:(await run(path.join(BASE,'bin/typst'),['fonts',...fonts.args(workspace)])).stdout.trim().split('\n')});});
 if(r==='/api/font-files'&&m==='GET')return await locked(async()=>json(res,200,{files:await fonts.list(workspace)}));
 if(r==='/api/font-files'&&['POST','DELETE'].includes(m)){const d=await body(req);return await locked(async()=>json(res,m==='POST'?201:200,m==='POST'?await fonts.upload(workspace,identity.role,d,decode):await fonts.remove(workspace,identity.role,d)));}
 if(r==='/api/font-sample'&&m==='GET')return await locked(async()=>{const font=u.searchParams.get('font'),sample=u.searchParams.get('text')??'Franz jagt im komplett verwahrlosten Taxi quer durch Bayern. Aa ÄÖÜ ß 0123456789';if(sample.length>300||/[\x00-\x08\x0b-\x1f]/.test(sample))throw fail(400,'Ungültiger Vorschautext');await fonts.ensure(workspace);if(!font||font.length>200||/[\x00-\x1f]/.test(font))throw fail(400,'Ungültige Schrift');const dir=await fs.mkdtemp(path.join(BASE,'cache','font-'));let bytes;try{const f=path.join(dir,'sample.typ'),pdf=path.join(dir,'sample.pdf'),png=path.join(dir,'sample.png');await fs.writeFile(f,'#set page(width: 14cm, height: 3cm, margin: 0.4cm)\n#set text(font: '+JSON.stringify(font)+', size: 15pt)\n#text('+JSON.stringify(sample)+')');await run(path.join(BASE,'bin/typst'),['compile','--root',dir,...fonts.args(workspace),f,pdf],dir);await run('/usr/bin/pdftoppm',['-scale-to','800','-png','-singlefile',pdf,png.slice(0,-4)],dir);bytes=await readBinary(png);}finally{await fs.rm(dir,{recursive:true,force:true});}return sendBinary(res,bytes,'image/png');});
 if(r==='/api/templates'&&m==='GET')return json(res,200,{templates:(await fs.readdir(path.join(BASE,'templates'))).filter(f=>f.endsWith('.typ'))});
 if(r==='/api/projects'&&m==='GET'){const list=[];for(const e of await fs.readdir(ROOT,{withFileTypes:true}))if(e.isDirectory()&&/^[a-zA-Z0-9_-]{1,80}$/.test(e.name))list.push({id:e.name});return json(res,200,{projects:list.sort((a,b)=>a.id.localeCompare(b.id,'de'))});}
 if(r==='/api/projects'&&m==='POST'){const d=await body(req);return await locked(async()=>{const id=idCheck(d.id),p=path.join(ROOT,id);if((await fs.readdir(ROOT)).length>=200)throw fail(409,'Maximal 200 Projekte pro Arbeitsbereich');await access.quota(workspace,4096);await fs.mkdir(p,{mode:0o750});try{if(d.zip){const z=path.join(p,'.upload.zip');await fs.writeFile(z,decode(d.zip));try{await run('/usr/bin/python3',[path.join(BASE,'backend/ziptool.py'),'import',p,z]).catch(e=>{throw fail(422,'ZIP konnte nicht importiert werden: '+(e.stderr||e.message).slice(-600));});}finally{await fs.rm(z,{force:true});}}else await atomic(path.join(p,'main.typ'),'#import "stile.typ": *\n\n#set page(paper: "a4", margin: 2cm)\n#set text(lang: "de", size: 11pt)\n\n= Neues Dokument\n');await saveMeta(p,{main:await mainFile(p)});await ensureStyles037(p,workspace,OUT,id);await access.quota(workspace,0);}catch(e){await fs.rm(p,{recursive:true,force:true});throw e;}return json(res,201,{id});});}
 const match=r.match(/^\/api\/projects\/([a-zA-Z0-9_-]{1,80})(?:\/(tree|file|folder|move|copy|main|compile|pdf|preview|zip|media|styles|style-preview|pdf-info|pdf-page))?$/);
 if(!match)throw fail(404,'Nicht gefunden');const [,id,action]=match,p=await project(ROOT,id);

 if(action==='styles'&&m==='GET'){await locked(()=>ensureStyles037(p,workspace,OUT,id));return json(res,200,await readStyles(p));}
 if(action==='styles'&&m==='PUT'){const d=await body(req);return await locked(async()=>json(res,200,await saveStyles(p,workspace,OUT,id,cleanLibrary(d.styles))));}
 if(action==='style-preview'&&m==='GET')return await locked(async()=>{const data=await readStyles(p),s=data.styles.find(s=>s.id===u.searchParams.get('id'));if(!s)throw fail(404,'Stil nicht gefunden');return sendBinary(res,await stylePreview(p,workspace,s),'image/png');});
 if(action==='media'&&m==='GET')return await locked(async()=>{const info=await mediaIndex(p);return json(res,200,{...info,workspaceBytes:await access.usage(workspace),workspaceLimit:access.workspace(workspace).limitMiB*1024**2,projectLimit:MAXPROJECT});});
 if(action==='media'&&m==='POST'){
  const d=await body(req);
  const name=rel(d.path);if(!mediaExt.test(name))throw fail(400,'Nicht unterstütztes Dateiformat');
  let bytes;if(d.url!==undefined){remoteURL(d.url);if(remoteBusy)throw fail(409,'Ein URL-Import läuft bereits');remoteBusy=true;try{bytes=await importRemote(d.url);}finally{remoteBusy=false;}}else if(d.fromProject!==undefined){const src=await project(ROOT,idCheck(d.fromProject)),file=await locate(src,d.fromPath);const st=await fs.stat(file);if(!st.isFile()||st.size>MAX)throw fail(413,'Quelldatei zu groß');bytes=await fs.readFile(file);}else bytes=decode(d.base64);
  return await locked(async()=>{const live=await project(ROOT,id);return json(res,200,await writeMedia(live,id,workspace,OUT,d,bytes));});
 }

 if(m==='GET'&&(!action||action==='tree')){let styleWarning='';try{await locked(()=>ensureStyles037(p,workspace,OUT,id));}catch(e){if(e.status===409)throw e;styleWarning='Stilbibliothek: '+e.message;}return json(res,200,{id,main:await mainFile(p),files:await walk(p),styleWarning});}
 if(m==='GET'&&action==='file'){const f=await locate(p,u.searchParams.get('path'));if(u.searchParams.get('raw')==='1')return await binary(res,f,'application/octet-stream',path.basename(f));if(!/\.(typ|txt|md|csv|json|xml|bib|svg|ya?ml|toml)$/i.test(f))throw fail(400,'Datei ist nicht als Text editierbar');const s=await fs.stat(f);if(s.size>2*1024*1024)throw fail(413,'Textdatei zu groß');return json(res,200,{source:await fs.readFile(f,'utf8')});}
 if(m==='GET'&&action==='pdf-info')return await locked(async()=>{const file=path.join(OUT,id,'document.pdf');const revision=await pdfRevision(file);return json(res,200,{revision,pages:await pdfPageCount(file)});});
 if(m==='GET'&&action==='pdf-page')return await locked(async()=>json(res,200,await pdfInspectPage(path.join(OUT,id,'document.pdf'),Number(u.searchParams.get('page')),u.searchParams.get('revision'))));
 if(m==='GET'&&action==='pdf')return await binary(res,path.join(OUT,id,'document.pdf'),'application/pdf');
 if(m==='GET'&&action==='preview')return await locked(async()=>{const dir=path.join(OUT,id),pdf=path.join(dir,'document.pdf'),png=path.join(dir,'preview.png');await fs.access(pdf);if(!await exists(png)){const tmp=path.join(dir,'.preview-'+crypto.randomUUID()+'.png');try{await run('/usr/bin/pdftoppm',['-f','1','-l','1','-scale-to','1200','-png','-singlefile',pdf,tmp.slice(0,-4)]);await access.quota(workspace,0);await fs.rename(tmp,png);}finally{await fs.rm(tmp,{force:true});}}return await binary(res,png,'image/png');});
 if(m==='GET'&&action==='zip')return await locked(async()=>{await safeTree(p);await ensureStyles037(p,workspace,OUT,id);const dest=path.join(BASE,'cache','zip-'+crypto.randomUUID()+'.zip');let bytes;try{await run('/usr/bin/python3',[path.join(BASE,'backend/ziptool.py'),'export',p,dest]);bytes=await readBinary(dest);}finally{await fs.rm(dest,{force:true});}return sendBinary(res,bytes,'application/zip',id+'.zip');});
 if(m==='DELETE'&&!action)return await locked(async()=>{await fs.rm(p,{recursive:true});await invalidate(OUT,id);return json(res,200,{deleted:true});});
 if(m==='PUT'&&!action){const d=await body(req);return await locked(async()=>{const next=idCheck(d.id);if(await exists(path.join(ROOT,next)))throw fail(409,'Projekt existiert');await fs.rename(p,path.join(ROOT,next));await invalidate(OUT,id);await invalidate(OUT,next);return json(res,200,{id:next});});}
 if(action==='compile'&&m==='POST')return await locked(async()=>{await fonts.ensure(workspace);await safeTree(p);await ensureStyles037(p,workspace,OUT,id);const main=await mainFile(p);if(!main)throw fail(400,'Keine Hauptdatei vorhanden');const mode=u.searchParams.get('mode')||'schueler';if(!['schueler','lehrkraft'].includes(mode))throw fail(400,'Ungültiger Ausgabemodus');const f=await locate(p,main),dir=path.join(OUT,id),dest=path.join(dir,'document.pdf'),tmp=path.join(dir,'.render.pdf');await fs.mkdir(dir,{recursive:true});const start=Date.now();try{const disk=await fs.statfs(BASE);if(disk.bavail*disk.bsize<320*1024**2)throw fail(507,'Server-Speicherreserve unterschritten');const result=await run(path.join(BASE,'bin/typst'),['compile','--root',p,'--input','studio-mode='+mode,...fonts.args(workspace),f,tmp],p);if((await fs.stat(tmp)).size>MAXPROJECT)throw fail(413,'PDF zu groß');const oldSize=await fs.stat(dest).then(x=>x.size).catch(e=>{if(e.code==='ENOENT')return 0;throw e;});await access.quota(workspace,-oldSize,true);await fs.rename(tmp,dest);await fs.rm(path.join(dir,'preview.png'),{force:true});return json(res,200,{success:true,main,mode,duration_ms:Date.now()-start,warnings:result.stderr.trim(),pdf:`/api/projects/${id}/pdf`});}catch(e){await fs.rm(tmp,{force:true});return json(res,e.status||422,{success:false,error:(e.stderr||e.message).slice(0,100000)});}});
 if(!['POST','PUT','DELETE'].includes(m))throw fail(404,'Nicht gefunden');const d=await body(req);return await locked(async()=>{
 if(action==='file'&&(m==='POST'||m==='PUT')){const f=await locate(p,d.path,true),present=await exists(f);if(m==='POST'&&present)throw fail(409,'Datei existiert');if(present&&!(await fs.stat(f)).isFile())throw fail(400,'Keine Datei');const b=typeof d.source==='string'?Buffer.from(d.source):decode(d.base64);if(b.length>MAX||(/\.(typ|txt|md|csv|json|xml|bib|svg|ya?ml|toml)$/i.test(f)&&b.length>2*1024*1024))throw fail(413,'Datei zu groß');const delta=b.length-(present?(await fs.stat(f)).size:0);await quota(p,delta);await access.quota(workspace,delta);await atomic(f,b);await invalidate(OUT,id);}
 else if(action==='folder'&&m==='POST'){await fs.mkdir(await locate(p,d.path,true),{mode:0o750});}
 else if((action==='file'||action==='folder')&&m==='DELETE'){const f=await locate(p,d.path);await fs.rm(f,{recursive:action==='folder'});await invalidate(OUT,id);}
 else if((action==='move'||action==='copy')&&m==='POST'){const a=await locate(p,d.from),b=await locate(p,d.to,true);if(await exists(b))throw fail(409,'Ziel existiert');if(b.startsWith(a+'/'))throw fail(400,'Ziel liegt im Quellordner');const old=await mainFile(p);if((await fs.stat(a)).isDirectory())await safeTree(a);if(action==='move'){await fs.rename(a,b);if(old&&(old===d.from||old.startsWith(d.from+'/')))await saveMeta(p,{main:d.to+old.slice(d.from.length)});}else{const s=await fs.stat(a);const delta=s.isFile()?s.size:(await walk(a)).reduce((n,e)=>n+(e.size||0),0);await quota(p,delta);await access.quota(workspace,delta);await fs.cp(a,b,{recursive:true,errorOnExist:true,force:false});}await invalidate(OUT,id);}
 else if(action==='main'&&m==='PUT'){const f=await locate(p,d.path);if(!f.endsWith('.typ')||!(await fs.stat(f)).isFile())throw fail(400,'Hauptdatei muss eine Typst-Datei sein');await saveMeta(p,{main:d.path});await invalidate(OUT,id);}
 else throw fail(404,'Nicht gefunden');return json(res,200,{ok:true});});
 }catch(e){if(res.headersSent)return res.end();let s=e.status||(e.code==='ENOENT'?404:e.code==='EEXIST'?409:500);return json(res,s,{error:s===500?'Interner Fehler':e.message});}});
server.requestTimeout=70000;server.headersTimeout=10000;
await fs.mkdir(access.paths('privat').out,{recursive:true});server.listen(Number(process.env.PORT||8095),process.env.HOST||'127.0.0.1',()=>console.log('EduScriptStudio '+VERSION));
