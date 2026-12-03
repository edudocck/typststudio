import http from 'node:http';
import {accessManager} from './access.mjs';
import {fontManager} from './fonts.mjs';
import {updateManager} from './update.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile), BASE=path.dirname(path.dirname(fileURLToPath(import.meta.url))), FRONT=path.join(BASE,'frontend'), TOKEN=process.env.API_TOKEN, VERSION='0.2.4.2';
if(!TOKEN) throw Error('API_TOKEN fehlt');
let busy=false;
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
async function mainFile(p){const m=await meta(p);const files=(await walk(p)).filter(e=>e.type==='file'&&e.path.endsWith('.typ'));return files.some(e=>e.path===m.main)?m.main:files.find(e=>e.path==='main.typ')?.path||files[0]?.path||null;}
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
const server=http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),r=u.pathname,m=req.method;
 if(m==='GET'&&(r==='/'||r==='/studio.css'||r==='/studio.js'||r.startsWith('/monaco/'))){const file=await locate(FRONT,r==='/'?'index.html':decodeURIComponent(r.slice(1)));const st=await fs.stat(file);if(!st.isFile())throw fail(404,'Nicht gefunden');const b=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':r.startsWith('/monaco/')?'public, max-age=86400':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; frame-src blob:; img-src 'self' blob: data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});return res.end(b);}
 const identity=access.authenticate(req);if(!identity)return json(res,401,{error:'Nicht autorisiert'});
 const workspace=identity.workspace,{root:ROOT,out:OUT}=access.paths(workspace);
 // A shared HTTPS origin is for the main administrator only.
 if(req.headers['x-forwarded-prefix']==='/typst'&&identity.role!=='admin')throw fail(403,'Unterpfad vorerst nur für Hauptzugang');
 if(r==='/api/me'&&m==='GET')return json(res,200,{name:identity.name,role:identity.role,workspace:access.workspace(workspace),usedBytes:await access.usage(workspace)});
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
 if(r==='/api/status'&&m==='GET')return json(res,200,{application:'Typst Studio',version:VERSION,typst:(await run(path.join(BASE,'bin/typst'),['--version'])).stdout.trim(),busy});
 if(r==='/api/fonts'&&m==='GET')return await locked(async()=>{await fonts.ensure(workspace);return json(res,200,{fonts:(await run(path.join(BASE,'bin/typst'),['fonts',...fonts.args(workspace)])).stdout.trim().split('\n')});});
 if(r==='/api/font-files'&&m==='GET')return await locked(async()=>json(res,200,{files:await fonts.list(workspace)}));
 if(r==='/api/font-files'&&['POST','DELETE'].includes(m)){const d=await body(req);return await locked(async()=>json(res,m==='POST'?201:200,m==='POST'?await fonts.upload(workspace,identity.role,d,decode):await fonts.remove(workspace,identity.role,d)));}
 if(r==='/api/font-sample'&&m==='GET')return await locked(async()=>{const font=u.searchParams.get('font'),sample=u.searchParams.get('text')??'Franz jagt im komplett verwahrlosten Taxi quer durch Bayern. Aa ÄÖÜ ß 0123456789';if(sample.length>300||/[\x00-\x08\x0b-\x1f]/.test(sample))throw fail(400,'Ungültiger Vorschautext');await fonts.ensure(workspace);if(!font||font.length>200||/[\x00-\x1f]/.test(font))throw fail(400,'Ungültige Schrift');const dir=await fs.mkdtemp(path.join(BASE,'cache','font-'));let bytes;try{const f=path.join(dir,'sample.typ'),pdf=path.join(dir,'sample.pdf'),png=path.join(dir,'sample.png');await fs.writeFile(f,'#set page(width: 14cm, height: 3cm, margin: 0.4cm)\n#set text(font: '+JSON.stringify(font)+', size: 15pt)\n#text('+JSON.stringify(sample)+')');await run(path.join(BASE,'bin/typst'),['compile','--root',dir,...fonts.args(workspace),f,pdf],dir);await run('/usr/bin/pdftoppm',['-scale-to','800','-png','-singlefile',pdf,png.slice(0,-4)],dir);bytes=await readBinary(png);}finally{await fs.rm(dir,{recursive:true,force:true});}return sendBinary(res,bytes,'image/png');});
 if(r==='/api/templates'&&m==='GET')return json(res,200,{templates:(await fs.readdir(path.join(BASE,'templates'))).filter(f=>f.endsWith('.typ'))});
 if(r==='/api/projects'&&m==='GET'){const list=[];for(const e of await fs.readdir(ROOT,{withFileTypes:true}))if(e.isDirectory()&&/^[a-zA-Z0-9_-]{1,80}$/.test(e.name))list.push({id:e.name});return json(res,200,{projects:list.sort((a,b)=>a.id.localeCompare(b.id,'de'))});}
 if(r==='/api/projects'&&m==='POST'){const d=await body(req);return await locked(async()=>{const id=idCheck(d.id),p=path.join(ROOT,id);if((await fs.readdir(ROOT)).length>=200)throw fail(409,'Maximal 200 Projekte pro Arbeitsbereich');await access.quota(workspace,4096);await fs.mkdir(p,{mode:0o750});try{if(d.zip){const z=path.join(p,'.upload.zip');await fs.writeFile(z,decode(d.zip));try{await run('/usr/bin/python3',[path.join(BASE,'backend/ziptool.py'),'import',p,z]).catch(e=>{throw fail(422,'ZIP konnte nicht importiert werden: '+(e.stderr||e.message).slice(-600));});}finally{await fs.rm(z,{force:true});}}else await atomic(path.join(p,'main.typ'),'#set page(paper: "a4", margin: 2cm)\n#set text(lang: "de", size: 11pt)\n\n= Neues Dokument\n');await saveMeta(p,{main:await mainFile(p)});await access.quota(workspace,0);}catch(e){await fs.rm(p,{recursive:true,force:true});throw e;}return json(res,201,{id});});}
 const match=r.match(/^\/api\/projects\/([a-zA-Z0-9_-]{1,80})(?:\/(tree|file|folder|move|copy|main|compile|pdf|preview|zip))?$/);
 if(!match)throw fail(404,'Nicht gefunden');const [,id,action]=match,p=await project(ROOT,id);
 if(m==='GET'&&(!action||action==='tree'))return json(res,200,{id,main:await mainFile(p),files:await walk(p)});
 if(m==='GET'&&action==='file'){const f=await locate(p,u.searchParams.get('path'));if(u.searchParams.get('raw')==='1')return await binary(res,f,'application/octet-stream',path.basename(f));if(!/\.(typ|txt|md|csv|json|xml|bib|svg)$/i.test(f))throw fail(400,'Datei ist nicht als Text editierbar');const s=await fs.stat(f);if(s.size>2*1024*1024)throw fail(413,'Textdatei zu groß');return json(res,200,{source:await fs.readFile(f,'utf8')});}
 if(m==='GET'&&action==='pdf')return await binary(res,path.join(OUT,id,'document.pdf'),'application/pdf');
 if(m==='GET'&&action==='preview')return await locked(async()=>{const dir=path.join(OUT,id),pdf=path.join(dir,'document.pdf'),png=path.join(dir,'preview.png');await fs.access(pdf);if(!await exists(png)){const tmp=path.join(dir,'.preview-'+crypto.randomUUID()+'.png');try{await run('/usr/bin/pdftoppm',['-f','1','-l','1','-scale-to','1200','-png','-singlefile',pdf,tmp.slice(0,-4)]);await access.quota(workspace,0);await fs.rename(tmp,png);}finally{await fs.rm(tmp,{force:true});}}return await binary(res,png,'image/png');});
 if(m==='GET'&&action==='zip')return await locked(async()=>{await safeTree(p);const dest=path.join(BASE,'cache','zip-'+crypto.randomUUID()+'.zip');let bytes;try{await run('/usr/bin/python3',[path.join(BASE,'backend/ziptool.py'),'export',p,dest]);bytes=await readBinary(dest);}finally{await fs.rm(dest,{force:true});}return sendBinary(res,bytes,'application/zip',id+'.zip');});
 if(m==='DELETE'&&!action)return await locked(async()=>{await fs.rm(p,{recursive:true});await invalidate(OUT,id);return json(res,200,{deleted:true});});
 if(m==='PUT'&&!action){const d=await body(req);return await locked(async()=>{const next=idCheck(d.id);if(await exists(path.join(ROOT,next)))throw fail(409,'Projekt existiert');await fs.rename(p,path.join(ROOT,next));await invalidate(OUT,id);await invalidate(OUT,next);return json(res,200,{id:next});});}
 if(action==='compile'&&m==='POST')return await locked(async()=>{await fonts.ensure(workspace);await safeTree(p);const main=await mainFile(p);if(!main)throw fail(400,'Keine Hauptdatei vorhanden');const f=await locate(p,main),dir=path.join(OUT,id),dest=path.join(dir,'document.pdf'),tmp=path.join(dir,'.render.pdf');await fs.mkdir(dir,{recursive:true});const start=Date.now();try{const disk=await fs.statfs(BASE);if(disk.bavail*disk.bsize<320*1024**2)throw fail(507,'Server-Speicherreserve unterschritten');const result=await run(path.join(BASE,'bin/typst'),['compile','--root',p,...fonts.args(workspace),f,tmp],p);if((await fs.stat(tmp)).size>MAXPROJECT)throw fail(413,'PDF zu groß');const oldSize=await fs.stat(dest).then(x=>x.size).catch(e=>{if(e.code==='ENOENT')return 0;throw e;});await access.quota(workspace,-oldSize,true);await fs.rename(tmp,dest);await fs.rm(path.join(dir,'preview.png'),{force:true});return json(res,200,{success:true,main,duration_ms:Date.now()-start,warnings:result.stderr.trim(),pdf:`/api/projects/${id}/pdf`});}catch(e){await fs.rm(tmp,{force:true});return json(res,e.status||422,{success:false,error:(e.stderr||e.message).slice(0,100000)});}});
 if(!['POST','PUT','DELETE'].includes(m))throw fail(404,'Nicht gefunden');const d=await body(req);return await locked(async()=>{
 if(action==='file'&&(m==='POST'||m==='PUT')){const f=await locate(p,d.path,true),present=await exists(f);if(m==='POST'&&present)throw fail(409,'Datei existiert');if(present&&!(await fs.stat(f)).isFile())throw fail(400,'Keine Datei');const b=typeof d.source==='string'?Buffer.from(d.source):decode(d.base64);if(b.length>MAX||(/\.(typ|txt|md|csv|json|xml|bib|svg)$/i.test(f)&&b.length>2*1024*1024))throw fail(413,'Datei zu groß');const delta=b.length-(present?(await fs.stat(f)).size:0);await quota(p,delta);await access.quota(workspace,delta);await atomic(f,b);await invalidate(OUT,id);}
 else if(action==='folder'&&m==='POST'){await fs.mkdir(await locate(p,d.path,true),{mode:0o750});}
 else if((action==='file'||action==='folder')&&m==='DELETE'){const f=await locate(p,d.path);await fs.rm(f,{recursive:action==='folder'});await invalidate(OUT,id);}
 else if((action==='move'||action==='copy')&&m==='POST'){const a=await locate(p,d.from),b=await locate(p,d.to,true);if(await exists(b))throw fail(409,'Ziel existiert');if(b.startsWith(a+'/'))throw fail(400,'Ziel liegt im Quellordner');const old=await mainFile(p);if((await fs.stat(a)).isDirectory())await safeTree(a);if(action==='move'){await fs.rename(a,b);if(old&&(old===d.from||old.startsWith(d.from+'/')))await saveMeta(p,{main:d.to+old.slice(d.from.length)});}else{const s=await fs.stat(a);const delta=s.isFile()?s.size:(await walk(a)).reduce((n,e)=>n+(e.size||0),0);await quota(p,delta);await access.quota(workspace,delta);await fs.cp(a,b,{recursive:true,errorOnExist:true,force:false});}await invalidate(OUT,id);}
 else if(action==='main'&&m==='PUT'){const f=await locate(p,d.path);if(!f.endsWith('.typ')||!(await fs.stat(f)).isFile())throw fail(400,'Hauptdatei muss eine Typst-Datei sein');await saveMeta(p,{main:d.path});await invalidate(OUT,id);}
 else throw fail(404,'Nicht gefunden');return json(res,200,{ok:true});});
 }catch(e){if(res.headersSent)return res.end();let s=e.status||(e.code==='ENOENT'?404:e.code==='EEXIST'?409:500);return json(res,s,{error:s===500?'Interner Fehler':e.message});}});
server.requestTimeout=70000;server.headersTimeout=10000;
await fs.mkdir(access.paths('privat').out,{recursive:true});server.listen(Number(process.env.PORT||8095),process.env.HOST||'127.0.0.1',()=>console.log('Typst Studio '+VERSION));
