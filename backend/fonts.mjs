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

 const infoFile=path.join(global,'.font-info.json');
 let generation=0, cache=new Map();
 async function info(){try{const d=JSON.parse(await fs.readFile(infoFile,'utf8'));return {files:d.files||{},categories:d.categories||{}};}catch(e){if(e.code==='ENOENT')return {files:{},categories:{}};throw e;}}
 async function writeInfo(d){const temp=path.join(global,'.info-'+crypto.randomUUID());try{await fs.writeFile(temp,JSON.stringify(d),{flag:'wx',mode:0o640});await fs.rename(temp,infoFile);}finally{await fs.rm(temp,{force:true});}}
 const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
 async function entries(){const result=[];for(const e of await fs.readdir(global,{withFileTypes:true})){if(!e.isFile()||!/^[^.].*\.(ttf|otf|ttc)$/i.test(e.name))continue;const file=path.join(global,e.name),st=await fs.lstat(file);if(st.nlink!==1)continue;result.push({name:e.name,file,bytes:st.size,hash:digest(await fs.readFile(file))});}return result;}
 function metaText(v,max){if(v===undefined)return '';if(typeof v!=='string'||v.length>max||/[\x00-\x1f\x7f]/.test(v))throw fail(400,'Ungültige Lizenz- oder Herkunftsangabe');return v.trim();}
 async function uploadGlobal(id,role,d,decode){
  await ensure(id);const license=metaText(d.license,300),source=metaText(d.source,500),name=d.name,file=target(id,'admin','global',name),bytes=decode(d.base64),hash=digest(bytes);
  const items=await entries(),duplicate=items.find(x=>x.hash===hash);
  if(duplicate)return {name:duplicate.name,scope:'global',duplicate:true,faces:await scan(duplicate.file)};
  if(await fs.lstat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;}))throw fail(409,'Schriftdateiname existiert bereits. Bitte anderen Namen verwenden.');
  const result=await upload(id,'admin',{...d,scope:'global'},decode);
  try{const data=await info();data.files[name]={license,source,uploaded:new Date().toISOString()};await writeInfo(data);}catch(e){await fs.rm(file,{force:true});throw e;}
  generation++;cache.clear();return result;
 }
 async function removeGlobal(id,role,d){if(role!=='admin')throw fail(403,'Nur Administrator darf Schriftdateien löschen');const result=await remove(id,role,d);if(d.scope==='global'){const data=await info();delete data.files[d.name];await writeInfo(data);}generation++;cache.clear();return result;}
 async function listGlobal(id){const data=await info(),items=await list(id);return items.map(x=>({...x,license:x.scope==='global'?data.files[x.name]?.license||'':'',source:x.scope==='global'?data.files[x.name]?.source||'':''}));}
 async function migrate(id,role){
  if(role!=='admin')throw fail(403,'Nur Administrator');
  const dirs=[personal('privat')];for(const e of await fs.readdir(path.join(BASE,'workspaces'),{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;}))if(e.isDirectory()&&/^[a-f0-9-]{36}$/.test(e.name))dirs.push(path.join(BASE,'workspaces',e.name,'fonts'));
  const report={copied:[],duplicates:[],skipped:[]};
  for(const dir of dirs)for(const e of await fs.readdir(dir,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){
   if(!e.isFile()||!/^.+\.(ttf|otf|ttc)$/i.test(e.name))continue;
   try{const src=path.join(dir,e.name),st=await fs.lstat(src);if(st.nlink!==1||st.size>16*1024**2)throw Error('Ungültige Datei');const bytes=await fs.readFile(src),hash=digest(bytes),items=await entries();
    const dup=items.find(x=>x.hash===hash);if(dup){report.duplicates.push(e.name);continue;}
    let name=e.name;if(items.some(x=>x.name===name)){const ext=path.extname(name);name=path.basename(name,ext).slice(0,85)+'-'+hash.slice(0,10)+ext;}
    await uploadGlobal(id,'admin',{name,base64:bytes.toString('base64'),source:'Übernahme aus bisheriger persönlicher Bibliothek'},s=>Buffer.from(s,'base64'));report.copied.push(name);
   }catch(e2){report.skipped.push({name:e.name,error:e2.message});}
  }
  return report;
 }
 function category(f,spacing=''){if(/mono|courier|code|console|math|symbol|emoji|dingbat|script|handwriting|cursive|display|icons|music|blackletter/i.test(f)||/\b(90|100|110)\b/.test(spacing))return 'other';if(/sans|arial|helvetica|calibri|carlito|verdana|tahoma|roboto|inter|montserrat|aptos|ubuntu|futura|lato/i.test(f))return 'sans';if(/serif|times|georgia|garamond|baskerville|palatino|cambria|libertinus serif|bookman|bodoni|minion|new computer modern|roman|charter|didot/i.test(f))return 'serif';return 'other';}
 async function catalog(id){
  const cached=cache.get(id);if(cached&&Date.now()-cached.at<300000&&cached.generation===generation)return cached.data;
  await ensure(id);const data=await info(),{stdout}=await run(path.join(BASE,'bin/typst'),['fonts',...args(id)]),names=[...new Set(stdout.trim().split('\n').filter(Boolean))].sort((a,b)=>a.localeCompare(b,'de'));
  const spaces=new Map();try{const {stdout}=await run('/usr/bin/fc-list',['--format','%{family}\t%{spacing}\n']);for(const line of stdout.split('\n')){const [fam,spacing]=line.split('\t');for(const name of (fam||'').split(','))spaces.set(name.trim(),spacing||'');}}catch{}
  const result=names.map(name=>({name,category:Object.hasOwn(data.categories,name)?data.categories[name]:category(name,spaces.get(name)||'')}));
  if(cache.size>=50)cache.clear();cache.set(id,{at:Date.now(),generation,data:result});return result;
 }
 async function setCategory(id,role,d){if(role!=='admin')throw fail(403,'Nur Administrator');const name=metaText(d.name,200);if(!['serif','sans','other','auto'].includes(d.category)||!(await catalog(id)).some(x=>x.name===name)||['__proto__','constructor','prototype'].includes(name))throw fail(400,'Ungültige Schrift oder Kategorie');const data=await info();if(d.category==='auto')delete data.categories[name];else data.categories[name]=d.category;await writeInfo(data);generation++;cache.clear();return {ok:true};}
 async function fingerprint(id){const result=[];for(const dir of [global,personal(id)])for(const e of await fs.readdir(dir,{withFileTypes:true}))if(e.isFile()&&/\.(ttf|otf|ttc)$/i.test(e.name)){const st=await fs.stat(path.join(dir,e.name));result.push(dir+'/'+e.name+':'+st.size+':'+st.mtimeMs);}return digest(result.sort().join('\n'));}
 return {args,ensure,list:listGlobal,upload:uploadGlobal,remove:removeGlobal,catalog,setCategory,migrate,fingerprint};

}
