#!/usr/bin/env bash
set -Eeuo pipefail
BASE=/mnt/HC_Volume_107558752/typst
SERVICE=typst-studio.service
URL=http://127.0.0.1:8095
DROP=/etc/systemd/system/typst-studio.service.d/024-fonts-update.conf
UP=/usr/local/lib/typst-studio/deploy-update.py
UPUNIT=/etc/systemd/system/typst-studio-update.service
PATHUNIT=/etc/systemd/system/typst-studio-update.path
[[ $EUID -eq 0 ]] || { echo 'Bitte als root ausführen.'; exit 1; }
mountpoint -q /mnt/HC_Volume_107558752
for c in node python3 curl git fc-scan fc-match pdftoppm pdftotext; do command -v "$c" >/dev/null || { echo "Fehlt: $c"; exit 1; }; done
source "$BASE/config/server.env"
[[ "$HOST" == 127.0.0.1 && "$PORT" == 8095 && "${API_TOKEN:-}" =~ ^[0-9a-f]{64}$ ]] || { echo 'Unerwartete Serverkonfiguration.'; exit 1; }
api(){ printf 'header = "Authorization: Bearer %s"\n' "$API_TOKEN" | curl --config - --silent --show-error --fail --max-time 40 "$@"; }
PREV=$(api "$URL/api/status" | python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])')
[[ "$PREV" == 0.2.3 ]] || { echo "Benötigt Version 0.2.3; gefunden: $PREV"; exit 1; }
for f in "$DROP" "$UP" "$UPUNIT" "$PATHUNIT" "$BASE/VERSION" "$BASE/backend/fonts.mjs" "$BASE/backend/update.mjs"; do [[ ! -e "$f" ]] || { echo "Datei bereits vorhanden: $f (bitte prüfen)"; exit 1; }; done
TMP=$(mktemp -d); STAGE=''; BACKUP="$BASE/config/backup-0.2.4-$(date +%Y%m%d-%H%M%S)-$$"; changed=0
cleanup(){
 rc=$?; trap - EXIT
 if ((changed && rc!=0)); then
   echo 'Update fehlgeschlagen: stelle Programmdateien der Vorversion wieder her.' >&2
   systemctl disable --now typst-studio-update.path || true
   systemctl stop typst-studio-update.service "$SERVICE" || true
   cp -a "$BACKUP/backend/." "$BASE/backend/"
   cp -a "$BACKUP/frontend/." "$BASE/frontend/"
   rm -f "$BASE/backend/fonts.mjs" "$BASE/backend/update.mjs" "$BASE/VERSION" "$DROP" "$UP" "$UPUNIT" "$PATHUNIT"
   systemctl daemon-reload || true; systemctl start "$SERVICE" || true
   journalctl -u "$SERVICE" -n 15 --no-pager || true
 fi
 [[ -z "$STAGE" ]] || rm -rf -- "$STAGE"
 rm -rf -- "$TMP"; exit "$rc"
}
trap cleanup EXIT
mkdir -p "$TMP"/{backend,frontend,tests,deployment}
cat > "$TMP/backend/server.mjs" <<'TYPST_STUDIO_024_FILE_0_END'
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
const exec=promisify(execFile), BASE=path.dirname(path.dirname(fileURLToPath(import.meta.url))), FRONT=path.join(BASE,'frontend'), TOKEN=process.env.API_TOKEN, VERSION='0.2.4';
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
TYPST_STUDIO_024_FILE_0_END
cat > "$TMP/backend/access.mjs" <<'TYPST_STUDIO_024_FILE_1_END'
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
 return {authenticate,workspace,paths,quota,overview,createWorkspace,updateWorkspace,createKey,updateKey,rotate,deleteKey,usage};
}
TYPST_STUDIO_024_FILE_1_END
cat > "$TMP/backend/fonts.mjs" <<'TYPST_STUDIO_024_FILE_2_END'
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export function fontManager(BASE, access, run, fail) {
 const global=path.join(BASE,'fonts');
 const personal=id=>id==='privat'?path.join(BASE,'personal-fonts'):path.join(BASE,'workspaces',id,'fonts');
 const args=id=>['--font-path',global,'--font-path',personal(id)];
 async function ensure(id){await fs.mkdir(personal(id),{recursive:true,mode:0o750});}
 async function scan(file){const {stdout}=await run('/usr/bin/fc-scan',['--format','%{family}\t%{style}\n',file]);const faces=[...new Set(stdout.trim().split('\n').filter(Boolean))].map(s=>{const [family,style]=s.split('\t');return {family:family?.slice(0,200),style:style?.slice(0,200)};}).filter(f=>f.family);if(!faces.length)throw fail(422,'Keine gültige Schrift erkannt');return faces.slice(0,100);}
 async function list(id){await ensure(id);const items=[];for(const [scope,dir] of [['global',global],['personal',personal(id)]])for(const entry of await fs.readdir(dir,{withFileTypes:true})){if(!entry.isFile()||!/^.+\.(ttf|otf|ttc)$/i.test(entry.name))continue;const f=path.join(dir,entry.name),st=await fs.lstat(f);if(st.nlink!==1)continue;let faces=[];try{faces=await scan(f);}catch{}items.push({scope,name:entry.name,bytes:st.size,faces});if(items.length>400)throw fail(413,'Zu viele Schriftdateien');}return items;}
 function target(id,role,scope,name){if(!['personal','global'].includes(scope))throw fail(400,'Ungültiger Schriftbereich');if(scope==='global'&&role!=='admin')throw fail(403,'Nur Administrator');if(typeof name!=='string'||name.length>120||name.startsWith('.')||!/^[-\p{L}\p{N}_ .()]+\.(ttf|otf|ttc)$/iu.test(name))throw fail(400,'Ungültiger Schriftdateiname');return path.join(scope==='global'?global:personal(id),name);}
 async function upload(id,role,d,decode){await ensure(id);const file=target(id,role,d.scope,d.name),b=decode(d.base64);if(b.length<12||b.length>16*1024**2)throw fail(413,'Schriftdatei: maximal 16 MiB');const signature=b.subarray(0,4).toString('latin1');if(!['\x00\x01\x00\x00','OTTO','ttcf','true'].includes(signature))throw fail(400,'Keine gültige TTF/OTF/TTC-Signatur');const entries=await fs.readdir(path.dirname(file),{withFileTypes:true});if(entries.filter(e=>e.isFile()).length>=200)throw fail(413,'Maximal 200 hochgeladene Schriftdateien je Bereich');if(d.scope==='personal')await access.quota(id,b.length);else{let used=0;for(const e of entries)if(e.isFile())used+=(await fs.stat(path.join(global,e.name))).size;if(used+b.length>256*1024**2)throw fail(413,'Globales Schriftlimit 256 MiB');}const disk=await fs.statfs(BASE);if(disk.bavail*disk.bsize-b.length<256*1024**2)throw fail(507,'Server-Speicherreserve unterschritten');const tmp=path.join(path.dirname(file),'.upload-'+crypto.randomUUID());try{await fs.writeFile(tmp,b,{flag:'wx',mode:0o640});const faces=await scan(tmp);await fs.link(tmp,file);return {name:d.name,scope:d.scope,faces};}finally{await fs.rm(tmp,{force:true});}}
 async function remove(id,role,d){const file=target(id,role,d.scope,d.name);const st=await fs.lstat(file);if(!st.isFile()||st.nlink!==1)throw fail(400,'Ungültige Schriftdatei');await fs.unlink(file);return {ok:true};}
 return {args,ensure,list,upload,remove};
}
TYPST_STUDIO_024_FILE_2_END
cat > "$TMP/backend/update.mjs" <<'TYPST_STUDIO_024_FILE_3_END'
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
TYPST_STUDIO_024_FILE_3_END
cat > "$TMP/backend/ziptool.py" <<'TYPST_STUDIO_024_FILE_4_END'
import sys, pathlib, zipfile, stat, shutil, json
mode,root,archive=sys.argv[1:]; root=pathlib.Path(root)
def valid(p):
 return bool(p) and len(p)<=500 and len(p.split('/'))<=16 and all(s and len(s)<=120 and not s.startswith('.') and not any(ord(c)<32 or ord(c)==127 or c in '\\:' for c in s) for s in p.split('/'))
if mode=='import':
 with zipfile.ZipFile(archive) as z:
  entries=z.infolist()
  if len(entries)>3000 or sum(e.file_size for e in entries)>64*1024**2: raise ValueError('ZIP zu groß')
  for e in entries:
   name=e.filename.rstrip('/')
   if name=='.studio.json':
    if e.file_size>4096 or stat.S_ISLNK(e.external_attr>>16): raise ValueError('Ungültige Metadaten')
    data=json.loads(z.read(e)); main=data.get('main');
    if main is not None and (not isinstance(main,str) or not valid(main) or not main.endswith('.typ')): raise ValueError('Ungültige Hauptdatei')
    (root/name).write_text(json.dumps({'main':main})); continue
   if not valid(name) or stat.S_ISLNK(e.external_attr>>16) or e.file_size>16*1024**2: raise ValueError('Ungültiger ZIP-Eintrag')
   dst=root/name
   if e.is_dir(): dst.mkdir(parents=True,exist_ok=True)
   else:
    dst.parent.mkdir(parents=True,exist_ok=True)
    with z.open(e) as src,dst.open('xb') as out: shutil.copyfileobj(src,out)
else:
 with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED) as z:
  for p in root.rglob('*'):
   name=p.relative_to(root).as_posix()
   if (valid(name) or name=='.studio.json') and not p.is_symlink(): z.write(p,name)
TYPST_STUDIO_024_FILE_4_END
cat > "$TMP/frontend/index.html" <<'TYPST_STUDIO_024_FILE_5_END'
<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Typst Studio 0.2.4</title><link rel="stylesheet" href="studio.css?v=0.2.4"><script defer src="monaco/vs/loader.js"></script><script defer src="studio.js?v=0.2.4"></script></head><body>
<header><strong class="brand">Typst Studio <small>0.2.4</small></strong><span id="connection">Nicht verbunden</span><button id="theme">Hell / Dunkel</button><button id="adminOpen" hidden>Administration</button><button id="logout" disabled>Abmelden</button></header>
<section id="login"><h1>Typst Studio öffnen</h1><form id="loginForm"><label for="token">API-Token</label><input id="token" type="password" autocomplete="off" required><button class="primary">Verbinden</button></form><p id="loginError" role="alert"></p></section>
<main id="studio" hidden><nav class="toolbar"><button id="save">Alles speichern</button><button id="compile" class="primary">Kompilieren</button><label><input id="auto" type="checkbox"> Automatisch</label><label>Hauptdatei <select id="mainFile"></select></label><span class="grow"></span><button id="downloadSource">Datei</button><button id="downloadPdf">PDF</button><button id="full">Vollbild</button></nav>
<div id="workspace"><aside><div class="label">PROJEKTE</div><select id="projects" aria-label="Projekt auswählen"></select><div class="actions"><button id="newProject">+ Projekt</button><button id="renameProject" title="Projekt umbenennen">Umbenennen</button><button id="deleteProject" title="Projekt löschen">Löschen</button><button id="zipImport">ZIP importieren</button><button id="zipExport">ZIP exportieren</button></div><div class="label">DATEIEN <button id="refresh">↻</button></div><div class="actions"><button id="newFile">+ Datei</button><button id="newFolder">+ Ordner</button><button id="upload">Upload</button><button id="move">Verschieben</button><button id="copy">Duplizieren</button><button id="deleteFile">Löschen</button></div><div id="tree" role="tree"></div><details><summary>Schriftarten</summary><button id="loadFonts">Schriftarten laden</button><input id="fontFilter" placeholder="Filtern"><div class="actions"><button id="fontUpload">Schriften hochladen</button><button id="fontManage">Dateien verwalten</button></div><input id="fontInput" type="file" multiple accept=".ttf,.otf,.ttc" hidden><label id="fontScopeLabel" hidden><input id="fontGlobal" type="checkbox"> Global (alle Benutzer)</label><input id="fontText" maxlength="300" value="Aa ÄÖÜ ß 0123456789" placeholder="Vorschautext"><select id="fontChoice" aria-label="Ausgewählte Schrift"></select><div class="actions"><button id="fontPreview">Schriftprobe</button><button id="fontInsert">An Cursor / Auswahl</button><button id="fontSet">Dokumentschrift setzen</button></div><div id="fontFiles"></div><div id="fonts"></div><img id="fontSample" alt="Serverseitige Schriftprobe" hidden style="width:100%;margin-top:8px"></details><details><summary>Zentrale Vorlagen</summary><button id="loadTemplates">Vorlagen anzeigen</button><div id="templates"></div></details></aside>
<section class="editor"><div id="tabs"></div><div id="editorHost" hidden></div><textarea id="fallback" spellcheck="false" placeholder="Datei auswählen"></textarea><div id="position">Kein Dokument</div></section><div id="splitter" tabindex="0" role="separator" aria-label="Editorbreite ändern"></div><section id="preview"><div class="panehead"><strong>PDF-Vorschau</strong><span id="previewState">Keine Vorschau</span></div><div id="previewArea"><p id="emptyPreview">Kompiliere die Hauptdatei.</p><iframe id="pdfFrame" title="PDF-Vorschau" hidden></iframe></div></section></div><div id="status" role="status">Bereit</div><details id="diagnostics" hidden><summary>Compiler-Meldungen</summary><pre id="messages"></pre></details><input id="fileInput" type="file" multiple hidden><input id="zipInput" type="file" accept=".zip" hidden></main><dialog id="adminDialog"><div class="adminhead"><h2>Administration · Zugänge und Arbeitsbereiche</h2><button id="adminClose" type="button">Schließen</button></div><p>Jeder Schlüssel gehört zu genau einem Arbeitsbereich. Mehrere Schlüssel können denselben Bereich nutzen. Der Hauptzugang verwaltet alle Schlüssel; Projektzugriff erfolgt nur im zugeordneten Bereich.</p><h3>Software-Updates</h3><p>Quelle: <a href="https://github.com/edudocck/typststudio" target="_blank" rel="noopener noreferrer">edudocck/typststudio</a> · Nur neuere Versionen auf main.</p><div class="actions"><button id="updateCheck" type="button">Auf Updates prüfen</button><button id="updateInstall" type="button" disabled>Update installieren</button><button id="updateStatus" type="button">Status abrufen</button></div><p id="updateInfo" role="status"></p><h3>Arbeitsbereiche</h3><div class="tableScroll"><table><thead><tr><th>Name</th><th>Speicher</th><th>Aktionen</th></tr></thead><tbody id="workspaceRows"></tbody></table></div><form id="workspaceForm" class="adminform"><label>Name <input id="workspaceName" maxlength="100" required></label><label>Limit (MiB) <input id="workspaceLimit" type="number" min="16" max="1024" value="128" required></label><button type="submit">Arbeitsbereich anlegen</button></form><h3>Zugangsschlüssel</h3><div class="tableScroll"><table><thead><tr><th>Bezeichnung</th><th>Arbeitsbereich</th><th>Status</th><th>Ablauf</th><th>Letzte Nutzung</th><th>Aktionen</th></tr></thead><tbody id="keyRows"></tbody></table></div><form id="keyForm" class="adminform"><label>Bezeichnung <input id="keyName" maxlength="100" required></label><label>Arbeitsbereich <select id="keyWorkspace" required></select></label><label>Ablauf (optional) <input id="keyExpiry" type="datetime-local"></label><button type="submit">API-Key erstellen</button></form><section id="newSecret" hidden><strong>Neuer API-Key – nur jetzt sichtbar!</strong><p>Bitte sicher aufbewahren. Nicht per unverschlüsselter Nachricht weitergeben.</p><input id="secretValue" type="text" readonly autocomplete="off" spellcheck="false"><button id="copySecret" type="button">Kopieren</button><button id="hideSecret" type="button">Ausblenden</button></section><p id="adminError" role="status"></p></dialog>
</body></html>
TYPST_STUDIO_024_FILE_5_END
cat > "$TMP/frontend/studio.js" <<'TYPST_STUDIO_024_FILE_6_END'
'use strict';
const PREFIX=location.pathname.startsWith('/typst/')?'/typst':'';
const $=id=>document.getElementById(id);let token='',project='',selected='',tree=[],main=null,tabs=new Map(),current='',editor=null,ready=false,active=false,timer=null,pdfUrl=null,fontNames=[],collapsed=new Set(),ignore=false,pending=false;
const textFile=p=>/\.(typ|txt|md|csv|json|xml|bib|svg)$/i.test(p),base=()=>'/api/projects/'+encodeURIComponent(project),dirty=()=>[...tabs.values()].some(t=>t.value!==t.saved);
const setting=(k,v)=>{try{if(v===undefined)return localStorage.getItem('typst-'+k);localStorage.setItem('typst-'+k,v);}catch{}};
function status(s,error=false){$('status').textContent=s;$('status').classList.toggle('error',error);}
function diag(s=''){$('diagnostics').hidden=!s;$('diagnostics').open=!!s;$('messages').textContent=s;}
async function request(url,method='GET',data){const r=await fetch(PREFIX+url,{method,headers:{Authorization:'Bearer '+token,...(data!==undefined?{'Content-Type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});if(!r.ok){let msg;try{msg=(await r.json()).error;}catch{}throw Object.assign(Error(r.status===401?'Nicht autorisiert (HTTP 401). Bitte neu anmelden.':(msg||'HTTP '+r.status)),{status:r.status});}return r;}
async function api(...args){return (await request(...args)).json();}
async function task(fn){if(active)return;active=true;clearTimeout(timer);controls();try{await fn();}catch(e){status(e.message,true);}finally{active=false;controls();if(pending&&$('auto').checked&&project&&main)schedule();}}
function controls(){$('adminOpen').disabled=active||!token;const has=!!project,doc=!!current;for(const id of ['save','compile','renameProject','deleteProject','zipExport','newFile','newFolder','upload','refresh','mainFile'])$(id).disabled=active||!has;for(const id of ['move','copy','deleteFile'])$(id).disabled=active||!has||!selected;for(const id of ['newProject','zipImport','projects','logout','loadFonts','loadTemplates'])$(id).disabled=active||!token;for(const id of ['downloadSource'])$(id).disabled=active||!doc;$('downloadPdf').disabled=active||!pdfUrl;$('full').disabled=!pdfUrl;$('compile').disabled=active||!main;$('fallback').disabled=!doc||active;editor?.updateOptions({readOnly:active||!doc});}
function setPreview(blob){if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=blob?URL.createObjectURL(blob):null;$('pdfFrame').hidden=!pdfUrl;$('emptyPreview').hidden=!!pdfUrl;if(pdfUrl)$('pdfFrame').src=pdfUrl;else $('pdfFrame').removeAttribute('src');$('previewState').textContent=pdfUrl?'Aktuell':'Keine Vorschau';controls();}
function stale(){if(pdfUrl)$('previewState').textContent='Älterer Stand';}
function schedule(){clearTimeout(timer);pending=$('auto').checked&&!!project&&!!main;if(pending&&!active)timer=setTimeout(()=>{pending=false;void task(compile);},1000);}
function change(value){if(ignore||!current)return;tabs.get(current).value=value;stale();renderTabs();position();schedule();}
function position(){let pos=editor?.getPosition();if(!pos){let a=$('fallback').value.slice(0,$('fallback').selectionStart).split('\n');pos={lineNumber:a.length,column:a.at(-1).length+1};}$('position').textContent=current?`Zeile ${pos.lineNumber} · Spalte ${pos.column}`:'Kein Dokument';}
function showEditor(){ignore=true;const t=tabs.get(current);if(editor){if(t&&!t.model){t.model=monaco.editor.createModel(t.value,current.endsWith('.typ')?'typst':'plaintext',monaco.Uri.parse('inmemory://studio/'+encodeURIComponent(project)+'/'+current.split('/').map(encodeURIComponent).join('/')));t.model.onDidChangeContent(()=>{if(current&&tabs.get(current)===t)change(t.model.getValue());});}editor.setModel(t?.model||null);if(t?.view)editor.restoreViewState(t.view);}else $('fallback').value=t?.value||'';ignore=false;position();controls();}
function selectTab(p){if(current&&editor&&tabs.has(current))tabs.get(current).view=editor.saveViewState();current=p;selected=p;showEditor();renderTabs();renderTree();}
function renderTabs(){const root=$('tabs');root.replaceChildren();for(const [p,t] of tabs){const item=document.createElement('div');item.className='tab'+(current===p?' active':'');const b=document.createElement('button');b.textContent=p.split('/').at(-1)+(t.value!==t.saved?' •':'');b.title=p;b.onclick=()=>{if(!active)selectTab(p);};const c=document.createElement('button');c.className='close';c.textContent='×';c.title='Tab schließen';c.onclick=()=>{if(active)return;if(t.value!==t.saved&&!confirm('Ungespeicherte Änderung verwerfen?'))return;closeTab(p);};item.append(b,c);root.append(item);}}
function closeTab(p){const t=tabs.get(p);if(!t)return;if(current===p){editor?.setModel(null);current='';}t.model?.dispose();tabs.delete(p);if(!current)current=[...tabs.keys()].at(-1)||'';showEditor();renderTabs();renderTree();}
function closeAll(){editor?.setModel(null);for(const t of tabs.values())t.model?.dispose();tabs.clear();current='';selected='';showEditor();renderTabs();}
async function openFile(p){selected=p;if(!textFile(p)){renderTree();controls();return;}if(!tabs.has(p)){const r=await api(base()+'/file?path='+encodeURIComponent(p));tabs.set(p,{value:r.source,saved:r.source});}selectTab(p);}
function renderTree(){const el=$('tree');el.replaceChildren();for(const e of tree){const parts=e.path.split('/');if(parts.slice(0,-1).some((_,i)=>collapsed.has(parts.slice(0,i+1).join('/'))))continue;const b=document.createElement('button');b.className='treeitem'+(selected===e.path?' active':'');b.style.paddingLeft=(5+14*(parts.length-1))+'px';b.title=e.path;const icon=document.createElement('span');icon.textContent=e.type==='folder'?(collapsed.has(e.path)?'▸ 📁':'▾ 📂'):(textFile(e.path)?'▤':'◈');const name=document.createElement('span');name.className='filename';name.textContent=parts.at(-1);b.append(icon,name);if(e.path===main){const mark=document.createElement('span');mark.className='mainmark';mark.textContent='MAIN';b.append(mark);}b.onclick=()=>void task(async()=>{selected=e.path;if(e.type==='folder'){if(collapsed.has(e.path))collapsed.delete(e.path);else collapsed.add(e.path);renderTree();}else await openFile(e.path);});el.append(b);}controls();}
async function refresh(){if(!project)return;const d=await api(base()+'/tree');tree=d.files;main=d.main;const s=$('mainFile');s.replaceChildren();for(const f of tree.filter(e=>e.type==='file'&&e.path.endsWith('.typ'))){const o=new Option(f.path,f.path);s.add(o);}if(main)s.value=main;renderTree();}
async function loadProjects(){const list=(await api('/api/projects')).projects;$('projects').replaceChildren(new Option('Projekt auswählen',''));for(const p of list)$('projects').add(new Option(p.id,p.id));$('projects').value=project;return list;}
async function saveAll(){if(!project)return;let n=0;for(const [p,t] of tabs){if(t.value===t.saved)continue;const v=t.value;await api(base()+'/file','PUT',{path:p,source:v});t.saved=v;n++;}if(n)stale();renderTabs();status(n?`${n} Datei(en) gespeichert`:'Alles gespeichert');}
async function leave(){if(!dirty())return true;if(confirm('Ungespeicherte Dateien speichern?')){await saveAll();return true;}return confirm('Ungespeicherte Änderungen verwerfen?');}
async function switchProject(id){if(id===project)return;if(!await leave()){$('projects').value=project;return;}pending=false;closeAll();project=id;tree=[];main=null;collapsed.clear();setPreview(null);diag();$('projects').value=id;if(id){await refresh();if(main)await openFile(main);try{setPreview(await (await request(base()+'/pdf')).blob());}catch(e){if(e.status===401)throw e;if(e.status!==404){status('Projekt '+id+' geöffnet; Vorschau nicht verfügbar: '+e.message,true);return;}}}else{renderTree();$('mainFile').replaceChildren();}status(id?'Projekt '+id+' geöffnet':'Projekt auswählen');}
function markers(message){if(!editor)return;for(const t of tabs.values())if(t.model)monaco.editor.setModelMarkers(t.model,'typst',[]);const m=[...message.matchAll(/(?:┌─|╭─|-->)[ \t]+([^\n]+?):(\d+):(\d+)/g)];for(const match of m){const p=match[1].trim();const entry=[...tabs].find(([k])=>p===k||p.endsWith('/'+k));if(entry?.[1].model){const model=entry[1].model,line=Math.min(model.getLineCount(),Number(match[2])),col=Math.min(model.getLineMaxColumn(line),Number(match[3]));monaco.editor.setModelMarkers(model,'typst',[{severity:message.includes('error:')?monaco.MarkerSeverity.Error:monaco.MarkerSeverity.Warning,message:message.slice(0,2000),startLineNumber:line,endLineNumber:line,startColumn:col,endColumn:col+1}]);}}}
async function compile(){pending=false;if(!project||!main)return;await saveAll();status('Kompiliere '+main+' …');diag();markers('');try{const r=await api(base()+'/compile','POST');setPreview(await (await request(r.pdf)).blob());diag(r.warnings||'');markers(r.warnings||'');status(`Kompiliert · ${r.duration_ms} ms · ${r.main}`);}catch(e){stale();diag(e.message);markers(e.message);status('Kompilierung fehlgeschlagen',true);}}
function parent(){if(!selected)return '';const e=tree.find(e=>e.path===selected);return e?.type==='folder'?selected+'/':selected.includes('/')?selected.slice(0,selected.lastIndexOf('/')+1):'';}
function ask(s,d=''){return prompt(s,d)?.trim()||null;}
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),4000);}
function base64(file){return new Promise((resolve,reject)=>{if(file.size>16*1024*1024)return reject(Error('Datei größer als 16 MiB'));const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});}
$('loginForm').onsubmit=async e=>{
 e.preventDefault();if(active)return;active=true;const button=document.querySelector('#loginForm button');button.disabled=true;
 $('loginError').textContent='';token=$('token').value.trim();
 try{
   const r=await api('/api/status');identity=await api('/api/me');const list=await loadProjects();
   $('connection').textContent=identity.workspace.name+' · '+identity.name+' · '+r.typst;$('adminOpen').hidden=identity.role!=='admin';$('fontScopeLabel').hidden=identity.role!=='admin';$('fontGlobal').checked=false;$('token').value='';$('login').hidden=true;$('studio').hidden=false;
   try{await switchProject(list[0]?.id||'');}catch(err){status('Projekt konnte nicht vollständig geöffnet werden: '+err.message,true);}
   editor?.layout();
 }catch(err){token='';identity=null;$('adminOpen').hidden=true;$('studio').hidden=true;$('login').hidden=false;$('connection').textContent='Nicht verbunden';$('loginError').textContent=err.message;}
 finally{active=false;button.disabled=false;controls();}
};
$('logout').onclick=()=>void task(async()=>{if(!await leave())return;pending=false;closeAll();setPreview(null);project='';tree=[];main=null;token='';identity=null;chosenFont='';fontNames=[];fontEntries=[];filterFonts();$('fontFiles').replaceChildren();const sample=$('fontSample');if(sample.src.startsWith('blob:'))URL.revokeObjectURL(sample.src);sample.removeAttribute('src');sample.hidden=true;updateCandidate=null;$('updateInstall').disabled=true;$('adminOpen').hidden=true;clearSecret();$('workspaceRows').replaceChildren();$('keyRows').replaceChildren();$('keyWorkspace').replaceChildren();$('adminError').textContent='';diag();$('studio').hidden=true;$('login').hidden=false;$('connection').textContent='Nicht verbunden';});
$('projects').onchange=()=>void task(()=>switchProject($('projects').value));$('refresh').onclick=()=>void task(async()=>{await loadProjects();await refresh();});
$('newProject').onclick=()=>void task(async()=>{const id=ask('Projektname (A–Z, Zahlen, - und _)','projekt-'+Date.now());if(!id||!await leave())return;await api('/api/projects','POST',{id});closeAll();await loadProjects();await switchProject(id);status('Projekt '+id+' angelegt und geöffnet');});
$('renameProject').onclick=()=>void task(async()=>{const id=ask('Neuer Projektname',project);if(!id||id===project)return;await saveAll();await api(base(),'PUT',{id});closeAll();project='';await loadProjects();await switchProject(id);});
$('deleteProject').onclick=()=>void task(async()=>{if(!confirm('Projekt '+project+' mit allen Dateien endgültig löschen?'))return;await api(base(),'DELETE');closeAll();project='';tree=[];main=null;setPreview(null);await loadProjects();renderTree();$('mainFile').replaceChildren();});
$('newFile').onclick=()=>void task(async()=>{const p=ask('Dateipfad (Ordner muss existieren)',parent()+'kapitel.typ');if(!p)return;await api(base()+'/file','POST',{path:p,source:''});stale();await refresh();if(textFile(p))await openFile(p);schedule();});
$('newFolder').onclick=()=>void task(async()=>{const p=ask('Ordnerpfad',parent()+'kapitel');if(!p)return;await api(base()+'/folder','POST',{path:p});await refresh();});
async function move(copy=false){if(!selected)return;const from=selected,to=ask(copy?'Kopie unter Dateipfad':'Neuer Dateipfad',(copy?from.replace(/(\.[^/.]+)?$/,(_,ext)=>'-kopie'+(ext||'')):from));if(!to||to===from)return;await saveAll();await api(base()+(copy?'/copy':'/move'),'POST',{from,to});if(!copy)for(const p of [...tabs.keys()])if(p===from||p.startsWith(from+'/'))closeTab(p);selected=to;stale();await refresh();if(tree.some(e=>e.path===to&&e.type==='file')&&textFile(to))await openFile(to);status('Dateioperation erfolgreich. Include-Pfade ggf. anpassen.');schedule();}
$('move').onclick=()=>void task(()=>move());$('copy').onclick=()=>void task(()=>move(true));$('deleteFile').onclick=()=>void task(async()=>{const p=selected;if(!p||!confirm(p+' endgültig löschen?'))return;const folder=tree.find(e=>e.path===p)?.type==='folder';await api(base()+(folder?'/folder':'/file'),'DELETE',{path:p});for(const k of [...tabs.keys()])if(k===p||k.startsWith(p+'/'))closeTab(k);selected='';stale();await refresh();schedule();});
$('upload').onclick=()=>$('fileInput').click();$('fileInput').onchange=()=>void task(async()=>{const files=[...$('fileInput').files],dir=parent();$('fileInput').value='';for(const f of files){await api(base()+'/file','POST',{path:dir+f.name,base64:await base64(f)});}stale();await refresh();status('Upload erfolgreich');schedule();});
$('zipImport').onclick=()=>$('zipInput').click();$('zipInput').onchange=()=>void task(async()=>{const f=$('zipInput').files[0];$('zipInput').value='';if(!f||!await leave())return;const id=ask('Name des importierten Projekts',f.name.replace(/\.zip$/i,'').replace(/[^a-zA-Z0-9_-]/g,'-'));if(!id)return;await api('/api/projects','POST',{id,zip:await base64(f)});closeAll();await loadProjects();await switchProject(id);});
$('zipExport').onclick=()=>void task(async()=>{await saveAll();download(await (await request(base()+'/zip')).blob(),project+'.zip');});
$('mainFile').onchange=()=>void task(async()=>{await api(base()+'/main','PUT',{path:$('mainFile').value});await refresh();stale();status('Hauptdatei: '+main);if($('auto').checked)await compile();});
$('save').onclick=()=>void task(saveAll);$('compile').onclick=()=>void task(compile);$('auto').checked=setting('auto')==='1';$('auto').onchange=()=>{setting('auto',$('auto').checked?'1':'0');schedule();};$('downloadSource').onclick=()=>void task(async()=>{const p=tree.some(e=>e.path===selected&&e.type==='file')?selected:current;if(!p)return;const t=tabs.get(p);if(t)download(new Blob([t.value],{type:'text/plain;charset=utf-8'}),p.split('/').at(-1));else download(await (await request(base()+'/file?raw=1&path='+encodeURIComponent(p))).blob(),p.split('/').at(-1));});$('downloadPdf').onclick=()=>void task(async()=>{if(pdfUrl)download(await (await fetch(pdfUrl)).blob(),(main||project).split('/').at(-1).replace(/\.typ$/,'')+'.pdf');});$('full').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else $('preview').requestFullscreen().catch(e=>status(e.message,true));};
$('fallback').oninput=()=>change($('fallback').value);$('fallback').onkeyup=position;$('fallback').onkeydown=e=>{if(e.key==='Tab'){e.preventDefault();const x=$('fallback');x.setRangeText('  ',x.selectionStart,x.selectionEnd,'end');change(x.value);}};
let chosenFont='',fontEntries=[];
function filterFonts(){const el=$('fonts'),q=$('fontFilter').value.toLowerCase(),sel=$('fontChoice');el.replaceChildren();sel.replaceChildren(new Option('Schrift auswählen',''));for(const f of fontNames.filter(x=>x.toLowerCase().includes(q)).slice(0,400)){sel.add(new Option(f,f));const b=document.createElement('button');b.className='font';b.textContent=f;b.onclick=()=>{chosenFont=f;sel.value=f;void task(fontPreview);};el.append(b);}if([...sel.options].some(o=>o.value===chosenFont))sel.value=chosenFont;else chosenFont='';}
async function loadFonts(){fontNames=(await api('/api/fonts')).fonts;filterFonts();}
async function fontPreview(){if(!chosenFont)throw Error('Schrift auswählen');const blob=await (await request('/api/font-sample?font='+encodeURIComponent(chosenFont)+'&text='+encodeURIComponent($('fontText').value))).blob(),el=$('fontSample');if(el.src.startsWith('blob:'))URL.revokeObjectURL(el.src);el.src=URL.createObjectURL(blob);el.hidden=false;status('Schriftprobe: '+chosenFont);}
async function fontFiles(){fontEntries=(await api('/api/font-files')).files;const box=$('fontFiles');box.replaceChildren();for(const f of fontEntries){const row=document.createElement('div'),label=document.createElement('span');label.textContent=(f.scope==='global'?'Global: ':'Persönlich: ')+f.name+' · '+f.faces.map(x=>x.family+' '+x.style).join(', ');row.append(label);if(f.scope==='personal'||identity?.role==='admin'){const b=document.createElement('button');b.textContent='Löschen';b.onclick=()=>void task(async()=>{if(!confirm(f.name+' löschen? Bereits erzeugte PDFs bleiben unverändert.'))return;await api('/api/font-files','DELETE',{scope:f.scope,name:f.name});await fontFiles();await loadFonts();stale();});row.append(b);}box.append(row);}if(!fontEntries.length)box.textContent='Keine hochgeladenen Schriftdateien';}
function insertFont(global){if(active||!current.endsWith('.typ')||!chosenFont)throw Error('Typst-Datei öffnen und Schrift auswählen');const q=JSON.stringify(chosenFont),model=editor?.getModel();if(model){let range=editor.getSelection(),text=model.getValueInRange(range);if(global){const code=model.getValue();const line=/^#set text\(\s*font:\s*"(?:[^"\\]|\\.)*"/m.exec(code);if(line){const a=model.getPositionAt(line.index),b=model.getPositionAt(line.index+line[0].length);range=new monaco.Range(a.lineNumber,a.column,b.lineNumber,b.column);text='#set text(font: '+q;}else{range=new monaco.Range(1,1,1,1);text='#set text(font: '+q+')\n';}}else text='#text(font: '+q+')['+text+']';editor.pushUndoStop();editor.executeEdits('font',[{range,text,forceMoveMarkers:true}]);editor.pushUndoStop();editor.focus();}else{const el=$('fallback');if(global){const code=el.value,line=/^#set text\(\s*font:\s*"(?:[^"\\]|\\.)*"/m.exec(code);el.setRangeText('#set text(font: '+q+(line?'':')\n'),line?line.index:0,line?line.index+line[0].length:0,'end');}else el.setRangeText('#text(font: '+q+')['+el.value.slice(el.selectionStart,el.selectionEnd)+']',el.selectionStart,el.selectionEnd,'end');change(el.value);el.focus();}status('Schrift übernommen: '+chosenFont);}
$('fontChoice').onchange=()=>{chosenFont=$('fontChoice').value;};$('loadFonts').onclick=()=>void task(loadFonts);$('fontFilter').oninput=filterFonts;$('fontPreview').onclick=()=>void task(fontPreview);$('fontManage').onclick=()=>void task(fontFiles);$('fontUpload').onclick=()=>$('fontInput').click();$('fontInput').onchange=()=>void task(async()=>{const files=[...$('fontInput').files];$('fontInput').value='';let errors=[];for(const f of files){try{await api('/api/font-files','POST',{scope:identity?.role==='admin'&&$('fontGlobal').checked?'global':'personal',name:f.name,base64:await base64(f)});}catch(e){errors.push(f.name+': '+e.message);}}await loadFonts();await fontFiles();stale();status(errors.length?errors.join(' | '):'Schriftarten hochgeladen',!!errors.length);});for(const [id,global] of [['fontInsert',false],['fontSet',true]])$(id).onclick=()=>{try{insertFont(global);}catch(e){status(e.message,true);}};$('loadTemplates').onclick=()=>void task(async()=>{$('templates').textContent=(await api('/api/templates')).templates.join('\n')||'Keine zentralen Vorlagen';});

function theme(t){document.documentElement.dataset.theme=t;setting('theme',t);if(editor)monaco.editor.setTheme(t==='dark'?'vs-dark':'vs');}theme(setting('theme')||'light');$('theme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark');
function split(p){p=Math.max(.2,Math.min(.8,p));$('workspace').style.setProperty('--editor-ratio',p+'fr');$('workspace').style.setProperty('--preview-ratio',(1-p)+'fr');$('splitter').setAttribute('aria-valuenow',Math.round(p*100));setting('split',p);}split(Number(setting('split'))||.5);$('splitter').onpointerdown=e=>$('splitter').setPointerCapture(e.pointerId);$('splitter').onpointermove=e=>{if(!$('splitter').hasPointerCapture(e.pointerId))return;const w=$('workspace').getBoundingClientRect(),a=$('workspace').querySelector('aside').offsetWidth;split((e.clientX-w.left-a)/(w.width-a-7));};$('splitter').onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();split(Number($('splitter').getAttribute('aria-valuenow'))/100+(e.key==='ArrowRight'?.05:-.05));}};
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&project){e.preventDefault();void task(saveAll);}if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&project){e.preventDefault();void task(compile);}});
if(window.require){window.require.config({paths:{vs:PREFIX+'/monaco/vs'}});window.require(['vs/editor/editor.main'],()=>{monaco.languages.register({id:'typst'});monaco.languages.setMonarchTokensProvider('typst',{tokenizer:{root:[[/\/\/.*$/,'comment'],[/\/\*/,'comment','@comment'],[/^\s*=+\s.*$/,'keyword'],[/"(?:[^"\\]|\\.)*"/,'string'],[/#[a-zA-Z_][\w-]*/,'keyword'],[/\b(?:let|set|show|import|include|if|else|for|in|return|true|false|none|auto)\b/,'keyword'],[/\b\d+(?:\.\d+)?(?:pt|cm|mm|em|%|fr)?/,'number'],[/[{}()[\]]/,'delimiter'],[/\$[^$]*\$/,'string'],[/\*[^*]+\*/,'strong']],comment:[[/[^/*]+/,'comment'],[/\*\//,'comment','@pop'],[/[/*]/,'comment']]}});monaco.languages.setLanguageConfiguration('typst',{comments:{lineComment:'//',blockComment:['/*','*/']},brackets:[['{','}'],['[',']'],['(',')']],autoClosingPairs:[{open:'(',close:')'},{open:'[',close:']'},{open:'{',close:'}'},{open:'"',close:'"'}],indentationRules:{increaseIndentPattern:/[\[{(]\s*$/,decreaseIndentPattern:/^\s*[\]})]/}});$('editorHost').hidden=false;$('fallback').hidden=true;editor=monaco.editor.create($('editorHost'),{automaticLayout:true,theme:document.documentElement.dataset.theme==='dark'?'vs-dark':'vs',model:null,minimap:{enabled:false},fontSize:14,tabSize:2,insertSpaces:true,wordWrap:'on',scrollBeyondLastLine:false});editor.onDidChangeCursorPosition(position);editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>void task(saveAll));editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.Enter,()=>void task(compile));ready=true;showEditor();},()=>status('Monaco nicht geladen; einfacher Editor aktiv',true));}controls();

let identity=null;
function adminButton(text,fn){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>void adminTask(fn);return b;}
let adminBusy=false;
async function adminTask(fn){if(adminBusy)return;adminBusy=true;$('adminError').textContent='';try{await fn();}catch(e){$('adminError').textContent=e.message;}finally{adminBusy=false;}}
function adminCell(row,text){const c=document.createElement('td');c.textContent=text;row.append(c);return c;}
function showSecret(r){$('newSecret').hidden=false;$('secretValue').value=r.token;$('secretValue').focus();$('secretValue').select();}
function clearSecret(){$('secretValue').value='';$('newSecret').hidden=true;}
function expiryInput(current=null){const s=prompt('Ablaufdatum und Uhrzeit (lokal, JJJJ-MM-TT HH:MM; leer = unbegrenzt)',current?new Date(new Date(current).getTime()-new Date(current).getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' '):'');if(s===null)return undefined;if(!s.trim())return null;if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s))throw Error('Bitte JJJJ-MM-TT HH:MM eingeben');const date=new Date(s.replace(' ','T'));if(!Number.isFinite(date.getTime())||date.getTime()<=Date.now())throw Error('Ablauf muss in der Zukunft liegen');return date.toISOString();}
async function loadAdmin(){const d=await api('/api/admin/access'),ws=$('workspaceRows'),ks=$('keyRows'),select=$('keyWorkspace'),prev=select.value;ws.replaceChildren();ks.replaceChildren();select.replaceChildren();
 for(const w of d.workspaces){select.add(new Option(w.name,w.id));const row=document.createElement('tr');adminCell(row,w.name);adminCell(row,`${(w.usedBytes/1048576).toFixed(1)} / ${w.limitMiB} MiB`);const actions=adminCell(row,'');actions.append(adminButton('Bearbeiten',async()=>{const name=prompt('Bezeichnung',w.name);if(name===null)return;const value=prompt('Speicherlimit in MiB (16–1024)',String(w.limitMiB));if(value===null)return;await api('/api/admin/workspaces/'+w.id,'PATCH',{name,limitMiB:Number(value)});await loadAdmin();}));ws.append(row);}
 if([...select.options].some(o=>o.value===prev))select.value=prev;
 for(const k of d.keys){const row=document.createElement('tr');adminCell(row,k.name+(k.role==='admin'?' (Admin)':''));adminCell(row,d.workspaces.find(w=>w.id===k.workspace)?.name||k.workspace);const expired=k.expires&&Date.parse(k.expires)<=Date.now();adminCell(row,!k.active?'Deaktiviert':expired?'Abgelaufen':'Aktiv');adminCell(row,k.expires?new Date(k.expires).toLocaleString('de-DE'):'—');adminCell(row,k.lastUsed?new Date(k.lastUsed).toLocaleString('de-DE'):'—');const a=adminCell(row,'');if(k.protected)a.textContent='Geschützt';else{const u='/api/admin/keys/'+k.id;a.append(adminButton(k.active?'Sperren':'Aktivieren',async()=>{await api(u,'PATCH',{active:!k.active});await loadAdmin();}),adminButton('Bearbeiten',async()=>{const name=prompt('Bezeichnung',k.name);if(name===null)return;const expires=expiryInput(k.expires);if(expires===undefined)return;await api(u,'PATCH',{name,expires});await loadAdmin();}),adminButton('Erneuern',async()=>{if(!confirm('Der alte Schlüssel wird sofort ungültig. Fortfahren?'))return;showSecret(await api(u+'/rotate','POST'));await loadAdmin();}),adminButton('Löschen',async()=>{if(!confirm('Zugang löschen? Projekte bleiben erhalten.'))return;await api(u,'DELETE');await loadAdmin();}));}ks.append(row);}
}
$('adminOpen').onclick=()=>void task(async()=>{clearSecret();$('adminError').textContent='';await loadAdmin();$('adminDialog').showModal();});
$('adminClose').onclick=()=>{$('adminDialog').close();};$('adminDialog').addEventListener('close',clearSecret);
$('workspaceForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{await api('/api/admin/workspaces','POST',{name:$('workspaceName').value,limitMiB:Number($('workspaceLimit').value)});$('workspaceName').value='';await loadAdmin();});};
$('keyForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{const value=$('keyExpiry').value;const expires=value?new Date(value).toISOString():null;showSecret(await api('/api/admin/keys','POST',{name:$('keyName').value,workspace:$('keyWorkspace').value,expires}));$('keyName').value='';$('keyExpiry').value='';await loadAdmin();});};
$('copySecret').onclick=async()=>{try{await navigator.clipboard.writeText($('secretValue').value);$('adminError').textContent='Schlüssel kopiert.';}catch{$('secretValue').focus();$('secretValue').select();$('adminError').textContent='Bitte Strg+C drücken.';}};
$('hideSecret').onclick=clearSecret;

let updateCandidate=null;
async function updateStatus(){const d=await api('/api/admin/update/status');$('updateInfo').textContent='Installiert: '+d.current+' · '+d.state+(d.message?' · '+d.message:'');}
$('updateCheck').onclick=()=>void adminTask(async()=>{updateCandidate=null;$('updateInstall').disabled=true;const d=await api('/api/admin/update/check');$('updateInfo').textContent=d.available?'Verfügbar: '+d.version+' · Commit '+d.sha:'Keine neuere Version (GitHub: '+d.version+')';if(d.available){updateCandidate=d;$('updateInstall').disabled=false;}});
$('updateStatus').onclick=()=>void adminTask(updateStatus);
$('updateInstall').onclick=()=>void adminTask(async()=>{if(!updateCandidate||!confirm('Version '+updateCandidate.version+' installieren? Der Dienst wird kurz neu gestartet.'))return;if(dirty())await saveAll();await api('/api/admin/update','POST',{sha:updateCandidate.sha});$('updateInstall').disabled=true;updateCandidate=null;$('updateInfo').textContent='Update angefordert. Status nach Neustart erneut abrufen.';});
TYPST_STUDIO_024_FILE_6_END
cat > "$TMP/frontend/studio.css" <<'TYPST_STUDIO_024_FILE_7_END'
:root{color-scheme:light;--bg:#f4f6f9;--panel:#fff;--line:#d5dce5;--text:#202b3b;--muted:#607084;--accent:#176e78;--editor:#fbfcfe;--preview:#dfe4eb;--selected:#d9ecee;--error:#a32222} :root[data-theme=dark]{color-scheme:dark;--bg:#171e29;--panel:#202a38;--line:#3a4657;--text:#e3eaf3;--muted:#a6b3c5;--accent:#287f88;--editor:#151d28;--preview:#303b4b;--selected:#294b55;--error:#ff9e9e} *{box-sizing:border-box} [hidden]{display:none!important} body{margin:0;background:var(--bg);color:var(--text);font:14px system-ui,sans-serif;height:100dvh;display:flex;flex-direction:column} header{display:flex;align-items:center;gap:12px;padding:12px 18px;background:var(--panel);border-bottom:1px solid var(--line);flex-wrap:wrap} .brand{font-size:20px;font-weight:700;letter-spacing:-.4px;margin-right:auto}.brand small{font-size:12px;color:var(--muted);font-weight:500;margin-left:6px} #connection{color:var(--muted)}button,input,textarea{font:inherit;color:inherit}button{background:var(--panel);border:1px solid var(--line);border-radius:5px;padding:7px 11px;cursor:pointer}button:hover:not(:disabled){border-color:var(--accent)}button:disabled{opacity:.45;cursor:default}.primary{background:var(--accent);border-color:var(--accent);color:white;font-weight:600}input:not([type=checkbox]){background:var(--editor);border:1px solid var(--line);border-radius:5px;padding:8px;min-width:0} .login{width:min(440px,94vw);margin:8vh auto;background:var(--panel);padding:24px;border:1px solid var(--line);border-radius:10px}.login h1{margin-top:0;font-size:23px}.login form{display:grid;gap:10px}.login p{color:var(--muted)}#loginError{color:var(--error)}main{flex:1;min-height:0;display:flex;flex-direction:column}.toolbar{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid var(--line);background:var(--panel);flex-wrap:wrap}.grow{flex:1}.auto{display:flex;align-items:center;gap:4px;white-space:nowrap}.workspace{flex:1;min-height:0;display:grid;grid-template-columns:205px minmax(0,1fr) 7px minmax(0,1fr);grid-template-columns:205px minmax(0,var(--editor-ratio,1fr)) 7px minmax(0,var(--preview-ratio,1fr));overflow:hidden}aside{background:var(--panel);border-right:1px solid var(--line);overflow:auto;padding:10px}.sidehead{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.8px}.doclist{display:grid;gap:3px;margin:10px 0 20px}.doclist button{text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-color:transparent}.doclist button.active{background:var(--selected);font-weight:600}aside details{border-top:1px solid var(--line);padding:12px 0}summary{cursor:pointer;font-weight:600}aside details button,aside details input{width:100%;margin-top:8px}.resource{font-size:12px;max-height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:8px;color:var(--muted)}.editor,.preview{min-width:0;min-height:0;display:flex;flex-direction:column}.panehead,.panefoot{padding:10px 12px;background:var(--panel);display:flex;gap:8px;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line)}.panehead span,.panefoot{color:var(--muted);font-size:12px}.panefoot{border-top:1px solid var(--line);border-bottom:0}.panehead strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#source{border:0;outline:none;padding:16px;flex:1;min-height:0;resize:none;background:var(--editor);font:14px/1.6 ui-monospace,Consolas,monospace;tab-size:2;white-space:pre;overflow:auto}#splitter{background:var(--line);cursor:col-resize;touch-action:none}#splitter:hover,#splitter:focus{background:var(--accent)}#previewArea{flex:1;min-height:0;background:var(--preview);position:relative;display:grid;place-items:center}#emptyPreview{padding:20px;text-align:center;color:var(--muted)}#pdfFrame{border:0;width:100%;height:100%;position:absolute;inset:0}.status{background:var(--panel);border-top:1px solid var(--line);padding:8px 12px;min-height:32px;overflow-wrap:anywhere}.status.error{color:var(--error)}#diagnostics{background:var(--panel);padding:8px 12px;border-top:1px solid var(--line)}#messages{max-height:140px;overflow:auto;white-space:pre-wrap;font-size:12px;margin:8px 0} @media(max-width:850px){.workspace{grid-template-columns:145px minmax(0,1fr);grid-template-rows:minmax(200px,1fr) minmax(200px,1fr);overflow:auto}aside{grid-row:1/3}#splitter{display:none}.editor{grid-column:2;grid-row:1}.preview{grid-column:2;grid-row:2}.toolbar{gap:5px}header{padding:8px}}
#login{width:min(440px,94vw);margin:8vh auto;background:var(--panel);padding:24px;border:1px solid var(--line);border-radius:10px}#login form{display:grid;gap:10px}select{font:inherit;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:5px;padding:7px;min-width:0;max-width:100%}#workspace{flex:1;min-height:0;display:grid;grid-template-columns:250px minmax(0,var(--editor-ratio,1fr)) 7px minmax(0,var(--preview-ratio,1fr));overflow:hidden}#projects{width:100%;margin:7px 0}.label{font-size:11px;font-weight:700;letter-spacing:.7px;color:var(--muted);display:flex;align-items:center;justify-content:space-between;margin-top:8px}.actions{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 12px}.actions button{font-size:11px;padding:5px 7px}#tree{display:grid;gap:2px;margin-bottom:12px}.treeitem{display:flex;align-items:center;text-align:left;border:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;gap:6px;padding:5px;background:transparent}.treeitem.active,.tab.active{background:var(--selected);font-weight:600}.treeitem .filename{overflow:hidden;text-overflow:ellipsis}.treeitem .mainmark{color:var(--accent);margin-left:auto;font-size:10px}#tabs{display:flex;overflow:auto;min-height:36px;background:var(--panel);border-bottom:1px solid var(--line)}.tab{white-space:nowrap;display:flex;align-items:center;gap:5px;border-right:1px solid var(--line);padding:3px 6px}.tab button{border:0;background:transparent;padding:4px}.tab button.close{font-size:16px;color:var(--muted)}#editorHost,#fallback{flex:1;min-height:0;min-width:0}#fallback{border:0;outline:none;padding:14px;resize:none;background:var(--editor);font:14px/1.6 ui-monospace,Consolas,monospace;white-space:pre;tab-size:2}#position{padding:7px 10px;background:var(--panel);font-size:12px;color:var(--muted)}#preview{display:flex;flex-direction:column;min-width:0;min-height:0}#status{padding:8px 12px;background:var(--panel);border-top:1px solid var(--line)}#status.error{color:var(--error)}#fonts,#templates{max-height:200px;overflow:auto;white-space:pre-wrap;font-size:12px;margin-top:8px}.font{width:100%;text-align:left;overflow:hidden;text-overflow:ellipsis}.toolbar label{display:flex;align-items:center;gap:5px}#mainFile{max-width:220px}#preview:fullscreen{background:var(--preview)}@media(max-width:850px){#workspace{grid-template-columns:170px minmax(0,1fr);grid-template-rows:minmax(200px,1fr) minmax(200px,1fr);overflow:auto}#preview{grid-column:2;grid-row:2}}

#adminDialog{width:min(1050px,94vw);max-height:88vh;overflow:auto;background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:22px}#adminDialog::backdrop{background:#0008}.adminhead{display:flex;align-items:center;justify-content:space-between;gap:12px}.adminhead h2{margin:0;font-size:19px}.adminform{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin:12px 0 24px}.adminform label{display:grid;gap:4px;font-size:12px}.tableScroll{overflow:auto}#adminDialog table{width:100%;border-collapse:collapse;font-size:13px}#adminDialog td,#adminDialog th{text-align:left;padding:7px;border-bottom:1px solid var(--line);vertical-align:top}#adminDialog td button{font-size:11px;margin:2px}#newSecret{border:1px solid var(--accent);border-radius:6px;padding:12px}#secretValue{width:min(100%,550px);font-family:monospace}#adminError{color:var(--error);white-space:pre-wrap}
TYPST_STUDIO_024_FILE_7_END
cat > "$TMP/tests/test.py" <<'TYPST_STUDIO_024_FILE_8_END'
import os,sys,subprocess,socket,urllib.request,urllib.error,json,time,pathlib,base64,zipfile,io,secrets
base=pathlib.Path(sys.argv[1]); mock='--mock' in sys.argv
admin=secrets.token_hex(32)
with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
url=f'http://127.0.0.1:{port}'; env=dict(os.environ,API_TOKEN=admin,HOST='127.0.0.1',PORT=str(port))
proc=None

def start():
 global proc
 proc=subprocess.Popen(['node','--max-old-space-size=128',str(base/'backend/server.mjs')],env=env,stdout=subprocess.DEVNULL)
 for i in range(80):
  try: request('/api/status',admin);return
  except (OSError,AssertionError):
   if proc.poll() is not None:raise RuntimeError('Testserver beendet')
   time.sleep(.15)
 raise RuntimeError('Testserver nicht erreichbar')
def stop():
 global proc
 if proc and proc.poll() is None:proc.terminate();proc.wait(timeout=10)

def request(p,token=None,method='GET',data=None,expect=200,raw=False,extra=None):
 h=dict(extra or {}); b=None
 if token:h['Authorization']='Bearer '+token
 if data is not None:h['Content-Type']='application/json';b=json.dumps(data).encode()
 req=urllib.request.Request(url+p,data=b,headers=h,method=method)
 try:
  with urllib.request.urlopen(req,timeout=80) as r:status=r.status;out=r.read()
 except urllib.error.HTTPError as e:status=e.code;out=e.read()
 assert status==expect,(method,p,status,expect,out[:400])
 return out if raw else json.loads(out)

def post(p,k,d=None,expect=200):return request(p,k,'POST',d,expect)

def main():
 start(); assert request('/api/status',admin)['version']=='0.2.4';request('/api/status',expect=401)
 assert request('/api/me',admin)['workspace']['id']=='privat'
 for p in ['/','/studio.js','/studio.css']:
  assert request(p,raw=True)
 wa=post('/api/admin/workspaces',admin,{'name':'Lehrkraft A','limitMiB':16},201);wb=post('/api/admin/workspaces',admin,{'name':'Lehrkraft B'},201)
 def key(w,name):return post('/api/admin/keys',admin,{'name':name,'workspace':w['id']},201)
 ka=key(wa,'A');kb=key(wb,'B');kc=key(wa,'Agent A');a,b,c=[x['token'] for x in [ka,kb,kc]]
 # New font and administrator update endpoints.
 assert request('/api/admin/update/status',admin)['current']=='0.2.4'
 request('/api/admin/update/status',a,expect=403)
 request('/api/admin/update/check',a,expect=403)
 request('/api/admin/update',a,'POST',{},403)
 request('/api/admin/update',admin,'POST',{'sha':'wrong'},400)
 request('/api/status',a,expect=403,extra={'X-Forwarded-Prefix':'/typst'})
 request('/api/status',admin,extra={'X-Forwarded-Prefix':'/typst'})
 font=pathlib.Path(subprocess.check_output(['fc-match','-f','%{file}','Liberation Sans']).decode())
 raw=base64.b64encode(font.read_bytes()).decode(); name='studio-test.'+font.suffix.lstrip('.')
 payload={'scope':'personal','name':name,'base64':raw}
 assert post('/api/font-files',a,payload,201)['faces']
 assert request('/api/font-files',a)['files'][0]['name']==name
 assert request('/api/font-files',b)['files']==[]
 assert request('/api/me',a)['usedBytes']>=font.stat().st_size
 post('/api/font-files',b,{**payload,'scope':'global'},403)
 post('/api/font-files',a,{**payload,'name':'../x.ttf'},400)
 post('/api/font-files',a,{**payload,'name':'bad.ttf','base64':base64.b64encode(b'not a font file').decode()},400)
 request('/api/font-files',b,'DELETE',{'scope':'personal','name':name},404)
 assert post('/api/font-files',admin,{**payload,'scope':'global'},201)['faces']
 assert any(f['scope']=='global' for f in request('/api/font-files',b)['files'])
 request('/api/font-files',b,'DELETE',{'scope':'global','name':name},403)
 if not mock:
  assert request('/api/fonts',a)['fonts']
  assert request('/api/font-sample?font=Liberation%20Sans&text=Test%20%23%5B%5D',a,raw=True).startswith(b'\x89PNG')
 request('/api/font-files',a,'DELETE',{'scope':'personal','name':name})
 request('/api/font-files',admin,'DELETE',{'scope':'global','name':name})
 assert request('/api/me',a)['role']=='user'; request('/api/admin/access',a,expect=403);request('/api/admin/keys',b,'POST',{},403)
 assert request('/api/projects',a)['projects']==[]
 for k in [admin,a,b]:post('/api/projects',k,{'id':'gleich'},201)
 post('/api/projects',a,{'id':'nur-a'},201)
 P='/api/projects/gleich';Q='/api/projects/nur-a'
 for k in [admin,b]:
  for endpoint in ['/tree','/file?path=main.typ','/file?path=main.typ&raw=1','/pdf','/preview','/zip']:request(Q+endpoint,k,expect=404)
  request(Q,k,'DELETE',expect=404);post(Q+'/compile',k,expect=404)
 assert {x['id'] for x in request('/api/projects',c)['projects']}=={'gleich','nur-a'}
 assert [x['id'] for x in request('/api/projects',b)['projects']]==['gleich']
 post(P+'/folder',a,{'path':'kapitel'});post(P+'/file',a,{'path':'layout.typ','source':'#let titel = [Import erfolgreich]'});post(P+'/file',a,{'path':'kapitel/teil.typ','source':'= Include erfolgreich'})
 source='#import "layout.typ": titel\n#titel\n#include "kapitel/teil.typ"'
 request(P+'/file',a,'PUT',{'path':'main.typ','source':source});assert request(P+'/file?path=main.typ',c)['source']==source;assert request(P+'/file?path=main.typ',b)['source']!=source
 request(P+'/file?path=../main.typ',a,expect=400);request(P+'/pdf',b,expect=404);request('/api/status',b)
 post(P+'/compile',a);pdf=request(P+'/pdf',a,raw=True);assert pdf.startswith(b'%PDF-');png=request(P+'/preview',a,raw=True);assert png.startswith(b'\x89PNG\r\n\x1a\n');request(P+'/pdf',b,expect=404)
 if not mock:
  f=base/'cache'/'test.pdf';f.write_bytes(pdf);text=subprocess.check_output(['pdftotext',str(f),'-']).decode();assert 'Import erfolgreich' in text and 'Include erfolgreich' in text
 z=request(P+'/zip',a,raw=True);assert 'kapitel/teil.typ' in zipfile.ZipFile(io.BytesIO(z)).namelist();post('/api/projects',a,{'id':'zipkopie','zip':base64.b64encode(z).decode()},201)
 post('/api/projects/zipkopie/compile',a)
 # Test direct cross-project access with actual compiler and a planted symlink.
 if not mock:
  request(Q+'/file',a,'PUT',{'path':'main.typ','source':'#read("../gleich/main.typ")'});post(Q+'/compile',a,expect=422)
 symlink=base/'workspaces'/wa['id']/'projects'/'nur-a'/'link.typ';symlink.symlink_to(base/'workspaces'/wb['id']/'projects'/'gleich'/'main.typ')
 try:post(Q+'/compile',a,expect=400);request(Q+'/file?path=link.typ',a,expect=400);request(Q+'/zip',a,expect=400)
 finally:symlink.unlink()
 # Workspace quota includes generated PDFs; separate workspaces remain unaffected.
 payload=base64.b64encode(b'x'*(9*1024**2)).decode();post(Q+'/file',a,{'path':'big.bin','base64':payload});post(Q+'/file',a,{'path':'big2.bin','base64':payload},413);post(P+'/file',b,{'path':'big.bin','base64':payload})
 data=request('/api/admin/access',admin);assert all('hash' not in k and 'token' not in k for k in data['keys']);state=(base/'access'/'keys.json').read_text();assert a not in state and b not in state and c not in state
 u='/api/admin/keys/'+ka['key']['id'];request(u,admin,'PATCH',{'active':False});request('/api/status',a,expect=401);request('/api/status',c);request(u,admin,'PATCH',{'active':True});request('/api/status',a)
 new=post(u+'/rotate',admin)['token'];request('/api/status',a,expect=401);request('/api/status',new);request(u,admin,'DELETE');request('/api/status',new,expect=401);assert request(Q+'/tree',c)['id']=='nur-a'
 request('/api/admin/keys/bootstrap',admin,'DELETE',expect=403)
 expired=post('/api/admin/keys',admin,{'name':'expired','workspace':wa['id'],'expires':'2000-01-01T00:00:00.000Z'},400)
 stop();start();assert request('/api/me',c)['workspace']['id']==wa['id'];request('/api/status',new,expect=401);assert request(P+'/file?path=main.typ',c)['source']==source
 print('OK: Authentifizierung, Arbeitsbereichstrennung, gleiche Projekt-IDs, Include/Import, PDF/PNG, ZIP, Links, Quota, Key-Sperre/Rotation/Löschung, Neustart.')
try:main()
finally:stop()
TYPST_STUDIO_024_FILE_8_END
cat > "$TMP/deployment/deploy-update.py" <<'TYPST_STUDIO_024_FILE_9_END'
#!/usr/bin/env python3
"""Root-owned deployment helper. Never execute scripts downloaded from GitHub as root."""
import os, sys, json, pathlib, re, subprocess, tempfile, shutil, stat, time, urllib.request
BASE=pathlib.Path('/mnt/HC_Volume_107558752/typst')
DIR=BASE/'update'; REQ=DIR/'inbox/request.json'; STATUS=DIR/'status.json'; SERVICE='typst-studio.service'
REPO='https://github.com/edudocck/typststudio.git'; RAW='https://raw.githubusercontent.com/edudocck/typststudio/'
FILES=['backend/server.mjs','backend/access.mjs','backend/fonts.mjs','backend/update.mjs','backend/ziptool.py','frontend/index.html','frontend/studio.js','frontend/studio.css','VERSION']
ENV={'PATH':'/usr/bin:/bin','HOME':'/root','LANG':'C.UTF-8','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null','GIT_TERMINAL_PROMPT':'0'}
def run(args,**kw): return subprocess.run(args,check=True,env=ENV,timeout=kw.pop('timeout',60),**kw)
def status(state,msg):
    fd,p=tempfile.mkstemp(prefix='.status-',dir=DIR)
    with os.fdopen(fd,'w') as f: json.dump({'state':state,'message':msg},f)
    os.chmod(p,0o644);os.replace(p,STATUS)
def version(s):
    if not re.fullmatch(r'\d{1,4}\.\d{1,4}\.\d{1,4}(?:\.\d{1,4})?',s): raise ValueError('Ungültige Versionsnummer')
    return tuple(map(int,(s+'.0').split('.')[:4]))
def request():
    fd=os.open(REQ,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(fd)
        if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_size>1024: raise ValueError('Ungültiger Updateauftrag')
        with os.fdopen(fd,'rb') as f: fd=-1; d=json.loads(f.read(1025))
    finally:
        if fd!=-1: os.close(fd)
        REQ.unlink(missing_ok=True)
    return d
def api_check(expected):
    token=next(l.split('=',1)[1] for l in (BASE/'config/server.env').read_text().splitlines() if l.startswith('API_TOKEN='))
    for _ in range(20):
        try:
            with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8095/api/status',headers={'Authorization':'Bearer '+token}),timeout=3) as r:
                if json.load(r)['version']==expected: return
        except Exception: pass
        time.sleep(1)
    raise RuntimeError('API-Funktionstest fehlgeschlagen')
def deploy():
    if not os.path.ismount(BASE.parent): raise RuntimeError('Hetzner-Volume fehlt')
    if not REQ.exists() and not REQ.is_symlink(): return
    d=request();sha=d['sha'];v=d['version'];old=(BASE/'VERSION').read_text().strip()
    if not re.fullmatch(r'[a-f0-9]{40}',sha) or version(v)<=version(old): raise ValueError('Kein zulässiges neueres Update')
    status('running','Prüfe GitHub-Commit '+sha)
    remote=run(['/usr/bin/git','ls-remote','--exit-code',REPO,'refs/heads/main'],capture_output=True,text=True).stdout.split()[0]
    if sha!=remote: raise RuntimeError('main hat sich geändert. Erneut auf Updates prüfen.')
    if shutil.disk_usage(BASE).free<320*1024**2: raise RuntimeError('Zu wenig freier Speicher')
    # root-owned staging, fixed file list and exact SHA; no shell, no remote root scripts.
    with tempfile.TemporaryDirectory(prefix='studio-update-',dir=DIR) as tmp:
        stage=pathlib.Path(tmp);stage.chmod(0o755)
        for f in FILES:
            dest=stage/f;dest.parent.mkdir(parents=True,exist_ok=True);dest.parent.chmod(0o755)
            run(['/usr/bin/curl','-fsS','--proto','=https','--max-time','25','--max-filesize','2097152','-o',str(dest),RAW+sha+'/'+f])
            if not dest.is_file() or dest.stat().st_size>2097152: raise RuntimeError('Ungültige Programmdatei '+f)
            dest.chmod(0o644)
        if (stage/'VERSION').read_text().strip()!=v: raise ValueError('VERSION stimmt nicht überein')
        for f in FILES:
            if f.endswith(('.mjs','.js')): run(['/usr/sbin/runuser','-u','typst','--','/usr/bin/node','--check',str(stage/f)])
        # No Python bytecode written by root from fetched source.
        run(['/usr/sbin/runuser','-u','typst','--','/usr/bin/python3','-c','import ast,sys; ast.parse(open(sys.argv[1]).read())',str(stage/'backend/ziptool.py')])
        backup=DIR/'previous'; newbackup=DIR/'backup-new';shutil.rmtree(newbackup,ignore_errors=True);newbackup.mkdir(mode=0o700)
        for f in FILES:
            dest=newbackup/f;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(BASE/f,dest)
        shutil.rmtree(backup,ignore_errors=True);newbackup.rename(backup)
        run(['/usr/bin/systemctl','stop',SERVICE]);
        try:
            for f in FILES:
                dest=BASE/f; temp=dest.with_name(dest.name+'.new');shutil.copyfile(stage/f,temp);os.chmod(temp,0o644);os.replace(temp,dest)
            run(['/usr/bin/systemctl','start',SERVICE]);api_check(v)
        except Exception:
            run(['/usr/bin/systemctl','stop',SERVICE]);
            for f in FILES: shutil.copy2(backup/f,BASE/f)
            run(['/usr/bin/systemctl','start',SERVICE]);api_check(old);raise
    status('success','Version '+v+' installiert · '+sha)
if __name__=='__main__':
    try: deploy()
    except Exception as e:
        try: REQ.unlink(missing_ok=True);status('failed',str(e)[:500])
        except Exception: pass
        print(str(e),file=sys.stderr);sys.exit(1)
TYPST_STUDIO_024_FILE_9_END
cat > "$TMP/VERSION" <<'TYPST_STUDIO_024_FILE_10_END'
0.2.4
TYPST_STUDIO_024_FILE_10_END
cat > "$TMP/README.md" <<'TYPST_STUDIO_024_FILE_11_END'
# Typst Studio 0.2.4

Self-hosted Typst editor and REST API. Native Node.js service, local Typst compiler, Monaco editor. No Docker or database required. The source is intentionally separated from user data.

## Layout

- `backend/`: HTTP API, access control, fonts, update requests, ZIP handling
- `frontend/`: editor, administration and UI; Monaco 0.52.2 is supplied by the existing installation
- `tests/`: API regression tests (real Typst on server)
- `deployment/deploy-update.py`: privileged deployment helper, installed manually by the 0.2.4 bootstrap; it is not downloaded/executed as root by the GUI updater.
- `VERSION`: release version, must match the backend `VERSION` constant and frontend version strings.

## Releases and updates

The administration page checks the `main` branch of `https://github.com/edudocck/typststudio`. Only a numerically newer version can be requested, and the request pins the exact commit. The root-owned helper fetches a fixed allowlist of source files over HTTPS, validates syntax, backs up the current program files, restarts Typst Studio and checks the API. On failure it restores the prior program version. It does not execute remotely supplied installers as root. The helper, systemd units, dependencies, engine upgrades and changes to the deployment file list require a manual reviewed installation. GitHub repository writers are trusted to provide executable application code (runs as the restricted service account). Protect the main branch and use strong account authentication.

The 0.2.4 installer upgrades existing version 0.2.3. It does not enable public access or change Apache. Use the SSH tunnel for the first test. When Apache forwards `/typst/` with `X-Forwarded-Prefix: /typst`, only the existing main administrator key is accepted. A URL subpath shares the origin with OpenClaw and is NOT an isolation boundary. Do not expose it to untrusted users; use a separate HTTPS origin for multiuser access. A proper browser and deployment test is needed before external use.

Never commit credentials (`server.env`, API key hashes, tokens, private keys), workspaces, project files, backups, user fonts or generated PDFs. No user data is included in this repository package. Monaco and Typst are third-party dependencies distributed separately.
TYPST_STUDIO_024_FILE_11_END
cat > "$TMP/.gitignore" <<'TYPST_STUDIO_024_FILE_12_END'
*.env
*.pem
*.key
keys.json
config/
access/
workspaces/
projects/
documents/
output/
cache/
fonts/
personal-fonts/
update/
__pycache__/
*.pyc
node_modules/
frontend/monaco/
TYPST_STUDIO_024_FILE_12_END
for f in "$TMP"/backend/*.mjs "$TMP/frontend/studio.js"; do node --check "$f"; done
python3 -m py_compile "$TMP/backend/ziptool.py" "$TMP/tests/test.py" "$TMP/deployment/deploy-update.py"
echo '=== Vorabtest mit echtem Typst und Schriftdatei (isoliert) ==='
STAGE=$(mktemp -d "$BASE/cache/.studio024-test.XXXXXX")
mkdir -p "$STAGE"/{backend,frontend,bin,access,projects,output,workspaces,cache,templates,fonts,personal-fonts,update/inbox}
cp "$TMP"/backend/*.{mjs,py} "$STAGE/backend/"
cp "$TMP/frontend/"{index.html,studio.js,studio.css} "$STAGE/frontend/"
cp "$TMP/tests/test.py" "$STAGE/test.py"
ln -s "$BASE/bin/typst" "$STAGE/bin/typst"
chown -R typst:typst "$STAGE"; chmod 750 "$STAGE"
runuser -u typst -- python3 "$STAGE/test.py" "$STAGE"
rm -rf -- "$STAGE"; STAGE=''
echo '=== Sicherung der Programmdateien ==='
install -d -m 700 -o root -g root "$BACKUP" "$BACKUP/backend" "$BACKUP/frontend"
cp -a "$BASE/backend/"{server.mjs,access.mjs,ziptool.py} "$BACKUP/backend/"
cp -a "$BASE/frontend/"{index.html,studio.js,studio.css} "$BACKUP/frontend/"
api "$URL/api/projects" > "$TMP/old-projects.json"
changed=1; systemctl stop "$SERVICE"
install -d -m 750 -o typst -g typst "$BASE/personal-fonts" "$BASE/fonts"
install -d -m 755 -o root -g root "$BASE/update"
install -d -m 750 -o typst -g typst "$BASE/update/inbox"
install -m 644 -o root -g root "$TMP"/backend/*.{mjs,py} "$BASE/backend/"
install -m 644 -o root -g root "$TMP/frontend/"{index.html,studio.js,studio.css} "$BASE/frontend/"
install -m 644 -o root -g root "$TMP/VERSION" "$BASE/VERSION"
install -d -m 755 -o root -g root /usr/local/lib/typst-studio /etc/systemd/system/typst-studio.service.d
install -m 755 -o root -g root "$TMP/deployment/deploy-update.py" "$UP"
cat > "$DROP" <<'UNIT'
[Service]
ReadWritePaths=/mnt/HC_Volume_107558752/typst/fonts
ReadWritePaths=/mnt/HC_Volume_107558752/typst/personal-fonts
ReadWritePaths=/mnt/HC_Volume_107558752/typst/update/inbox
UNIT
cat > "$UPUNIT" <<'UNIT'
[Unit]
Description=Typst Studio fixed-source GitHub updater
RequiresMountsFor=/mnt/HC_Volume_107558752/typst
[Service]
Type=oneshot
User=root
ExecStart=/usr/bin/python3 /usr/local/lib/typst-studio/deploy-update.py
TimeoutStartSec=480
UMask=0027
PrivateTmp=true
NoNewPrivileges=true
UNIT
cat > "$PATHUNIT" <<'UNIT'
[Unit]
Description=Watch Typst Studio administrator update requests
RequiresMountsFor=/mnt/HC_Volume_107558752/typst
[Path]
PathExists=/mnt/HC_Volume_107558752/typst/update/inbox/request.json
Unit=typst-studio-update.service
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload; systemctl start "$SERVICE"
for i in {1..20}; do if api "$URL/api/status" > "$TMP/status.json" 2>/dev/null; then break; fi; sleep 1; done
api "$URL/api/me" > "$TMP/me.json"; api "$URL/api/projects" > "$TMP/new-projects.json"
api "$URL/api/admin/update/status" > "$TMP/update.json"
api "$URL/api/font-files" > "$TMP/fonts.json"
python3 - "$TMP" <<'PY'
import json,sys,pathlib
p=pathlib.Path(sys.argv[1]); read=lambda x:json.loads((p/x).read_text()); assert read('status.json')['version']=='0.2.4'; assert read('me.json')['role']=='admin'; assert read('new-projects.json')==read('old-projects.json'); assert read('update.json')['current']=='0.2.4'; print('OK: Hauptzugang, bisherige Projekte, Schriftarten und Update-API.')
PY
for f in / /studio.js /studio.css /monaco/vs/loader.js; do curl -fsS --max-time 15 "$URL$f" -o /dev/null; done
[[ $(curl -sS -o /dev/null -w '%{http_code}' "$URL/api/status") == 401 ]]
systemctl enable --now typst-studio-update.path
systemctl is-active "$SERVICE" typst-studio-update.path
changed=0
echo '=== FERTIG: Typst Studio 0.2.4 ==='
echo "Backup: $BACKUP"
echo 'Anmeldung unverändert mit bisherigem API-Key. Browser mit Strg+F5 aktualisieren.'
echo 'Apache bleibt unverändert. /typst/ bleibt zunächst gesperrt.'
echo 'GitHub-Updateprüfung erst nach Veröffentlichung des vollständigen Quellcodes auf main.'
