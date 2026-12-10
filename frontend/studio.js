'use strict';
const PREFIX=location.pathname.startsWith('/typst/')?'/typst':'';
const $=id=>document.getElementById(id);let token='',cookieLogin=false,project='',selected='',tree=[],main=null,tabs=new Map(),current='',editor=null,ready=false,active=false,timer=null,pdfUrl=null,fontNames=[],collapsed=new Set(),ignore=false,pending=false;
const textFile=p=>/\.(typ|txt|md|csv|json|xml|bib|svg|ya?ml|toml)$/i.test(p),base=()=>'/api/projects/'+encodeURIComponent(project),dirty=()=>[...tabs.values()].some(t=>t.value!==t.saved);
const setting=(k,v)=>{try{if(v===undefined)return localStorage.getItem('typst-'+k);localStorage.setItem('typst-'+k,v);}catch{}};
function status(s,error=false){$('status').textContent=s;$('status').classList.toggle('error',error);}
function diag(s=''){$('diagnostics').hidden=!s;$('diagnostics').open=!!s;$('messages').textContent=s;renderDiagnostics(s);}
async function request(url,method='GET',data){const r=await fetch(PREFIX+url,{method,headers:{...(cookieLogin||!token?{}:{Authorization:'Bearer '+token}),...(data!==undefined?{'Content-Type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});if(!r.ok){let msg;try{msg=(await r.json()).error;}catch{}throw Object.assign(Error(r.status===401?'Nicht autorisiert (HTTP 401). Bitte neu anmelden.':(msg||'HTTP '+r.status)),{status:r.status});}return r;}
async function api(...args){return (await request(...args)).json();}
const pdfInspect={epoch:0,page:1,pages:0,revision:'',url:null,interactive:true,sourceRevision:-1,font:'',family:'',selection:'',runs:[],sourceFiles:null};
let editorRevision037=0;
let editingDuringTask=false;
let historyUI041={undo:[],redo:[]},fallbackUndoApplying041=false,fontCatalog041=[],fontPickerEpoch041=0,fontPickerCallback041=null,fontPickerCurrent041='',fontLimit041=60,fontObserver041=null,fontQueue041=[],fontWorking041=false,fontUrls041=new Set();
async function task(fn){if(active)return;let failed=false;editingDuringTask=fn===compile||fn===saveAll;active=true;clearTimeout(timer);controls();try{await fn();}catch(e){failed=true;pending=false;status(e.message,true);}finally{active=false;editingDuringTask=false;controls();if(!failed&&(pending||($('autoSave').checked&&dirty())))schedule();}}
function controls(){if(active&&fileMenuState051)closeFileMenu051();$('adminOpen').disabled=active||!(token||cookieLogin);$('designOpen').disabled=active||!project;$('libraryOpen').disabled=active||!(token||cookieLogin);$('mediaOpen').disabled=active||!project;$('stylesOpen').disabled=active||!project;$('studioMode').disabled=active||!main;$('mdConvert').disabled=active||!markdownFile(current);const has=!!project,doc=!!current;for(const id of ['save','compile','renameProject','deleteProject','zipExport','newFile','newFolder','upload','refresh','mainFile'])$(id).disabled=active||!has;for(const id of ['move','copy','deleteFile','fileActions051'])$(id).disabled=active||!has||!selected;for(const id of ['newProject','zipImport','projects','logout','loadFonts','loadTemplates'])$(id).disabled=active||!(token||cookieLogin);for(const id of ['downloadSource'])$(id).disabled=active||!doc;$('downloadPdf').disabled=active||!has||!main;$('full').disabled=!pdfUrl;$('compile').disabled=active||!main;$('fallback').disabled=!doc||(active&&!editingDuringTask);editor?.updateOptions({readOnly:!doc||(active&&!editingDuringTask)});controls026();controls041();}
function setPreview(blob){resetPDF037();if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=blob?URL.createObjectURL(blob):null;$('pdfFrame').hidden=!pdfUrl;$('emptyPreview').hidden=!!pdfUrl;if(pdfUrl)$('pdfFrame').src=pdfUrl;else $('pdfFrame').removeAttribute('src');$('previewState').textContent=pdfUrl?'Aktuell':'Keine Vorschau';$('pdfInspectOpen').hidden=!pdfUrl;if(markdownFile(current))refreshMarkdown();controls();}
function stale(){if(pdfUrl)$('previewState').textContent='Älterer Stand';}
function schedule(){clearTimeout(timer);pending=$('auto').checked&&!!project&&!!main;if(active)return;if(pending)timer=setTimeout(()=>{pending=false;void task(compile);},1000);else if($('autoSave').checked&&project&&dirty())timer=setTimeout(()=>void task(saveAll),1600);}
function change(value){if(ignore||!current)return;const t=tabs.get(current);if(!editor&&!fallbackUndoApplying041&&t.value!==value){t.textUndo041??=[];t.textRedo041=[];t.textUndo041.push(t.value);while(t.textUndo041.length>80||t.textUndo041.reduce((n,x)=>n+x.length,0)>1000000)t.textUndo041.shift();}editorRevision037++;t.value=value;stale();renderTabs();position();refreshOutline();if(markdownFile(current))refreshMarkdown();controls041();schedule();}
function position(){let pos=editor?.getPosition();if(!pos){let a=$('fallback').value.slice(0,$('fallback').selectionStart).split('\n');pos={lineNumber:a.length,column:a.at(-1).length+1};}$('position').textContent=current?`Zeile ${pos.lineNumber} · Spalte ${pos.column}`:'Kein Dokument';}
function showEditor(){ignore=true;const t=tabs.get(current);if(editor){if(t&&!t.model){t.model=monaco.editor.createModel(t.value,current.endsWith('.typ')?'typst':markdownFile(current)?'markdown':/\.json$/i.test(current)?'json':/\.xml$|\.svg$/i.test(current)?'xml':/\.ya?ml$/i.test(current)?'yaml':'plaintext',monaco.Uri.parse('inmemory://studio/'+encodeURIComponent(project)+'/'+current.split('/').map(encodeURIComponent).join('/')));t.model.onDidChangeContent(()=>{if(current&&tabs.get(current)===t)change(t.model.getValue());});}editor.setModel(t?.model||null);if(t?.view)editor.restoreViewState(t.view);}else $('fallback').value=t?.value||'';ignore=false;position();controls();applyDiagnosticMarkers();refreshOutline();refreshMarkdown();}
function selectTab(p){if(current&&editor&&tabs.has(current))tabs.get(current).view=editor.saveViewState();current=p;selected=p;showEditor();renderTabs();renderTree();}
function renderTabs(){const root=$('tabs');root.replaceChildren();for(const [p,t] of tabs){const item=document.createElement('div');item.className='tab'+(current===p?' active':'');const b=document.createElement('button');b.textContent=p.split('/').at(-1)+(t.value!==t.saved?' •':'');b.title=p;b.onclick=()=>{if(!active)selectTab(p);};const c=document.createElement('button');c.className='close';c.textContent='×';c.title='Tab schließen';c.onclick=()=>{if(active)return;if(t.value!==t.saved&&!confirm('Ungespeicherte Änderung verwerfen?'))return;closeTab(p);};item.append(b,c);root.append(item);}}
function closeTab(p){const t=tabs.get(p);if(!t)return;if(current===p){editor?.setModel(null);current='';}t.model?.dispose();tabs.delete(p);if(!current)current=[...tabs.keys()].at(-1)||'';showEditor();renderTabs();renderTree();}
function closeAll(){editor?.setModel(null);for(const t of tabs.values())t.model?.dispose();tabs.clear();current='';selected='';showEditor();renderTabs();}
async function openFile(p){selected=p;if(!textFile(p)){renderTree();controls();return;}if(!tabs.has(p)){const r=await api(base()+'/file?path='+encodeURIComponent(p));tabs.set(p,{value:r.source,saved:r.source});}selectTab(p);}
function renderTree(){closeFileMenu051();const el=$('tree');el.replaceChildren();for(const e of tree){if(['stile.json','design.json'].includes(e.path))continue;const parts=e.path.split('/');if(parts.slice(0,-1).some((_,i)=>collapsed.has(parts.slice(0,i+1).join('/'))))continue;const b=document.createElement('button');b.className='treeitem'+(selected===e.path?' active':'');b.type='button';b.dataset.path=e.path;b.setAttribute('role','treeitem');b.setAttribute('aria-selected',String(selected===e.path));b.setAttribute('aria-level',String(parts.length));b.setAttribute('aria-haspopup','menu');if(e.type==='folder')b.setAttribute('aria-expanded',String(!collapsed.has(e.path)));b.style.paddingLeft=(5+14*(parts.length-1))+'px';b.title=e.path;const icon=document.createElement('span');icon.textContent=e.type==='folder'?(collapsed.has(e.path)?'▸ 📁':'▾ 📂'):(textFile(e.path)?'▤':'◈');const name=document.createElement('span');name.className='filename';name.textContent=parts.at(-1);b.append(icon,name);if(e.path===main){const mark=document.createElement('span');mark.className='mainmark';mark.textContent='MAIN';b.append(mark);}b.onclick=()=>void task(async()=>{selected=e.path;if(e.type==='folder'){if(collapsed.has(e.path))collapsed.delete(e.path);else collapsed.add(e.path);renderTree();}else await openFile(e.path);});b.oncontextmenu=ev=>{ev.preventDefault();openFileMenu051(e.path,b,ev.clientX,ev.clientY);};b.onkeydown=ev=>{if(ev.key==='ContextMenu'||ev.shiftKey&&ev.key==='F10'){ev.preventDefault();const rect=b.getBoundingClientRect();openFileMenu051(e.path,b,rect.left,rect.bottom);}else if(ev.key==='F2'||ev.key==='Delete'){ev.preventDefault();runFileAction051(e.path,ev.key==='F2'?'rename':'delete');}};el.append(b);}controls();}
async function refresh(){if(!project)return;const d=await api(base()+'/tree');tree=d.files;main=d.main;const s=$('mainFile');s.replaceChildren();for(const f of tree.filter(e=>e.type==='file'&&e.path.endsWith('.typ')&&!['stile.typ','layout.typ','variablen.typ'].includes(e.path))){const o=new Option(f.path,f.path);s.add(o);}if(main)s.value=main;renderTree();await refreshHistory041();}
async function loadProjects(){const list=(await api('/api/projects')).projects;$('projects').replaceChildren(new Option('Projekt auswählen',''));for(const p of list)$('projects').add(new Option(p.id,p.id));$('projects').value=project;return list;}
async function saveAll(){if(!project)return;let n=0;for(const [p,t] of tabs){if(t.value===t.saved)continue;const v=t.value;await api(base()+'/file','PUT',{path:p,source:v});t.saved=v;n++;}if(n)stale();renderTabs();status(n?`${n} Datei(en) gespeichert`:'Alles gespeichert');}
async function leave(){if(!dirty())return true;if(confirm('Ungespeicherte Dateien speichern?')){await saveAll();return true;}return confirm('Ungespeicherte Änderungen verwerfen?');}
async function switchProject(id){if(id===project)return;if(!await leave()){$('projects').value=project;return;}pending=false;closeAll();$('studioMode').value='schueler';project=id;historyUI041={undo:[],redo:[]};tree=[];main=null;collapsed.clear();setPreview(null);diag();$('projects').value=id;if(id){await refresh();if(main)await openFile(main);try{setPreview(await (await request(base()+'/pdf?mode=schueler')).blob());}catch(e){if(e.status===401)throw e;if(e.status!==404){status('Projekt '+id+' geöffnet; Vorschau nicht verfügbar: '+e.message,true);return;}}}else{renderTree();$('mainFile').replaceChildren();}status(id?'Projekt '+id+' geöffnet':'Projekt auswählen');}
function markers(message){applyDiagnosticMarkers();}
async function compile(){pending=false;if(!project||!main)return;await saveAll();const revision=editorRevision037,clean=!dirty();status('Kompiliere '+main+' …');diag();markers('');try{const r=await api(base()+'/compile?mode='+encodeURIComponent($('studioMode').value),'POST');setPreview(await (await request(r.pdf)).blob());pdfInspect.sourceRevision=clean&&revision===editorRevision037&&!dirty()?revision:-1;if(pdfInspect.sourceRevision<0)stale();if(pdfInspect.interactive)await startPDF037();if(revision!==editorRevision037||dirty())stale();diag(r.warnings||'');markers(r.warnings||'');status(`Kompiliert · ${r.duration_ms} ms · ${r.main}`);}catch(e){stale();diag(e.message);markers(e.message);status('Kompilierung fehlgeschlagen',true);}}
function parent(){if(!selected)return '';const e=tree.find(e=>e.path===selected);return e?.type==='folder'?selected+'/':selected.includes('/')?selected.slice(0,selected.lastIndexOf('/')+1):'';}
function ask(s,d=''){return prompt(s,d)?.trim()||null;}
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),4000);}
function base64(file){return new Promise((resolve,reject)=>{if(file.size>16*1024*1024)return reject(Error('Datei größer als 16 MiB'));const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});}
$('loginForm').onsubmit=async e=>{
 e.preventDefault();if(active)return;active=true;const button=document.querySelector('#loginForm button');button.disabled=true;
 $('loginError').textContent='';cookieLogin=false;token=$('token').value.trim();
 try{
   const r=await api('/api/status');identity=await api('/api/me');const list=await loadProjects();
   $('connection').textContent=identity.workspace.name+' · '+identity.name+' · '+r.typst;$('adminOpen').hidden=identity.role!=='admin';$('accountOpen').hidden=!identity.account;$('fontScopeLabel').hidden=true;$('fontGlobal').checked=true;$('fontMigrate041').hidden=identity.role!=='admin';$('token').value='';$('login').hidden=true;$('studio').hidden=false;
   try{await switchProject(list[0]?.id||'');}catch(err){status('Projekt konnte nicht vollständig geöffnet werden: '+err.message,true);}
   editor?.layout();
 }catch(err){token='';identity=null;$('adminOpen').hidden=true;$('studio').hidden=true;$('login').hidden=false;$('connection').textContent='Nicht verbunden';$('loginError').textContent=err.message;}
 finally{active=false;button.disabled=false;controls();}
};
$('logout').onclick=()=>void task(async()=>{if(!await leave())return;if(cookieLogin)await api('/api/auth/logout','POST',{});cookieLogin=false;$('accountOpen').hidden=true;pending=false;closeAll();setPreview(null);project='';tree=[];main=null;token='';identity=null;chosenFont='';fontNames=[];fontEntries=[];fontCatalog041=[];historyUI041={undo:[],redo:[]};filterFonts();$('fontFiles').replaceChildren();const sample=$('fontSample');if(sample.src.startsWith('blob:'))URL.revokeObjectURL(sample.src);sample.removeAttribute('src');sample.hidden=true;updateCandidate=null;$('updateInstall').disabled=true;$('adminOpen').hidden=true;clearSecret();$('workspaceRows').replaceChildren();$('keyRows').replaceChildren();$('keyWorkspace').replaceChildren();$('adminError').textContent='';diag();$('studio').hidden=true;$('login').hidden=false;$('connection').textContent='Nicht verbunden';});
$('projects').onchange=()=>void task(()=>switchProject($('projects').value));$('refresh').onclick=()=>void task(async()=>{await loadProjects();await refresh();});
$('newProject').onclick=()=>void task(async()=>{const id=ask('Projektname (A–Z, Zahlen, - und _)','projekt-'+Date.now());if(!id||!await leave())return;await api('/api/projects','POST',{id});closeAll();await loadProjects();await switchProject(id);status('Projekt '+id+' angelegt und geöffnet');});
$('renameProject').onclick=()=>void task(async()=>{const id=ask('Neuer Projektname',project);if(!id||id===project)return;await saveAll();await api(base(),'PUT',{id});closeAll();project='';await loadProjects();await switchProject(id);});
$('deleteProject').onclick=()=>void task(async()=>{if(!confirm('Projekt '+project+' mit allen Dateien endgültig löschen?'))return;await api(base(),'DELETE');closeAll();project='';tree=[];main=null;setPreview(null);await loadProjects();renderTree();$('mainFile').replaceChildren();diag();});
$('newFile').onclick=()=>void task(async()=>{const p=ask('Dateipfad (Ordner muss existieren)',parent()+'kapitel.typ');if(!p)return;await api(base()+'/file','POST',{path:p,source:''});stale();await refresh();if(textFile(p))await openFile(p);schedule();});
$('newFolder').onclick=()=>void task(async()=>{const p=ask('Ordnerpfad',parent()+'kapitel');if(!p)return;await api(base()+'/folder','POST',{path:p});await refresh();});

// BEGIN FILE ACTIONS 051
const fileManaged051=new Set(['layout.typ','variablen.typ','stile.typ','design.json','stile.json','design-logo.png']);
function renamePath051(from,name){if(typeof name!=='string'||!name.trim()||name.trim().startsWith('.')||name.trim().length>120||/[\/\\:\x00-\x1f\x7f]/.test(name))throw Error('Ungültiger Dateiname (kein Pfad).');return from.slice(0,from.lastIndexOf('/')+1)+name.trim();}
function inFileTree051(candidate,root){return candidate===root||candidate.startsWith(root+'/');}
function fileTarget051(from,to,copy){if(typeof to!=='string'||!to||to.length>500||to.split('/').length>16||to.split('/').some(s=>!s||s.startsWith('.')||s.length>120||/[\\:\x00-\x1f\x7f]/.test(s)))throw Error('Ungültiger Zielpfad.');if(from===to)return false;if(inFileTree051(to,from))throw Error('Ziel liegt im Quellordner.');if(fileManaged051.has(to))throw Error('Reservierter Systemdateiname.');if(!copy&&from===main&&!to.endsWith('.typ'))throw Error('Die Hauptdatei muss eine .typ-Datei bleiben.');return true;}
var fileMenuState051=null;
function closeFileMenu051(restore=false){const state=fileMenuState051;fileMenuState051=null;$('fileMenu051').hidden=true;$('fileMenu051').replaceChildren();if(restore&&state){const row=[...$('tree').querySelectorAll('[data-path]')].find(x=>x.dataset.path===state.path);(row||$('fileActions051')).focus();}}
function openFileMenu051(path,anchor,x,y){
 if(active||!project||!tree.some(e=>e.path===path))return;
 closeFileMenu051();selected=path;for(const b of $('tree').querySelectorAll('[data-path]')){const on=b.dataset.path===path;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));}controls();
 const menu=$('fileMenu051');fileMenuState051={path,project};const title=document.createElement('span');title.className='file-menu-title051';title.textContent=path;menu.append(title);
 for(const [action,label] of [['rename','Umbenennen (F2)'],['copy','Duplizieren'],['move','Verschieben'],['delete','Löschen (Entf)']]){
  const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.textContent=label;b.dataset.action=action;
  if(action==='delete')b.className='danger051';if(fileManaged051.has(path)&&action!=='copy')b.disabled=true;
  b.onclick=()=>runFileAction051(path,action);menu.append(b);
 }
 if(fileManaged051.has(path)){const note=document.createElement('span');note.className='file-menu-title051';note.textContent='Verwaltete ESS-Datei – geschützt';menu.append(note);}
 menu.hidden=false;menu.style.left='0px';menu.style.top='0px';const rect=menu.getBoundingClientRect();menu.style.left=Math.max(4,Math.min(x,window.innerWidth-rect.width-4))+'px';menu.style.top=Math.max(4,Math.min(y,window.innerHeight-rect.height-4))+'px';menu.querySelector('button:not(:disabled)')?.focus();
}
function runFileAction051(path,action){
 const expected=project;closeFileMenu051();
 if(active||!expected)return;
 void task(async()=>{if(project!==expected||!tree.some(e=>e.path===path))return;selected=path;if(action==='delete')await deleteFile051(path);else await move(action==='copy',action==='rename',path);});
}
async function fileReferenceWarning051(path){
 try{const data=await api(base()+'/references?path='+encodeURIComponent(path));const unique=[...new Set((data.references||[]).map(r=>r.source+':'+r.line+' → '+r.target))];
 return unique.length?'\n\nWARNUNG: '+data.count+' statische Referenz(en):\n'+unique.slice(0,8).join('\n')+(unique.length>8||data.truncated?'\n…':'')+'\nImport-/Include- und Medienpfade anschließend prüfen.':'';
 }catch(e){return '\n\nReferenzprüfung nicht verfügbar: '+e.message+'\nDateiverweise bitte manuell prüfen.';}
}
async function move(copy=false,rename=false,from=selected){
 if(!from||!tree.some(e=>e.path===from))return;
 if(!copy&&fileManaged051.has(from))throw Error('Verwaltete ESS-Datei kann nicht umbenannt oder verschoben werden.');
 const folder=tree.find(e=>e.path===from)?.type==='folder',leaf=from.split('/').at(-1);
 const proposed=copy?(folder?from+'-kopie':from.replace(/(\.[^/.]+)?$/,(_,ext)=>'-kopie'+(ext||''))):rename?leaf:from;
 const input=ask(copy?'Kopie unter Dateipfad':rename?'Neuer Dateiname / Ordnername':'Neuer Dateipfad (Zielordner muss existieren)',proposed);if(!input)return;
 const to=rename?renamePath051(from,input):input;if(!fileTarget051(from,to,copy))return;
 if(tree.some(e=>e.path===to))throw Error('Ziel existiert bereits.');
 await saveAll();if(!copy){const warning=await fileReferenceWarning051(from);const extra=from===main||main&&inFileTree051(main,from)?'\nDie MAIN-Zuordnung bleibt erhalten.':'';if(!confirm(from+' → '+to+extra+warning+'\n\nDynamische Referenzen können fehlen. Fortfahren?'))return;}
 await api(base()+(copy?'/copy':'/move'),'POST',{from,to});
 if(!copy){for(const p of [...tabs.keys()])if(inFileTree051(p,from))closeTab(p);for(const p of [...collapsed])if(inFileTree051(p,from)){collapsed.delete(p);collapsed.add(to+p.slice(from.length));}}
 selected=to;for(const p of [...collapsed])if(to.startsWith(p+'/'))collapsed.delete(p);setPreview(null);await refresh();
 if(tree.some(e=>e.path===to&&e.type==='file')&&textFile(to))await openFile(to);else if(!copy&&main&&inFileTree051(main,to))await openFile(main);
 status('Dateioperation erfolgreich. Statische und dynamische Dateiverweise ggf. anpassen.');schedule();
}
async function deleteFile051(p=selected){
 if(!p||!tree.some(e=>e.path===p))return;if(fileManaged051.has(p))throw Error('Verwaltete ESS-Datei ist geschützt.');
 await saveAll();const folder=tree.find(e=>e.path===p)?.type==='folder',warning=await fileReferenceWarning051(p);
 const isMain=main&&inFileTree051(main,p);if(!confirm(p+(folder?' mit allen enthaltenen Dateien':'')+' endgültig löschen?'+(isMain?'\nWARNUNG: Die Hauptdatei wird gelöscht.':'')+warning+'\nDynamische Referenzen können fehlen.'))return;
 await api(base()+(folder?'/folder':'/file'),'DELETE',{path:p});for(const k of [...tabs.keys()])if(inFileTree051(k,p))closeTab(k);for(const k of [...collapsed])if(inFileTree051(k,p))collapsed.delete(k);selected='';setPreview(null);await refresh();if(isMain&&main)await openFile(main);schedule();
}
$('move').onclick=()=>void task(()=>move());$('copy').onclick=()=>void task(()=>move(true));$('deleteFile').onclick=()=>void task(()=>deleteFile051());
function initFileMenu051(){
 const menu=$('fileMenu051');$('fileActions051').onclick=()=>{const r=$('fileActions051').getBoundingClientRect();openFileMenu051(selected,$('fileActions051'),r.left,r.bottom);};
 document.addEventListener('pointerdown',e=>{if(fileMenuState051&&!menu.contains(e.target))closeFileMenu051();});
 document.addEventListener('focusin',e=>{if(fileMenuState051&&!menu.contains(e.target))closeFileMenu051();});
 document.addEventListener('keydown',e=>{if(!fileMenuState051)return;if(e.key==='Escape'){e.preventDefault();closeFileMenu051(true);return;}if(e.key==='Tab'){closeFileMenu051();return;}if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const items=[...menu.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);if(items.length)items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();}});
 window.addEventListener('resize',()=>closeFileMenu051());document.addEventListener('scroll',e=>{if(fileMenuState051&&!menu.contains(e.target))closeFileMenu051();},true);
}
// END FILE ACTIONS 051

$('upload').onclick=()=>$('fileInput').click();$('fileInput').onchange=()=>{const files=[...$('fileInput').files],dir=parent().replace(/\/$/,'');$('fileInput').value='';void task(()=>uploadMediaFiles(files,dir));};
$('zipImport').onclick=()=>$('zipInput').click();$('zipInput').onchange=()=>void task(async()=>{const f=$('zipInput').files[0];$('zipInput').value='';if(!f||!await leave())return;const id=ask('Name des importierten Projekts',f.name.replace(/\.zip$/i,'').replace(/[^a-zA-Z0-9_-]/g,'-'));if(!id)return;await api('/api/projects','POST',{id,zip:await base64(f)});closeAll();await loadProjects();await switchProject(id);});
$('zipExport').onclick=()=>void task(async()=>{await saveAll();download(await (await request(base()+'/zip')).blob(),project+'.zip');});
$('mainFile').onchange=()=>void task(async()=>{await api(base()+'/main','PUT',{path:$('mainFile').value});await refresh();stale();status('Hauptdatei: '+main);if($('auto').checked)await compile();});
$('save').onclick=()=>void task(saveAll);$('compile').onclick=()=>void task(compile);$('auto').checked=setting('auto')==='1';$('auto').onchange=()=>{setting('auto',$('auto').checked?'1':'0');schedule();};$('downloadSource').onclick=()=>void task(async()=>{const p=tree.some(e=>e.path===selected&&e.type==='file')?selected:current;if(!p)return;const t=tabs.get(p);if(t)download(new Blob([t.value],{type:'text/plain;charset=utf-8'}),p.split('/').at(-1));else download(await (await request(base()+'/file?raw=1&path='+encodeURIComponent(p))).blob(),p.split('/').at(-1));});$('downloadPdf').onclick=()=>void task(preparePdfExport0402);$('full').onclick=()=>{if(document.fullscreenElement)document.exitFullscreen();else $('preview').requestFullscreen().catch(e=>status(e.message,true));};
$('fallback').oninput=()=>change($('fallback').value);$('fallback').onkeyup=position;$('fallback').onkeydown=e=>{if(e.key==='Tab'){e.preventDefault();const x=$('fallback');x.setRangeText('  ',x.selectionStart,x.selectionEnd,'end');change(x.value);}};
let chosenFont='',fontEntries=[];
function filterFonts(){const sel=$('fontChoice');sel.replaceChildren(new Option('Schrift auswählen',''));for(const name of fontNames)sel.add(new Option(name,name));if(fontNames.includes(chosenFont))sel.value=chosenFont;else if(chosenFont)chosenFont='';$('fontSelected041').textContent=chosenFont||'Keine Schrift gewählt';}
async function loadFonts(){let data;for(let i=0;;i++){try{data=await api('/api/font-catalog');break;}catch(e){if(e.status!==409||i>=10)throw e;await new Promise(r=>setTimeout(r,350));}}fontCatalog041=data.fonts;fontNames=data.fonts.map(x=>x.name);filterFonts();}
async function fontPreview(){if(!chosenFont)throw Error('Schrift auswählen');const blob=await (await request('/api/font-sample?font='+encodeURIComponent(chosenFont)+'&text='+encodeURIComponent($('fontText').value))).blob(),el=$('fontSample');if(el.src.startsWith('blob:'))URL.revokeObjectURL(el.src);el.src=URL.createObjectURL(blob);el.hidden=false;status('Schriftprobe: '+chosenFont);}
async function fontFiles(){fontEntries=(await api('/api/font-files')).files;const box=$('fontFiles');box.replaceChildren();for(const f of fontEntries){const row=document.createElement('div'),label=document.createElement('span');label.textContent=(f.scope==='global'?'Global: ':'Persönlich: ')+f.name+' · '+f.faces.map(x=>x.family+' '+x.style).join(', ')+(f.license?' · Lizenz: '+f.license:'')+(f.source?' · Quelle: '+f.source:'');row.append(label);if(identity?.role==='admin'){const b=document.createElement('button');b.textContent='Löschen';b.onclick=()=>void task(async()=>{if(!confirm(f.name+' löschen? Bereits erzeugte PDFs bleiben unverändert.'))return;await api('/api/font-files','DELETE',{scope:f.scope,name:f.name});await fontFiles();await loadFonts();stale();});row.append(b);}box.append(row);}if(!fontEntries.length)box.textContent='Keine hochgeladenen Schriftdateien';}
function insertFont(global){if(active||!current.endsWith('.typ')||!chosenFont)throw Error('Typst-Datei öffnen und Schrift auswählen');const q=JSON.stringify(chosenFont),model=editor?.getModel();if(model){let range=editor.getSelection(),text=model.getValueInRange(range);if(global){const code=model.getValue();const line=/^#set text\(\s*font:\s*"(?:[^"\\]|\\.)*"/m.exec(code);if(line){const a=model.getPositionAt(line.index),b=model.getPositionAt(line.index+line[0].length);range=new monaco.Range(a.lineNumber,a.column,b.lineNumber,b.column);text='#set text(font: '+q;}else{range=new monaco.Range(1,1,1,1);text='#set text(font: '+q+')\n';}}else text='#text(font: '+q+')['+text+']';model.pushStackElement();model.pushEditOperations(null,[{range,text,forceMoveMarkers:true}],()=>null);model.pushStackElement();editor.focus();}else{const el=$('fallback');if(global){const code=el.value,line=/^#set text\(\s*font:\s*"(?:[^"\\]|\\.)*"/m.exec(code);el.setRangeText('#set text(font: '+q+(line?'':')\n'),line?line.index:0,line?line.index+line[0].length:0,'end');}else el.setRangeText('#text(font: '+q+')['+el.value.slice(el.selectionStart,el.selectionEnd)+']',el.selectionStart,el.selectionEnd,'end');change(el.value);el.focus();}status('Schrift übernommen: '+chosenFont);}
$('fontChoice').onchange=()=>{chosenFont=$('fontChoice').value;};$('loadFonts').onclick=()=>void task(loadFonts);$('fontFilter').oninput=filterFonts;$('fontPreview').onclick=()=>void task(fontPreview);$('fontManage').onclick=()=>void task(fontFiles);$('fontUpload').onclick=()=>$('fontInput').click();$('fontInput').onchange=()=>void task(async()=>{const files=[...$('fontInput').files];$('fontInput').value='';if(!files.length)return;if(!confirm('Diese Schriftdateien global für alle Benutzer bereitstellen? Bitte Nutzungsrechte prüfen.'))return;const license041=prompt('Lizenz (optional)','');if(license041===null)return;const source041=prompt('Herkunft / URL (optional)','');if(source041===null)return;let errors=[];for(const f of files){try{await api('/api/font-files','POST',{scope:'global',name:f.name,base64:await base64(f),license:license041,source:source041});}catch(e){errors.push(f.name+': '+e.message);}}await loadFonts();await fontFiles();stale();status(errors.length?errors.join(' | '):'Schriftarten hochgeladen',!!errors.length);});for(const [id,global] of [['fontInsert',false],['fontSet',true]])$(id).onclick=()=>{try{insertFont(global);}catch(e){status(e.message,true);}};$('loadTemplates').onclick=()=>void task(async()=>{$('templates').textContent=(await api('/api/templates')).templates.join('\n')||'Keine zentralen Vorlagen';});

function theme(t){document.documentElement.dataset.theme=t;setting('theme',t);if(editor)monaco.editor.setTheme(t==='dark'?'vs-dark':'vs');}theme(setting('theme')||'light');$('theme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark');
function split(p){p=Math.max(.2,Math.min(.8,p));$('workspace').style.setProperty('--editor-ratio',p+'fr');$('workspace').style.setProperty('--preview-ratio',(1-p)+'fr');$('splitter').setAttribute('aria-valuenow',Math.round(p*100));setting('split',p);}split(Number(setting('split'))||.5);$('splitter').onpointerdown=e=>$('splitter').setPointerCapture(e.pointerId);$('splitter').onpointermove=e=>{if(!$('splitter').hasPointerCapture(e.pointerId))return;const w=$('workspace').getBoundingClientRect(),a=$('workspace').querySelector('aside').offsetWidth;split((e.clientX-w.left-a)/(w.width-a-7));};$('splitter').onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();split(Number($('splitter').getAttribute('aria-valuenow'))/100+(e.key==='ArrowRight'?.05:-.05));}};
window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue='';}});window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&project){e.preventDefault();void task(saveAll);}if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&project){e.preventDefault();void task(compile);}});

// BEGIN TYPOGRAPHY TOOLS
const typstRef=Object.fromEntries([
 ['page','Seitenlayout','paper width height flipped margin binding columns fill numbering number-align header header-ascent footer footer-descent background foreground'],
 ['text','Textformat','font size weight style stretch fill stroke tracking spacing lang region dir hyphenate kerning ligatures number-type number-width baseline top-edge bottom-edge'],
 ['par','Absatzformat','leading spacing justify first-line-indent hanging-indent linebreaks'],
 ['heading','Überschrift','level depth offset numbering supplement outlined bookmarked'],
 ['table','Tabelle','columns rows gutter column-gutter row-gutter align inset fill stroke'],
 ['grid','Raster','columns rows gutter column-gutter row-gutter align inset fill stroke'],
 ['table.cell','Tabellenzelle','x y colspan rowspan inset align fill stroke breakable'],
 ['table.header','Tabellenkopf','repeat'],['table.footer','Tabellenfuß','repeat'],
 ['table.hline','Horizontale Tabellenlinie','y start end stroke position'],['table.vline','Vertikale Tabellenlinie','x start end stroke position'],
 ['grid.cell','Rasterzelle','x y colspan rowspan inset align fill stroke breakable'],
 ['figure','Abbildung','caption kind supplement numbering gap outlined placement scope'],
 ['image','Bild aus Datei','width height fit alt format scaling'],
 ['align','Ausrichten',''],['block','Blockelement','width height breakable fill stroke radius inset outset spacing above below clip'],
 ['box','Inline-Box','width height baseline fill stroke radius inset outset clip'],
 ['rect','Rechteck','width height fill stroke radius inset outset'],['square','Quadrat','size fill stroke radius inset outset'],
 ['circle','Kreis','radius fill stroke inset outset'],['ellipse','Ellipse','width height fill stroke inset outset'],
 ['line','Linie','start end length angle stroke'],['stack','Inhalte stapeln','dir spacing'],['columns','Mehrspaltiger Satz','gutter'],
 ['place','Positionieren','scope float clearance dx dy'],['pad','Innenabstände','left right top bottom x y rest'],
 ['move','Verschieben','dx dy'],['rotate','Drehen','origin reflow'],['scale','Skalieren','x y origin reflow'],
 ['h','Horizontaler Abstand','weak'],['v','Vertikaler Abstand','weak'],['pagebreak','Seitenumbruch','weak to'],['colbreak','Spaltenumbruch','weak'],
 ['linebreak','Zeilenumbruch','justify'],['strong','Fettschrift','delta'],['emph','Hervorhebung',''],
 ['underline','Unterstreichung','stroke offset extent evade background'],['strike','Durchstreichung','stroke offset extent background'],
 ['super','Hochstellung','typographic'],['sub','Tiefstellung','typographic'],['list','Aufzählung','tight marker indent body-indent spacing'],
 ['enum','Nummerierte Liste','tight numbering start full indent body-indent spacing number-align'],['terms','Definitionsliste','tight separator indent hanging-indent spacing'],
 ['outline','Inhaltsverzeichnis','title target depth indent'],['link','Hyperlink',''],['ref','Querverweis','supplement form'],
 ['footnote','Fußnote','numbering'],['cite','Literaturverweis','supplement form style'],['bibliography','Literaturverzeichnis','title full style'],
 ['document','Dokumentmetadaten','title author keywords date'],['raw','Quellcode anzeigen','block lang align tab-size theme syntaxes'],
 ['math.equation','Gleichung','block numbering number-align supplement'],['math.frac','Bruch',''],['math.sqrt','Quadratwurzel',''],
 ['rgb','RGB-Farbe',''],['luma','Graustufenfarbe',''],['cmyk','CMYK-Farbe',''],['gradient.linear','Farbverlauf','angle relative'],
 ['counter','Zähler',''],['state','Dokumentzustand',''],['numbering','Zahlen formatieren',''],['datetime','Datum und Uhrzeit','year month day hour minute second'],
 ['range','Zahlenfolge','step'],['str','Zeichenkette',''],['int','Ganzzahl',''],['float','Fließkommazahl',''],
 ['read','Datei lesen','encoding'],['csv','CSV lesen','delimiter row-type'],['json','JSON lesen',''],['yaml','YAML lesen',''],
 ['xml','XML lesen',''],['toml','TOML lesen',''],['lorem','Blindtext',''],['repr','Wert darstellen',''],['regex','Regulärer Ausdruck',''],
 ['calc.round','Runden','digits'],['calc.floor','Abrunden',''],['calc.ceil','Aufrunden',''],['calc.abs','Betrag',''],['calc.min','Minimum',''],['calc.max','Maximum',''],['calc.sqrt','Quadratwurzel',''],
 ['assert','Bedingung überprüfen','message'],['panic','Fehler auslösen','']
].map(([n,d,p])=>[n,{d,p:p.split(' ').filter(Boolean)}]));
const typstKeywords={set:'Standardeinstellungen setzen',show:'Darstellung ändern',let:'Variable definieren',import:'Datei oder Paket importieren',include:'Datei einbinden',if:'Bedingung',else:'Alternativer Zweig',for:'Schleife',while:'Bedingte Schleife',context:'Kontextabhängiger Inhalt',return:'Wert zurückgeben',break:'Schleife verlassen',continue:'Nächste Schleifeniteration'};
const typstHelp={paper:'Papierformat',width:'Breite',height:'Höhe',margin:'Seitenränder',flipped:'Querformat',font:'Schriftfamilie',size:'Größe',weight:'Schriftgewicht',style:'Schriftstil',fill:'Flächenfüllung',stroke:'Linienformat',lang:'Sprache',align:'Ausrichtung',columns:'Spalten',rows:'Zeilen',gutter:'Zwischenraum',inset:'Innenabstand',caption:'Beschriftung',numbering:'Nummerierung',header:'Kopfzeile',footer:'Fußzeile',leading:'Zeilenabstand',spacing:'Abstand',justify:'Blocksatz','first-line-indent':'Einzug der ersten Zeile',outlined:'Im Inhaltsverzeichnis anzeigen',breakable:'Umbruch zulassen',alt:'Alternativtext',fit:'Bildanpassung',title:'Titel',author:'Autor',depth:'Gliederungstiefe',level:'Ebene',repeat:'Wiederholen'};
const typstValues={paper:['"a4"','"a5"','"a3"','"us-letter"'],weight:['"regular"','"medium"','"semibold"','"bold"','"black"','"light"','400','700'],style:['"normal"','"italic"','"oblique"'],lang:['"de"','"en"','"fr"','"el"'],align:['left','center','right','top','horizon','bottom','center + horizon'],dir:['ltr','rtl','ttb','btt'],fill:['black','white','red','blue','green','gray','none','rgb("2563eb")'],stroke:['none','0.5pt','1pt','black'],margin:['1cm','1.5cm','2cm','2.5cm','(x: 2cm, y: 1.5cm)'],size:['9pt','10pt','11pt','12pt','14pt','16pt','18pt','24pt','32pt'],width:['100%','50%','10cm','auto','1fr'],height:['2cm','5cm','auto','100%'],columns:['2','3','(1fr, 1fr)','(auto, 1fr)'],rows:['auto','(auto, auto)'],gutter:['0pt','4pt','8pt','1cm'],inset:['0pt','4pt','8pt'],leading:['0.5em','0.65em','1em'],spacing:['0pt','0.65em','1em'],numbering:['"1"','"1."','"1.1"','"a)"','none'],fit:['"cover"','"contain"','"stretch"'],placement:['none','auto','top','bottom'],depth:['1','2','3','none'],level:['1','2','3']};
for(const k of ['flipped','justify','outlined','breakable','repeat','weak','clip','hyphenate','kerning','ligatures'])typstValues[k]=['true','false'];
const typstSnippets=[
 ['layout-a4','A4-Dokumentlayout','#set page(paper: "a4", margin: ${1:2cm})\n#set text(lang: "de", size: ${2:11pt})\n\n= ${3:Titel}\n$0'],
 ['tabelle-2','Tabelle mit zwei Spalten','#table(\n  columns: (1fr, 1fr),\n  table.header([${1:Spalte 1}], [${2:Spalte 2}]),\n  [${3:Inhalt}], [${4:Inhalt}],\n)\n$0'],
 ['bild-mit-beschriftung','Abbildung mit Beschriftung','#figure(\n  image("${1:bild.png}", width: ${2:80%}),\n  caption: [${3:Bildbeschreibung}],\n)\n$0'],
 ['kopf-fuss','Kopf- und Fußzeile','#set page(header: [${1:Kopfzeile}], footer: context [#counter(page).display("1")])\n$0'],
 ['ueberschriften','Nummerierte Überschriften','#set heading(numbering: "1.1")\n= ${1:Titel}\n== ${2:Abschnitt}\n$0'],
 ['zweispaltig','Zweispaltiges Layout','#columns(2, gutter: ${1:1cm})[\n  $0\n]'],
 ['infobox','Hervorgehobener Kasten','#block(fill: rgb("e8f0fe"), inset: 10pt, radius: 4pt, width: 100%)[\n  $0\n]'],
 ['aufzaehlung','Aufzählung','#list([${1:Erster Punkt}], [${2:Zweiter Punkt}])\n$0']
];
function typstScan(s){
 const stack=[];let quote=-1,comment=false,block=0,raw=false;
 for(let i=0;i<s.length;i++){
  const c=s[i],n=s[i+1];
  if(comment){if(c==='\n')comment=false;continue;}
  if(block){if(c==='/'&&n==='*'){block++;i++;}else if(c==='*'&&n==='/'){block--;i++;}continue;}
  if(quote>=0){if(c==='\\')i++;else if(c==='"')quote=-1;continue;}
  if(raw){if(c==='\x60')raw=false;continue;}
  if(c==='\\'){i++;continue;}if(c==='\x60'){raw=true;continue;}
  if(c==='/'&&n==='/'&&(i===0||s[i-1]!==':')){comment=true;i++;continue;}
  if(c==='/'&&n==='*'){block=1;i++;continue;}
  if(c==='"'){const t=stack.at(-1),b=s.slice(Math.max(0,i-250),i);if(t?.code&&t.open!=='['||/#(?:include|import)\s*$/.test(b))quote=i;continue;}
  if('([{'.includes(c)){
   const b=s.slice(Math.max(0,i-250),i),name=c==='('?b.match(/([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*)\s*$/)?.[1]:'';
   const code=!!(stack.at(-1)?.code&&stack.at(-1)?.open!=='[')||/#(?:\s*(?:set|show)\s+)?[\w.-]+\s*$/.test(b);
   stack.push({open:c,fn:code?name||'':'',code,start:i+1,arg:i+1});continue;
  }
  if(')]}'.includes(c)){const op={')':'(',']':'[','}':'{'}[c];if(stack.at(-1)?.open===op)stack.pop();continue;}
  if(c===','&&stack.at(-1)?.open==='(')stack.at(-1).arg=i+1;
 }
 return {frame:stack.at(-1),quote,ignored:!!(comment||block||raw)};
}
function typstRelative(from,to){const a=from.split('/').slice(0,-1),b=to.split('/');while(a.length&&b.length&&a[0]===b[0]){a.shift();b.shift();}return '../'.repeat(a.length)+b.join('/');}
let typstFontRequest=null;
async function typstAvailableFonts(){
 if(fontNames.length)return fontNames;
 if(!(token||cookieLogin)||active)return [];
 const key=token;
 if(typstFontRequest?.key===key)return typstFontRequest.promise;
 const promise=api('/api/fonts').then(r=>{if(token!==key)return [];fontNames=Array.isArray(r.fonts)?r.fonts.filter(x=>typeof x==='string'&&x.length>0):[];filterFonts();return fontNames;}).catch(()=>[]).finally(()=>{if(typstFontRequest?.promise===promise)typstFontRequest=null;});
 typstFontRequest={key,promise};return promise;
}
function installTypstIntelliSense(m){
 const K=m.languages.CompletionItemKind,snippet=m.languages.CompletionItemInsertTextRule.InsertAsSnippet;
 const signature=name=>name+'('+typstRef[name].p.map(p=>p+': …').join(', ')+')';
 m.languages.registerCompletionItemProvider('typst',{
  triggerCharacters:['#','.', '(',',',':','"','/',' '],
  async provideCompletionItems(model,pos,ctx,cancel){
   if(!(token||cookieLogin)||active)return {suggestions:[]};
   const account=token,pid=project,version=model.getVersionId(),offset=model.getOffsetAt(pos),source=model.getValue(),before=source.slice(0,offset),line=before.slice(before.lastIndexOf('\n')+1),after=source.slice(offset),{frame,quote,ignored}=typstScan(before);
   if(ignored)return {suggestions:[]};
   const items=[],word=line.match(/[\w.-]*$/)?.[0]||'',tail=after.match(/^[\w.-]*/)?.[0]||'';
   const range=(l,r=0)=>new m.Range(pos.lineNumber,pos.column-l,pos.lineNumber,pos.column+r),wr=range(word.length,tail.length);
   const add=(label,insertText,kind,detail,r=wr,opts={})=>items.push({label,insertText,kind,detail,range:r,...opts});
   const arg=frame?.fn?before.slice(frame.arg):'',param=arg.match(/^\s*([\w-]+)\s*:/)?.[1];
   const directive=(quote>=0?before.slice(0,quote):line).match(/#(include|import)\s*$/)?.[1];
   const fileFunction=frame?.fn&&['image','read','csv','json','yaml','xml','toml','bibliography'].includes(frame.fn)&&frame.arg===frame.start&&!param?frame.fn:'';
   const files=(fragment,quoted,r,close='')=>{
    const ext=directive?/\.typ$/i:fileFunction==='image'?/\.(png|jpe?g|gif|svg|webp|pdf)$/i:fileFunction==='bibliography'?/\.(bib|yml|yaml)$/i:null;
    for(const e of tree)if(e.type==='file'&&e.path!==current&&(!ext||ext.test(e.path))){const p=fragment.startsWith('/')?'/'+e.path:typstRelative(current,e.path);add(p,quoted?JSON.stringify(p).slice(1,-1)+close:JSON.stringify(p),K.File,'Projektdatei',r,{filterText:p,sortText:'1'+p});}
   };
   const fresh=()=>!cancel?.isCancellationRequested&&token===account&&project===pid&&model.getVersionId()===version;
   if(quote>=0){
    const fragment=before.slice(quote+1);if(fragment.includes('\n'))return {suggestions:[]};
    const right=after.match(/^(?:\\.|[^"\\\r\n])*/)?.[0]||'',r=range(fragment.length,right.length),close=after[right.length]==='"'?'':'"';
    if(directive||fileFunction)files(fragment,true,r,close);
    else if(param==='font')for(const name of await typstAvailableFonts())add(name,JSON.stringify(name).slice(1,-1)+close,K.Value,'Verfügbare Schriftfamilie',r);
    else if(param&&typstValues[param])for(const v of typstValues[param].filter(x=>x.startsWith('"')))add(v.slice(1,-1),v.slice(1,-1)+close,K.Value,typstHelp[param]||param,r);
    return {suggestions:fresh()?items:[]};
   }
   if(directive){files('',false,wr);return {suggestions:items};}
   if(frame?.fn&&param){
    const vr=range((arg.match(/[\w.%+-]*$/)?.[0]||'').length,(after.match(/^[\w.%+-]*/)?.[0]||'').length);
    if(param==='font')for(const name of await typstAvailableFonts())add(name,JSON.stringify(name),K.Value,'Verfügbare Schriftfamilie',vr);
    else for(const v of typstValues[param]||[])add(v,v,K.Value,typstHelp[param]||param,vr);
    if(!fresh())return {suggestions:[]};if(items.length)return {suggestions:items};
   }
   if(frame?.fn&&/^\s*[\w-]*$/.test(arg)){
    const used=new Set(before.slice(frame.start,frame.arg).match(/[\w-]+(?=\s*:)/g)||[]);
    for(const p of typstRef[frame.fn]?.p||[])if(!used.has(p))add(p+':',p+(/^\s*:/.test(after.slice(tail.length))?'':': '),K.Property,typstHelp[p]||'Parameter für '+frame.fn,wr,{filterText:p,sortText:'0'+p});
    if(fileFunction)files('',false,wr);if(items.length)return {suggestions:items};
   }
   const hash=/#([\w.-]*)$/.test(line),rule=line.match(/#(set|show)\s+[\w.-]*$/),nested=!!(frame?.code&&frame.open!=='['),manual=ctx?.triggerKind===m.languages.CompletionTriggerKind.Invoke;
   if(!hash&&!rule&&!nested&&!manual)return {suggestions:[]};
   const prefix=hash||rule||nested?'':'#';
   if(!rule&&typeof scanEditorStructure==='function'){for(const d of scanEditorStructure(before).defs){add(d.name,prefix+d.name+(d.fn?'($0)':''),d.fn?K.Function:K.Variable,'Eigene '+(d.fn?'Funktion':'Variable')+' · Zeile '+d.line,wr,{insertTextRules:snippet,sortText:'0'+d.name});}}
   for(const [name,info] of Object.entries(typstRef)){
    const call=rule?.[1]==='show'||/^\s*\(/.test(after.slice(tail.length))?name:name+'($0)';
    add(name,prefix+call,K.Function,info.d,wr,{documentation:signature(name),insertTextRules:snippet,sortText:'1'+name});
   }
   if(!rule){
    for(const [name,desc] of Object.entries(typstKeywords))add(name,prefix+name+' ',K.Keyword,desc,wr,{sortText:'0'+name});
    if(!nested)for(const [name,desc,body] of typstSnippets)add(name,hash?body.slice(1):body,K.Snippet,desc,wr,{insertTextRules:snippet,sortText:'2'+name});
   }
   return {suggestions:items};
  }
 });
 m.languages.registerHoverProvider('typst',{provideHover(model,pos){
  const line=model.getLineContent(pos.lineNumber),index=pos.column-1,hit=[...line.matchAll(/[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*/g)].find(x=>index>=x.index&&index<x.index+x[0].length);
  if(!hit)return null;const name=hit[0],info=typstRef[name],description=info?.d||typstKeywords[name]||typstHelp[name];
  if(!description)return null;
  return {range:new m.Range(pos.lineNumber,hit.index+1,pos.lineNumber,hit.index+name.length+1),contents:[{value:'**'+name+'** — '+description},...(info?[{value:signature(name)}]:[])]};
 }});
}
const diagnosticRules=[
 [/unknown variable|unknown identifier|undefined variable/i,'Unbekannter Name','Schreibweise prüfen. Eigene Variablen müssen vor der Verwendung mit #let definiert oder importiert sein. Strg + Leertaste zeigt bekannte Standardfunktionen.'],
 [/unexpected argument|unknown argument/i,'Unbekannter oder unzulässiger Parameter','Parameter und Schreibweise kontrollieren. Die Vorschlagsliste innerhalb der Funktionsklammer zeigt typische zulässige Parameter.'],
 [/missing argument/i,'Ein Pflichtargument fehlt','Den Funktionsaufruf um das erforderliche Argument ergänzen.'],
 [/unclosed delimiter|unclosed|expected closing/i,'Nicht geschlossener Ausdruck','Runde, eckige und geschweifte Klammern sowie Anführungszeichen paarweise überprüfen; auch die Zeilen davor kontrollieren.'],
 [/expected (comma|colon|semicolon|expression|identifier)|unexpected (token|closing|end)/i,'Syntaxfehler','Die markierte Stelle und die vorherige Zeile auf fehlende Trennzeichen, Klammern oder Ausdrücke prüfen.'],
 [/file not found|failed to load file|no such file|file .* does not exist/i,'Datei nicht gefunden','Dateiname, Groß- und Kleinschreibung und relativen Pfad prüfen; bei Bedarf die Datei in das Projekt hochladen.'],
 [/unknown font|font family.*not found/i,'Schrift nicht verfügbar','Verfügbare Schriftfamilie im Menü auswählen oder die fehlende Schriftdatei hochladen.'],
 [/expected .*found|type mismatch|cannot cast/i,'Unpassender Datentyp','Den erwarteten Datentyp aus der Originalmeldung prüfen: z. B. Länge 12pt statt Zahl 12 oder Text in Anführungszeichen.'],
 [/cannot access|access denied|outside.*root/i,'Dateizugriff nicht erlaubt','Benötigte Datei in das aktuelle Projekt kopieren und über einen Projektpfad referenzieren.'],
 [/package.*not found|failed to download|failed to fetch/i,'Paket nicht verfügbar','Paketname, Version und Erreichbarkeit des Paketservers überprüfen.'],
 [/division by zero/i,'Division durch null','Den Nenner prüfen und den Fall 0 gesondert behandeln.'],
 [/recursion|maximum.*depth/i,'Zu tiefe Verschachtelung','Rekursive Funktionen und Abbruchbedingungen prüfen.'],
 [/label.*(does not exist|not found)|unknown label/i,'Querverweis nicht gefunden','Die referenzierte Bezeichnung und das zugehörige Label prüfen.'],
 [/timeout|timed out|SIGKILL/i,'Kompilierung abgebrochen','Dokument vereinfachen, große Bilder oder rekursive Berechnungen prüfen und erneut kompilieren.'],
 [/Dienst beschäftigt/i,'Dienst beschäftigt','Eine laufende Kompilierung oder Dateioperation abwarten und erneut versuchen.']
];
function parseDiagnostics(raw){
 const s=String(raw||'').replace(/\x1b\[[0-9;]*m/g,''),out=[];let d=null;
 for(const line of s.split(/\r?\n/)){
  const h=line.match(/^\s*(error|warning):\s*(.+)$/i);
  if(h){d={severity:h[1].toLowerCase(),message:h[2],file:'',line:0,column:0,hints:[]};out.push(d);continue;}
  if(!d)continue;
  const loc=line.match(/(?:┌─|╭─|-->)\s+(.+?):(\d+):(\d+)\s*$/);
  if(loc&&!d.file){d.file=loc[1].trim();d.line=Number(loc[2]);d.column=Number(loc[3]);}
  const hint=line.match(/(?:^|\s)(?:hint|help):\s*(.+)$/i);if(hint)d.hints.push(hint[1]);
 }
 if(!out.length&&s.trim())out.push({severity:'error',message:s.trim().slice(0,1200),file:'',line:0,column:0,hints:[]});
 return out.map(d=>{const rule=diagnosticRules.find(r=>r[0].test(d.message));return {...d,title:rule?.[1]|| (d.severity==='warning'?'Compiler-Warnung':'Compiler-Fehler'),solution:rule?.[2]||'Originalmeldung und die markierte Stelle prüfen. Falls vorhanden, den Hinweis des Compilers berücksichtigen.'};});
}
function diagnosticPath(file,files){const p=file.replace(/\\/g,'/'),list=files.filter(e=>e.type==='file'&&e.path.endsWith('.typ')).map(e=>e.path);return list.find(x=>p===x)||list.sort((a,b)=>b.length-a.length).find(x=>p.endsWith('/'+x))||'';}
let currentDiagnostics=[];
function applyDiagnosticMarkers(){
 if(!editor)return;
 for(const [p,t] of tabs){if(!t.model)continue;const model=t.model,marks=[];
  for(const d of currentDiagnostics){if(!d.line||diagnosticPath(d.file,tree)!==p)continue;const line=Math.min(model.getLineCount(),Math.max(1,d.line)),max=model.getLineMaxColumn(line),col=Math.min(max,Math.max(1,d.column));marks.push({severity:d.severity==='warning'?monaco.MarkerSeverity.Warning:monaco.MarkerSeverity.Error,message:d.title+': '+d.message+'\nLösungshinweis: '+d.solution,startLineNumber:line,endLineNumber:line,startColumn:col,endColumn:Math.min(max,col+1)});}
  monaco.editor.setModelMarkers(model,'typst',marks);
 }
}
function jumpDiagnostic(d){
 const p=diagnosticPath(d.file,tree);if(!p||!d.line)return;
 void task(async()=>{await openFile(p);applyDiagnosticMarkers();if(editor){const model=editor.getModel(),line=Math.min(model.getLineCount(),Math.max(1,d.line)),column=Math.min(model.getLineMaxColumn(line),Math.max(1,d.column));editor.setPosition({lineNumber:line,column});editor.revealPositionInCenter({lineNumber:line,column});editor.focus();}else{const el=$('fallback'),lines=el.value.split('\n'),line=Math.min(lines.length,Math.max(1,d.line)),offset=lines.slice(0,line-1).reduce((a,l)=>a+l.length+1,0)+Math.min(lines[line-1].length,Math.max(0,d.column-1));el.focus();el.setSelectionRange(offset,offset);}});
}
function renderDiagnostics(raw){
 currentDiagnostics=parseDiagnostics(raw);const host=$('diagnosticList');host.replaceChildren();
 const errors=currentDiagnostics.filter(d=>d.severity==='error').length,warnings=currentDiagnostics.length-errors;
 $('diagnosticSummary').textContent='Compiler-Meldungen: '+errors+' Fehler · '+warnings+' Warnungen';
 for(const d of currentDiagnostics){const card=document.createElement('article');card.className='diagnostic-item '+d.severity;const title=document.createElement('strong');title.textContent=(d.severity==='warning'?'Warnung: ':'Fehler: ')+d.title;card.append(title);
  if(d.file){const place=document.createElement('button');place.type='button';place.textContent=d.file+' · Zeile '+d.line+', Spalte '+d.column;place.disabled=!diagnosticPath(d.file,tree)||!d.line;place.onclick=()=>jumpDiagnostic(d);card.append(place);}
  const original=document.createElement('div');original.className='diagnostic-original';original.textContent=d.message;card.append(original);
  const sol=document.createElement('div');sol.textContent='Lösungsvorschlag: '+d.solution;card.append(sol);
  for(const h of d.hints){const hint=document.createElement('div');hint.textContent='Typst-Hinweis (Original): '+h;card.append(hint);}host.append(card);
 }
 applyDiagnosticMarkers();
}
// END TYPOGRAPHY TOOLS


// BEGIN EDITOR 026
function scanEditorStructure(s){
 const headings=[],defs=[];let fence=0,block=0;
 for(const [i,l] of s.split('\n').entries()){
  const clean=l.trim();
  if(fence){if(clean.includes('\x60'.repeat(fence)))fence=0;continue;}
  if(block||clean.startsWith('/*')){for(const m of l.matchAll(/\/\*|\*\//g))block=Math.max(0,block+(m[0]==='/*'?1:-1));continue;}
  if(clean.startsWith('//'))continue;
  const raw=clean.match(/^\x60{3,}/);if(raw){if(!clean.slice(raw[0].length).includes(raw[0]))fence=raw[0].length;continue;}
  const h=l.match(/^\s*(={1,6})[ \t]+(.+?)\s*$/);if(h)headings.push({level:h[1].length,title:h[2],line:i+1,column:l.indexOf(h[1])+1});
  const d=l.match(/^\s*#let\s+([A-Za-z_][\w-]*)(\s*\()?/);if(d)defs.push({name:d[1],fn:!!d[2],line:i+1,column:l.indexOf(d[1],l.indexOf('#let')+4)+1});
 }
 return {headings,defs};
}
// Only simple multiline function calls; preserve content blocks, comments, raw text.
function conservativeIndent(s){
 const lines=s.split('\n'),out=lines.slice();let depth=0,base='',candidate=[],unsafe=false,raw=false,block=false;
 const strip=l=>l.replace(/"(?:\\.|[^"\\])*"/g,'');
 for(let i=0;i<lines.length;i++){
  const t=lines[i].trim();
  if(!candidate.length){
   if(t.startsWith('\x60\x60\x60')){raw=!raw;continue;}
   if(raw)continue;if(block){if(t.includes('*/'))block=false;continue;}if(t.startsWith('/*')){block=!t.includes('*/');continue;}
   if(!/^\s*#(?:set\s+)?[\w.-]+\s*\(\s*$/.test(lines[i]))continue;
   base=lines[i].match(/^\s*/)[0];candidate=[i];depth=1;unsafe=false;continue;
  }
  candidate.push(i);if(/[\[\]{}\/\x60]/.test(t))unsafe=true;
  const x=strip(t);if(x.includes('"'))unsafe=true;
  depth+=(x.match(/\(/g)||[]).length-(x.match(/\)/g)||[]).length;
  if(depth<=0){
   if(depth===0&&!unsafe&&/^\)\s*[,;]?$/.test(t)){let d=1;for(const n of candidate.slice(1)){const v=lines[n].trim(),z=strip(v);if(v)out[n]=base+'  '.repeat(Math.max(0,d-(/^\)/.test(v)?1:0)))+v;d+=(z.match(/\(/g)||[]).length-(z.match(/\)/g)||[]).length;}}
   candidate=[];depth=0;
  }
 }
 return out.join('\n');
}
function formatMarkup(action,selected,options={}){
 const text=selected||'Text';
 if(['strong','emph','underline','super','sub'].includes(action))return '#'+action+'['+text+']';
 if(['left','center','right'].includes(action))return '#align('+action+')['+text+']';
 if(['list','enum'].includes(action))return '#'+action+'('+(selected?selected.split('\n').filter(x=>x.trim()).map(x=>'['+x+']'):['[Erster Punkt]','[Zweiter Punkt]']).join(', ')+')';
 if(['linebreak','pagebreak','colbreak'].includes(action))return (action==='linebreak'?'':'\n')+'#'+action+'()'+(action==='linebreak'?'':'\n');
 if(action==='link')return '#link('+JSON.stringify(options.url)+')['+(selected||'Linktext')+']';
 if(action==='image')return '#figure(image('+JSON.stringify(options.path)+'), caption: ['+(selected||'Bildbeschreibung')+'])';
 if(action==='table')return '#table(\n  columns: '+options.cols+',\n  '+Array.from({length:options.rows*options.cols},(_,i)=>'[Zelle '+(i+1)+']').join(',\n  ')+',\n)';
 throw Error('Unbekannte Formatierung');
}
function headingMarkup(source,level){return source.split('\n').map(l=>{const m=l.match(/^([ \t]*)(?:={1,6}[ \t]+)?(.*)$/);return m[1]+(level?'='.repeat(level)+' ':'')+(m[2]||(level?'Überschrift':''));}).join('\n');}
function layoutRules(v){
 const page=[],text=[],par=[];
 if(['a4','a5','a3','us-letter'].includes(v.paper))page.push('paper: '+JSON.stringify(v.paper));
 if(v.margin!==''&&Number.isFinite(Number(v.margin))&&Number(v.margin)>=0&&Number(v.margin)<=10)page.push('margin: '+Number(v.margin)+'cm');
 if(['true','false'].includes(v.orientation))page.push('flipped: '+v.orientation);
 if(v.font)text.push('font: '+JSON.stringify(v.font));
 if(v.size!==''&&Number(v.size)>=6&&Number(v.size)<=72)text.push('size: '+Number(v.size)+'pt');
 if(['true','false'].includes(v.justify))par.push('justify: '+v.justify);
 return [['page',page],['text',text],['par',par]].filter(x=>x[1].length).map(([name,args])=>'#set '+name+'('+args.join(', ')+')').join('\n');
}

function layoutInsertOffset(source){
 // Insert after the initial contiguous, complete #set / #import preamble.
 // Leave complex markup and later show rules alone.
 const lines=source.split('\n');let offset=0,safe=0,inRule=false,acc='';
 for(const line of lines){
  const next=offset+line.length+(offset+line.length<source.length?1:0),t=line.trim();
  if(!inRule){
   if(!t||t.startsWith('//')){safe=next;offset=next;continue;}
   if(!/^#(?:set|import)\s/.test(t))break;
   inRule=true;acc='';
  }
  acc+=(acc?'\n':'')+line;
  const scan=typstScan(acc);
  if(!scan.frame&&scan.quote<0&&!scan.ignored){safe=next;inRule=false;}
  offset=next;
 }
 return safe;
}
function insertLayoutRules(source,rules){
 const at=layoutInsertOffset(source);
 return {at,text:(at>0&&source[at-1]!=='\n'?'\n':'')+rules+'\n\n'};
}

function gotoEditorLine(line,column=1){
 if(editor?.getModel()){const m=editor.getModel();line=Math.max(1,Math.min(m.getLineCount(),line));column=Math.max(1,Math.min(m.getLineMaxColumn(line),column));editor.setPosition({lineNumber:line,column});editor.revealPositionInCenter({lineNumber:line,column});editor.focus();}
 else{const el=$('fallback'),ls=el.value.split('\n');line=Math.max(1,Math.min(ls.length,line));const offset=ls.slice(0,line-1).reduce((a,l)=>a+l.length+1,0)+Math.min(ls[line-1].length,column-1);el.focus();el.setSelectionRange(offset,offset);}
}
let outlineTimer=null;
function refreshOutline(){
 clearTimeout(outlineTimer);outlineTimer=setTimeout(()=>{
  const root=$('outlineItems');root.replaceChildren();const source=tabs.get(current)?.value;
  if(!(current.endsWith('.typ')||markdownFile(current))||source===undefined){root.textContent='Typst- oder Markdown-Datei öffnen';return;}
  const hs=markdownFile(current)?scanEditorStructure(source.replace(/^(#{1,6})(?=\s)/gm,m=>'='.repeat(m.length))).headings:scanEditorStructure(source).headings;
  if(!hs.length){root.textContent='Keine Überschriften in dieser Datei';return;}
  for(const h of hs){const b=document.createElement('button');b.type='button';b.className='outline-row';b.style.paddingLeft=(6+12*(h.level-1))+'px';b.textContent=h.title;b.title='Zeile '+h.line;b.onclick=()=>{if(!active)gotoEditorLine(h.line,h.column);};root.append(b);}
 },120);
}
function getEditorSelection(wholeLines=false){
 const model=editor?.getModel();
 if(model){let r=editor.getSelection();if(wholeLines){const end=r.endLineNumber>r.startLineNumber&&r.endColumn===1?r.endLineNumber-1:r.endLineNumber;r=new monaco.Range(r.startLineNumber,1,end,model.getLineMaxColumn(end));}return {text:model.getValueInRange(r),replace(value){model.pushStackElement();model.pushEditOperations(null,[{range:r,text:value,forceMoveMarkers:true}],()=>null);model.pushStackElement();editor.focus();}};}
 const el=$('fallback');let a=el.selectionStart,b=el.selectionEnd;
 if(wholeLines){const oldA=a;a=a===0?0:el.value.lastIndexOf('\n',a-1)+1;const stop=el.value.indexOf('\n',b>oldA&&el.value[b-1]==='\n'?b-1:b);b=stop<0?el.value.length:stop;}
 return {text:el.value.slice(a,b),replace(value){el.setRangeText(value,a,b,'end');change(el.value);el.focus();}};
}
function runFormat(action){
 if(active||!(current.endsWith('.typ')||markdownFile(current)))return;
 if(markdownFile(current)&&!['undo','redo'].includes(action)){const s=getEditorSelection();let url='';if(action==='link'||action==='image'){url=prompt(action==='image'?'Relativer Bildpfad im Projekt':'Linkadresse','');if(!url)return;}const next=mdFormat(action,s.text,url);if(next!==null)s.replace(next);return;}
 if(action==='undo'||action==='redo'){textUndo041(action);return;}
 const s=getEditorSelection(),opts={};
 if(action==='link'){const url=prompt('Linkadresse (https:// oder mailto:)','https://');if(!url)return;if(!/^(https?:\/\/|mailto:)/i.test(url)){status('Bitte eine HTTP(S)- oder Mailadresse angeben',true);return;}opts.url=url;}
 if(action==='image'){const images=tree.filter(e=>e.type==='file'&&/\.(png|jpe?g|gif|svg|webp|pdf)$/i.test(e.path));if(!images.length){status('Bitte zuerst ein Bild in das Projekt hochladen.',true);return;}const p=prompt('Bilddatei aus dem Projekt (vollständiger Projektpfad):\n'+images.slice(0,30).map(e=>e.path).join('\n'),images[0].path);if(!p)return;if(!images.some(e=>e.path===p)){status('Bilddatei nicht gefunden',true);return;}opts.path=typstRelative(current,p);}
 if(action==='table'){const c=prompt('Spaltenzahl (1–12)','2');if(c===null)return;const r=prompt('Zeilenzahl (1–30)','3');if(r===null)return;opts.cols=Number(c);opts.rows=Number(r);if(!Number.isInteger(opts.cols)||!Number.isInteger(opts.rows)||opts.cols<1||opts.cols>12||opts.rows<1||opts.rows>30){status('Ungültige Tabellengröße',true);return;}}
 if(s.text&&['linebreak','pagebreak','colbreak'].includes(action)){s.replace(s.text+formatMarkup(action,'',opts));return;}
 if(s.text&&action==='table'&&!confirm('Markierten Inhalt durch Tabelle ersetzen?'))return;
 s.replace(formatMarkup(action,s.text,opts));
}
function installEditorNavigation(m){
 m.languages.registerDefinitionProvider('typst',{provideDefinition(model,pos){
  const w=model.getWordAtPosition(pos);if(!w)return null;
  const d=scanEditorStructure(model.getValue()).defs.filter(x=>x.name===w.word&&x.line<=pos.lineNumber).at(-1);if(!d)return null;
  return {uri:model.uri,range:new m.Range(d.line,d.column,d.line,d.column+d.name.length)};
 }});
 m.languages.registerFoldingRangeProvider('typst',{provideFoldingRanges(model){
  const hs=scanEditorStructure(model.getValue()).headings;return hs.map((h,i)=>({start:h.line,end:(hs.slice(i+1).find(n=>n.level<=h.level)?.line||model.getLineCount()+1)-1})).filter(x=>x.end>x.start);
 }});
}
function applyEditorSettings(){
 const size=Math.max(10,Math.min(28,Number($('editorFontSize').value)||14));
 editor?.updateOptions({fontSize:size,wordWrap:$('editorWrap').checked?'on':'off',lineNumbers:$('editorLines').checked?'on':'off',minimap:{enabled:$('editorMinimap').checked}});
 $('fallback').style.fontSize=size+'px';$('fallback').style.whiteSpace=$('editorWrap').checked?'pre-wrap':'pre';
}
function renderReference(){
 const q=$('referenceQuery').value.toLowerCase(),host=$('referenceResults');host.replaceChildren();
 for(const [name,info] of Object.entries(typstRef)){if(!(name+' '+info.d+' '+info.p.join(' ')).toLowerCase().includes(q))continue;const row=document.createElement('div'),b=document.createElement('button'),p=document.createElement('span');b.textContent=name;b.disabled=active||!current.endsWith('.typ');b.onclick=()=>{$('referenceDialog').close();getEditorSelection().replace('#'+name+'()');};p.textContent=info.d+(info.p.length?' · '+info.p.join(', '):'');row.append(b,p);host.append(row);}
}
async function searchProject(){
 const query=$('projectQuery').value;if(!query)return;
 const results=$('projectSearchResults'),message=$('projectSearchStatus');results.replaceChildren();message.textContent='Suche läuft …';
 const matchCase=$('projectCase').checked,q=matchCase?query:query.toLowerCase(),candidates=tree.filter(e=>e.type==='file'&&textFile(e.path)),files=candidates.filter(e=>e.size<=512*1024||tabs.has(e.path)).slice(0,100);
 let hits=0,checked=0,skipped=candidates.length-files.length;
 for(const f of files){if(hits>=250||!$('projectSearchDialog').open)break;let value;try{value=tabs.get(f.path)?.value??(await api(base()+'/file?path='+encodeURIComponent(f.path))).source;}catch{skipped++;continue;}checked++;
  const lines=String(value).split('\n');for(let i=0;i<lines.length&&hits<250;i++){const col=(matchCase?lines[i]:lines[i].toLowerCase()).indexOf(q);if(col<0)continue;hits++;const b=document.createElement('button');b.type='button';b.className='search-hit';b.textContent=f.path+' · '+(i+1)+':'+(col+1)+'  '+lines[i].trim().slice(0,180);b.onclick=()=>{if(active)return;$('projectSearchDialog').close();void task(async()=>{await openFile(f.path);gotoEditorLine(i+1,col+1);});};results.append(b);}
 }
 message.textContent=hits+' Trefferzeile(n) in '+checked+' Datei(en)'+(skipped?' · '+skipped+' Datei(en) ausgelassen':'')+(hits>=250?' · Trefferlimit erreicht':'');
}
function initEditor026(){
 const bar=$('formatBar'),toggle=$('formatToggle');
 bar.hidden=setting('formatbar')==='0';toggle.setAttribute('aria-pressed',String(!bar.hidden));toggle.onclick=()=>{bar.hidden=!bar.hidden;toggle.setAttribute('aria-pressed',String(!bar.hidden));setting('formatbar',bar.hidden?'0':'1');};
 for(const b of bar.querySelectorAll('[data-format]')){b.onmousedown=e=>e.preventDefault();b.onclick=()=>{try{runFormat(b.dataset.format);}catch(e){status(e.message,true);}};}
 $('headingStyle').onchange=()=>{const v=$('headingStyle').value;$('headingStyle').value='';if(v===''||active||!(current.endsWith('.typ')||markdownFile(current)))return;const s=getEditorSelection(true);if(markdownFile(current)){s.replace(s.text.split('\n').map(l=>{const t=l.replace(/^\s*#{1,6}\s+/,'');return Number(v)?'#'.repeat(Number(v))+' '+(t||'Überschrift'):t;}).join('\n'));}else s.replace(headingMarkup(s.text,Number(v)));};
 $('formatCode').onclick=()=>{if(active||!current.endsWith('.typ'))return;const t=tabs.get(current),next=conservativeIndent(t.value);if(next===t.value){status('Keine sicher einrückbaren Codeblöcke gefunden');return;}if(editor?.getModel()){const model=editor.getModel();model.pushStackElement();model.pushEditOperations(null,[{range:model.getFullModelRange(),text:next}],()=>null);model.pushStackElement();}else{$('fallback').value=next;change(next);}status('Einfache Funktionsaufrufe eingerückt');};
 $('findFile').onclick=()=>{if(editor)editor.getAction('editor.action.startFindReplaceAction')?.run();};
 $('autoSave').checked=setting('autosave')==='1';$('autoSave').onchange=()=>{setting('autosave',$('autoSave').checked?'1':'0');schedule();};
 for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>$(b.dataset.close).close();
 $('layoutOpen').onclick=()=>void task(async()=>{if(!main)return;let names=fontNames;if(!names.length){try{await loadFonts();names=fontNames;}catch{}}$('layoutFont').replaceChildren(new Option('Unverändert',''));for(const n of names)$('layoutFont').add(new Option(n,n));$('layoutDialog').showModal();});
 $('layoutForm').onsubmit=e=>{e.preventDefault();const rules=layoutRules({paper:$('layoutPaper').value,margin:$('layoutMargin').value,font:$('layoutFont').value,size:$('layoutSize').value,orientation:$('layoutOrientation').value,justify:$('layoutJustify').value});if(!rules){status('Keine Layoutänderung ausgewählt');return;}$('layoutDialog').close();void task(async()=>{await openFile(main);const t=tabs.get(main),edit=insertLayoutRules(t.value,rules);if(editor?.getModel()){const model=editor.getModel(),p=model.getPositionAt(edit.at);model.pushStackElement();model.pushEditOperations(null,[{range:new monaco.Range(p.lineNumber,p.column,p.lineNumber,p.column),text:edit.text,forceMoveMarkers:true}],()=>null);model.pushStackElement();}else{$('fallback').value=t.value.slice(0,edit.at)+edit.text+t.value.slice(edit.at);change($('fallback').value);}status('Layoutregeln hinter dem vorhandenen Dokumentvorspann ergänzt');});};
 $('editorFontSize').value=setting('editor-size')||'14';$('editorWrap').checked=setting('editor-wrap')!=='0';$('editorLines').checked=setting('editor-lines')!=='0';$('editorMinimap').checked=setting('editor-minimap')==='1';
 $('editorSettingsOpen').onclick=()=>$('editorSettingsDialog').showModal();
 for(const [id,key] of [['editorFontSize','editor-size'],['editorWrap','editor-wrap'],['editorLines','editor-lines'],['editorMinimap','editor-minimap']])$(id).onchange=()=>{setting(key,id==='editorFontSize'?$(id).value:$(id).checked?'1':'0');applyEditorSettings();};
 $('projectSearchOpen').onclick=()=>{$('projectSearchResults').replaceChildren();$('projectSearchStatus').textContent='';$('projectSearchDialog').showModal();$('projectQuery').focus();};
 $('projectSearchForm').onsubmit=e=>{e.preventDefault();void task(searchProject);};
 $('referenceOpen').onclick=()=>{renderReference();$('referenceDialog').showModal();};$('referenceQuery').oninput=renderReference;
 applyEditorSettings();
}
function controls026(){
 const typ=current.endsWith('.typ')&&!active,md=markdownFile(current)&&!active;
 for(const e of $('formatBar').querySelectorAll('button[data-format],select'))e.disabled=!(typ||md)||md&&e.dataset.format&&!['strong','emph','list','enum','linebreak','link','image','table','undo','redo'].includes(e.dataset.format);
 $('layoutOpen').disabled=active||!main;$('formatCode').disabled=!typ;$('findFile').disabled=active||!editor||!current;$('projectSearchOpen').disabled=active||!project;$('referenceOpen').disabled=active||!(token||cookieLogin);
}
// END EDITOR 026


// BEGIN MEDIA EDITOR 030
const supportedMedia=/\.(png|jpe?g|svg|webp|gif|pdf|csv|json|xml|ya?ml|toml|bib|txt|md|typ)$/i;
const imageMedia=/\.(png|jpe?g|svg|webp|gif)$/i;
const markdownFile=p=>/\.md$/i.test(p);
function projectPath(source,ref){
 if(!ref||/^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref)||ref.includes('\\'))return '';
 const parts=ref.startsWith('/')?[]:source.split('/').slice(0,-1);
 for(const p of ref.split('/')){if(!p||p==='.')continue;if(p==='..'){if(!parts.length)return '';parts.pop();}else parts.push(p);}
 return parts.join('/');
}
function mdInline(s){
 const out=[];const re=/(!?)\[([^\]\n]*)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|\x60([^\x60\n]+)\x60|\n/g;let at=0;
 for(const m of s.matchAll(re)){if(m.index>at)out.push({kind:'text',text:s.slice(at,m.index)});
  if(m[3]!==undefined)out.push({kind:m[1]?'image':'link',text:m[2],url:m[3]});
  else if(m[4]!==undefined||m[5]!==undefined)out.push({kind:'strong',text:m[4]??m[5]});
  else if(m[6]!==undefined||m[7]!==undefined)out.push({kind:'em',text:m[6]??m[7]});
  else if(m[8]!==undefined)out.push({kind:'code',text:m[8]});else out.push({kind:'break'});at=m.index+m[0].length;
 }
 if(at<s.length)out.push({kind:'text',text:s.slice(at)});return out;
}
function markdownBlocks(source){
 const lines=source.replace(/\r\n?/g,'\n').split('\n'),out=[];let i=0;
 const kind=l=>/^\s{0,3}#{1,6}\s+/.test(l)?'heading':/^\s{0,3}(?:\x60{3,}|~{3,})/.test(l)?'code':/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(l)?'rule':/^\s*[-+*]\s+/.test(l)?'list':/^\s*\d+[.)]\s+/.test(l)?'enum':/^\s*>\s?/.test(l)?'quote':'paragraph';
 const cells=l=>l.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
 while(i<lines.length){
  const l=lines[i];if(!l.trim()){i++;continue;}const k=kind(l);
  if(k==='code'){const m=l.match(/^\s*(\x60{3,}|~{3,})(.*)$/),content=[];i++;while(i<lines.length&&!new RegExp('^\\s*'+m[1][0]+'{'+m[1].length+',}\\s*$').test(lines[i]))content.push(lines[i++]);if(i<lines.length)i++;out.push({kind:'code',lang:m[2].trim(),text:content.join('\n')});continue;}
  if(k==='heading'){const m=l.match(/^\s*(#{1,6})\s+(.+)$/);if(m)out.push({kind:k,level:m[1].length,text:m[2].replace(/\s+#+\s*$/,'')});i++;continue;}
  if(k==='rule'){out.push({kind:k});i++;continue;}
  if(k==='list'||k==='enum'){const items=[];while(i<lines.length&&kind(lines[i])===k)items.push(lines[i++].replace(k==='list'?/^\s*[-+*]\s+/:/^\s*\d+[.)]\s+/,''));out.push({kind:k,items});continue;}
  if(k==='quote'){const items=[];while(i<lines.length&&kind(lines[i])===k)items.push(lines[i++].replace(/^\s*>\s?/,''));out.push({kind:k,text:items.join(' ')});continue;}
  if(l.includes('|')&&i+1<lines.length&&/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i+1])){const headers=cells(l),rows=[];i+=2;while(i<lines.length&&lines[i].trim()&&lines[i].includes('|'))rows.push(cells(lines[i++]));out.push({kind:'table',headers,rows});continue;}
  const parts=[l];i++;while(i<lines.length&&lines[i].trim()&&kind(lines[i])==='paragraph')parts.push(lines[i++]);out.push({kind:'paragraph',text:parts.map((p,n)=>n<parts.length-1&&/ {2,}$/.test(p)?p.trimEnd()+'\n':p+(n<parts.length-1?' ':'')).join('')});
 }
 return out;
}
const typstLiteral=s=>'#text('+JSON.stringify(s)+')';
function markdownToTypst(source,from,to,known=[]){
 const warnings=[];
 const inline=s=>mdInline(s).map(t=>{
  if(t.kind==='break')return '#linebreak()';
  if(t.kind==='strong')return '#strong['+typstLiteral(t.text)+']';
  if(t.kind==='em')return '#emph['+typstLiteral(t.text)+']';
  if(t.kind==='code')return '#raw('+JSON.stringify(t.text)+')';
  if(t.kind==='link'){if(/^(https?:\/\/|mailto:)/i.test(t.url))return '#link('+JSON.stringify(t.url)+')['+typstLiteral(t.text)+']';warnings.push('Relativer Link als Text: '+t.url);return typstLiteral(t.text+' ('+t.url+')');}
  if(t.kind==='image'){const p=projectPath(from,t.url);if(p&&known.includes(p)&&imageMedia.test(p))return '#image('+JSON.stringify(typstRelative(to,p))+', alt: '+JSON.stringify(t.text)+')';warnings.push('Bild nicht lokal verfügbar: '+t.url);return typstLiteral('[Bild: '+t.text+']');}
  return typstLiteral(t.text);
 }).join('');
 const blocks=markdownBlocks(source).map(b=>{
  if(b.kind==='heading')return '='.repeat(b.level)+' '+inline(b.text);
  if(b.kind==='code')return '#raw('+JSON.stringify(b.text)+', block: true'+(/^[\w+-]{1,30}$/.test(b.lang)?', lang: '+JSON.stringify(b.lang):'')+')';
  if(b.kind==='rule')return '#line(length: 100%)';
  if(b.kind==='quote')return '#quote(block: true)['+inline(b.text)+']';
  if(b.kind==='list'||b.kind==='enum')return b.items.map(t=>(b.kind==='list'?'- ':'+ ')+inline(t)).join('\n');
  if(b.kind==='table'){const n=b.headers.length,rows=b.rows.map(r=>Array.from({length:n},(_,i)=>r[i]||''));return '#table(columns: '+n+', table.header('+b.headers.map(t=>'['+inline(t)+']').join(', ')+')'+(rows.length?', '+rows.flat().map(t=>'['+inline(t)+']').join(', '):'')+')';}
  return inline(b.text);
 });
 return {source:blocks.join('\n\n')+'\n',warnings};
}
function mdFormat(action,text,url=''){
 const t=text||'Text';
 if(action==='strong')return '**'+t+'**';if(action==='emph')return '*'+t+'*';
 if(action==='list'||action==='enum')return (text?text.split('\n'):['Erster Punkt','Zweiter Punkt']).map((v,i)=>(action==='list'?'- ':(i+1)+'. ')+v).join('\n');
 if(action==='linebreak')return text+'  \n';if(action==='link')return '['+(text||'Linktext')+']('+url+')';
 if(action==='image')return '!['+(text||'Alternativtext')+']('+url+')';
 if(action==='table')return '| Spalte 1 | Spalte 2 |\n| --- | --- |\n| Inhalt | Inhalt |';return null;
}
const bytesLabel=n=>n<1024?n+' B':n<1024**2?(n/1024).toFixed(1)+' KiB':(n/1024**2).toFixed(2)+' MiB';
function imageMime(p){const e=p.split('.').at(-1).toLowerCase();return e==='svg'?'image/svg+xml':e==='jpg'||e==='jpeg'?'image/jpeg':'image/'+e;}
let mdTimer=null,mdGeneration=0,mdURLs=[],mdImageBudget=0;
function clearMdURLs(){for(const u of mdURLs)URL.revokeObjectURL(u);mdURLs=[];}
function appendMdInline(host,text,generation){
 for(const t of mdInline(text)){
  if(t.kind==='text'){host.append(document.createTextNode(t.text));continue;}
  if(t.kind==='break'){host.append(document.createElement('br'));continue;}
  if(t.kind==='image'){
   const p=projectPath(current,t.url),img=document.createElement('img');img.alt=t.text||'Bild';img.title=t.url;
   if(p&&mdImageBudget<16&&tree.some(e=>e.type==='file'&&e.path===p&&e.size<=2*1024*1024)&&imageMedia.test(p)){mdImageBudget++;
    host.append(img);void request(base()+'/file?raw=1&path='+encodeURIComponent(p)).then(r=>r.blob()).then(b=>{if(generation!==mdGeneration)return;const u=URL.createObjectURL(new Blob([b],{type:imageMime(p)}));mdURLs.push(u);img.src=u;}).catch(()=>{img.replaceWith(document.createTextNode('[Bild nicht verfügbar: '+t.text+']'));});
   }else host.append(document.createTextNode('[Bild: '+t.text+' – nicht lokal verfügbar oder Vorschaugrenze erreicht]'));continue;
  }
  const el=document.createElement(t.kind==='strong'?'strong':t.kind==='em'?'em':t.kind==='code'?'code':'span');el.textContent=t.text;if(t.kind==='link'){el.title=t.url;el.className='md-link';}host.append(el);
 }
}
function refreshMarkdown(){
 clearTimeout(mdTimer);const md=markdownFile(current)&&!!tabs.get(current);
 $('markdownPreview').hidden=!md;$('previewArea').hidden=md;$('previewTitle').textContent=md?'Markdown-Vorschau':'PDF-Vorschau';$('mdConvert').hidden=!md;
 if(md)$('previewState').textContent='Live-Vorschau';else $('previewState').textContent=pdfUrl?(dirty()?'Älterer Stand':'PDF vorhanden'):'Keine Vorschau';
 const generation=++mdGeneration;clearMdURLs();if(!md){$('markdownPreview').replaceChildren();return;}
 mdTimer=setTimeout(()=>{
  const host=$('markdownPreview');host.replaceChildren();mdImageBudget=0;
  for(const b of markdownBlocks(tabs.get(current)?.value||'').slice(0,2000)){
   if(b.kind==='code'){const pre=document.createElement('pre'),code=document.createElement('code');code.textContent=b.text;pre.append(code);host.append(pre);continue;}
   if(b.kind==='rule'){host.append(document.createElement('hr'));continue;}
   if(b.kind==='list'||b.kind==='enum'){const list=document.createElement(b.kind==='list'?'ul':'ol');for(const t of b.items){const li=document.createElement('li');appendMdInline(li,t,generation);list.append(li);}host.append(list);continue;}
   if(b.kind==='table'){const table=document.createElement('table');for(const [i,row] of [b.headers,...b.rows].entries()){const tr=document.createElement('tr');for(const t of row){const cell=document.createElement(i?'td':'th');appendMdInline(cell,t,generation);tr.append(cell);}table.append(tr);}host.append(table);continue;}
   const el=document.createElement(b.kind==='heading'?'h'+b.level:b.kind==='quote'?'blockquote':'p');appendMdInline(el,b.text,generation);host.append(el);
  }
 },180);
}
async function convertMarkdown(){
 const from=current,t=tabs.get(from);if(!t||!markdownFile(from))return;const target=ask('Typst-Zieldatei (im aktuellen Projekt; Original bleibt erhalten)',from.replace(/\.md$/i,'.typ'));if(!target)return;if(!target.endsWith('.typ'))throw Error('Zieldatei muss auf .typ enden');
 const result=markdownToTypst(t.value,from,target,tree.filter(e=>e.type==='file').map(e=>e.path));if(result.warnings.length&&!confirm('Hinweise zur Konvertierung:\n'+result.warnings.slice(0,12).join('\n')+'\n\nTrotzdem konvertieren?'))return;
 await saveAll();await api(base()+'/file','POST',{path:target,source:result.source});await refresh();await openFile(target);status('Markdown konvertiert: '+target+' · Original erhalten');
 if(main&&main!==target&&confirm('Konvertierte Datei am Ende der Hauptdatei mit #include einbinden?')){
  await openFile(main);const t=tabs.get(main),next=t.value+'\n\n#include '+JSON.stringify(typstRelative(main,target))+'\n';
  if(editor?.getModel()){const m=editor.getModel();m.pushStackElement();m.pushEditOperations(null,[{range:m.getFullModelRange(),text:next}],()=>null);m.pushStackElement();}else{$('fallback').value=next;change(next);}status('Konvertierte Datei in Hauptdatei eingebunden');
 }
 schedule();
}
function installMarkdownCompletion(m){
 m.languages.registerCompletionItemProvider('markdown',{provideCompletionItems(model,pos){
  const word=model.getWordUntilPosition(pos),r=new m.Range(pos.lineNumber,word.startColumn,pos.lineNumber,word.endColumn),K=m.languages.CompletionItemKind.Snippet,S=m.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  return {suggestions:[['Überschrift','## ${1:Titel}'],['Link','[${1:Text}](${2:https://})'],['Bild','![${1:Alt}](${2:bild.png})'],['Tabelle','| ${1:A} | ${2:B} |\n| --- | --- |\n| ${3:Text} | ${4:Text} |'],['Codeblock','\x60\x60\x60${1:typst}\n$0\n\x60\x60\x60']].map(([label,insertText])=>({label,kind:K,insertText,insertTextRules:S,range:r}))};
 }});
}
const mediaState={data:null,selected:new Set(),detail:null,url:null,list:false,generation:0,thumbs:[],thumbGeneration:0};
function mediaMessage(s){$('mediaMessage').textContent=s;}
function clearMediaDetail(){mediaState.generation++;mediaState.detail=null;if(mediaState.url)URL.revokeObjectURL(mediaState.url);mediaState.url=null;$('mediaImage').removeAttribute('src');$('mediaImage').hidden=true;$('mediaTextPreview').hidden=true;$('mediaTextPreview').textContent='';$('mediaDetail').hidden=true;}
function clearThumbs(){mediaState.thumbGeneration++;for(const u of mediaState.thumbs)URL.revokeObjectURL(u);mediaState.thumbs=[];}
function mediaDest(name){const folder=$('mediaFolder').value;return (folder?folder+'/':'')+name;}
function mediaFiltered(){
 const d=mediaState.data;if(!d)return [];const folder=$('mediaFolder').value,q=$('mediaQuery').value.toLowerCase(),k=$('mediaKind').value,sort=$('mediaSort').value;
 let a=d.files.filter(e=>(!folder||e.path.startsWith(folder+'/'))&&(!q||e.path.toLowerCase().includes(q))&&(!k||e.kind===k));
 if(sort==='unused')a=a.filter(e=>!e.references.length&&!/\.(typ|md)$/i.test(e.path));if(sort==='duplicates')a=a.filter(e=>e.duplicates.length);
 return a.sort((a,b)=>sort==='size'?b.size-a.size:a.path.localeCompare(b.path,'de'));
}
function renderMedia(){
 const d=mediaState.data;if(!d)return;clearThumbs();const generation=mediaState.thumbGeneration,stats=$('mediaStats');stats.replaceChildren();
 const summary=document.createElement('strong');summary.textContent='Projekt: '+bytesLabel(d.projectBytes)+' / '+bytesLabel(d.projectLimit)+' · Arbeitsbereich: '+bytesLabel(d.workspaceBytes)+' / '+bytesLabel(d.workspaceLimit);stats.append(summary);
 const progress=document.createElement('progress');progress.max=d.projectLimit;progress.value=d.projectBytes;progress.setAttribute('aria-label','Projektspeicher');stats.append(progress);
 const cats=document.createElement('div');cats.textContent='Bilder '+bytesLabel(d.categories.image)+' · PDF '+bytesLabel(d.categories.pdf)+' · Daten '+bytesLabel(d.categories.data)+' · Texte '+bytesLabel(d.categories.text)+' · Sonstiges '+bytesLabel(d.categories.other)+' · '+d.duplicateGroups.length+' Dublettengruppe(n)';stats.append(cats);
 const host=$('mediaItems');host.replaceChildren();host.classList.toggle('media-list',mediaState.list);
 const rows=mediaFiltered();if(!rows.length)host.textContent='Keine passenden Medien.';let thumbnails=0;
 for(const e of rows){const row=document.createElement('div');row.className='media-card';const check=document.createElement('input');check.type='checkbox';check.checked=mediaState.selected.has(e.path);check.setAttribute('aria-label',e.path+' auswählen');check.onchange=()=>{check.checked?mediaState.selected.add(e.path):mediaState.selected.delete(e.path);};const b=document.createElement('button');b.type='button';b.className='media-name';b.textContent=(e.kind==='image'?'▧ ':e.kind==='pdf'?'PDF ':e.kind==='data'?'▦ ':'▤ ')+e.path;b.title=e.path;b.onclick=()=>void task(()=>showMediaDetail(e));const meta=document.createElement('small');meta.textContent=bytesLabel(e.size)+' · '+e.references.length+(e.references.length>=20?'+':'')+' Verweis(e)'+(e.duplicates.length?' · Dublette':'');row.append(check,b,meta);
  if(!mediaState.list&&e.kind==='image'&&e.size<=512*1024&&thumbnails++<16){const img=document.createElement('img');img.className='media-thumb';img.alt='';row.append(img);void request(base()+'/file?raw=1&path='+encodeURIComponent(e.path)).then(r=>r.blob()).then(blob=>{if(generation!==mediaState.thumbGeneration)return;const u=URL.createObjectURL(new Blob([blob],{type:imageMime(e.path)}));mediaState.thumbs.push(u);img.src=u;}).catch(()=>img.remove());}
  host.append(row);
 }
}
async function loadMedia(){
 const old=$('mediaFolder').value;mediaState.data=await api(base()+'/media');const s=$('mediaFolder');s.replaceChildren(new Option('Projektwurzel / alle Ordner',''));for(const p of mediaState.data.folders)s.add(new Option(p,p));if([...s.options].some(o=>o.value===old))s.value=old;
 mediaState.selected=new Set([...mediaState.selected].filter(p=>mediaState.data.files.some(e=>e.path===p)));renderMedia();
}
async function openMedia(){if(!project)return;await saveAll();clearMediaDetail();mediaState.selected.clear();$('mediaFolder').replaceChildren(new Option('Projektwurzel / alle Ordner',''));mediaMessage('');await loadMedia();$('mediaDialog').showModal();}
async function uploadMediaFiles(files,dir){
 let added=0,duplicates=0,errors=[];
 for(const file of files){try{if(!supportedMedia.test(file.name))throw Error('Nicht unterstütztes Dateiformat');const r=await api(base()+'/media','POST',{path:(dir?dir+'/':'')+file.name,base64:await base64(file)});if(r.duplicate){duplicates++;errors.push(file.name+' → bereits vorhanden: '+r.paths.join(', '));}else added++;}catch(e){errors.push(file.name+': '+e.message);}}
 await refresh();if($('mediaDialog').open)await loadMedia();if(added)stale();const msg=added+' gespeichert · '+duplicates+' Dubletten'+(errors.length?' · '+errors.join(' | '):'');mediaMessage(msg);status(msg,errors.length>duplicates);if(added)schedule();
}
async function showMediaDetail(e){
 clearMediaDetail();mediaState.detail=e;const generation=mediaState.generation;$('mediaDetailName').textContent=e.path;$('mediaDetail').hidden=false;
 $('mediaRefs').textContent=(e.references.length?'Statische Referenzen: '+e.references.map(r=>r.file+':'+r.line).join(', '):'Keine statischen Referenzen erkannt.')+(e.duplicateCount?' · '+e.duplicateCount+' identische Datei(en): '+e.duplicates.join(', ')+(e.duplicateCount>e.duplicates.length?' …':''):'');
 $('mediaOpenFile').disabled=!textFile(e.path);$('mediaInsert').disabled=!(current.endsWith('.typ')||markdownFile(current));
 if(e.kind==='image'){const blob=await (await request(base()+'/file?raw=1&path='+encodeURIComponent(e.path))).blob();if(generation!==mediaState.generation)return;mediaState.url=URL.createObjectURL(new Blob([blob],{type:imageMime(e.path)}));$('mediaImage').src=mediaState.url;$('mediaImage').hidden=false;}
 else if(textFile(e.path)&&e.size<=65536){const t=await api(base()+'/file?path='+encodeURIComponent(e.path));if(generation!==mediaState.generation)return;$('mediaTextPreview').textContent=t.source.slice(0,20000);$('mediaTextPreview').hidden=false;}
}
function insertMediaCode(e){
 if(!e||!current||e.path===current)return;const rel=typstRelative(current,e.path),s=getEditorSelection();
 if(markdownFile(current)){s.replace(imageMedia.test(e.path)?mdFormat('image',s.text,rel):mdFormat('link',s.text||e.path,rel));return;}
 if(!current.endsWith('.typ'))return;
 let code;
 if(e.kind==='image'||e.kind==='pdf'){const w=prompt('Breite in Prozent (10–100)','80');if(w===null)return;const n=Number(w);if(!Number.isFinite(n)||n<10||n>100)throw Error('Ungültige Breite');const cap=prompt('Bildunterschrift',s.text||'Abbildung');if(cap===null)return;const alt=prompt('Alternativtext',cap);if(alt===null)return;code='#figure(image('+JSON.stringify(rel)+', width: '+n+'%, alt: '+JSON.stringify(alt)+'), caption: ['+typstLiteral(cap)+'])';}
 else if(e.path.endsWith('.typ'))code='#include '+JSON.stringify(rel);
 else{const ext=e.path.split('.').at(-1).toLowerCase(),fn={csv:'csv',json:'json',xml:'xml',yaml:'yaml',yml:'yaml',toml:'toml',bib:'bibliography'}[ext]||'read';code='#'+fn+'('+JSON.stringify(rel)+')';}
 s.replace(code);
}
function initMedia030(){
 $('mediaOpen').onclick=()=>void task(openMedia);$('mediaClose').onclick=()=>$('mediaDialog').close();$('mediaDialog').addEventListener('close',()=>{clearMediaDetail();clearThumbs();});
 $('mediaRefresh').onclick=()=>void task(async()=>{await saveAll();await loadMedia();});$('mediaUpload').onclick=()=>$('mediaFileInput').click();
 $('mediaFileInput').onchange=()=>{const fs=[...$('mediaFileInput').files];$('mediaFileInput').value='';void task(()=>uploadMediaFiles(fs,$('mediaFolder').value));};
 $('mediaDrop').ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';};$('mediaDrop').ondrop=e=>{e.preventDefault();void task(()=>uploadMediaFiles([...e.dataTransfer.files],$('mediaFolder').value));};
 $('mediaDialog').addEventListener('paste',e=>{const files=[...e.clipboardData.files];if(!files.length)return;e.preventDefault();void task(()=>uploadMediaFiles(files,$('mediaFolder').value));});
 $('mediaNewFolder').onclick=()=>void task(async()=>{const name=ask('Neuer Ordner',mediaDest('medien'));if(!name)return;await api(base()+'/folder','POST',{path:name});await refresh();await loadMedia();$('mediaFolder').value=name;renderMedia();});
 $('mediaURL').onclick=()=>void task(async()=>{const url=ask('Öffentliche HTTPS-Adresse');if(!url)return;let suggestion='datei.png';try{suggestion=decodeURIComponent(new URL(url).pathname.split('/').at(-1))||suggestion;}catch{}const name=ask('Zieldateiname mit Endung',suggestion);if(!name)return;const r=await api(base()+'/media','POST',{path:mediaDest(name),url});mediaMessage(r.duplicate?'Bereits vorhanden: '+r.paths.join(', '):'Importiert: '+r.path);await refresh();await loadMedia();if(r.saved)schedule();});
 $('mediaCopyProject').onclick=()=>void task(async()=>{const list=(await api('/api/projects')).projects.filter(x=>x.id!==project);if(!list.length){mediaMessage('Keine weiteren Projekte im Arbeitsbereich');return;}const id=ask('Quellprojekt:\n'+list.map(x=>x.id).join('\n'),list[0].id);if(!id||!list.some(x=>x.id===id))return;const files=(await api('/api/projects/'+encodeURIComponent(id)+'/tree')).files.filter(e=>e.type==='file'&&supportedMedia.test(e.path));if(!files.length){mediaMessage('Keine Medien im Quellprojekt');return;}const p=ask('Quelldatei:\n'+files.slice(0,50).map(e=>e.path).join('\n'),files[0].path);if(!p||!files.some(e=>e.path===p))return;const name=ask('Zieldateiname',p.split('/').at(-1));if(!name)return;const r=await api(base()+'/media','POST',{path:mediaDest(name),fromProject:id,fromPath:p});mediaMessage(r.duplicate?'Bereits vorhanden: '+r.paths.join(', '):'Kopiert: '+r.path);await refresh();await loadMedia();if(r.saved)schedule();});
 let mediaFilterTimer=null;for(const id of ['mediaFolder','mediaQuery','mediaKind','mediaSort'])$(id).oninput=()=>{clearTimeout(mediaFilterTimer);mediaFilterTimer=setTimeout(()=>{if($('mediaDialog').open)renderMedia();},250);};
 $('mediaView').onclick=()=>{mediaState.list=!mediaState.list;renderMedia();};$('mediaAll').onclick=()=>{const rows=mediaFiltered(),all=rows.every(e=>mediaState.selected.has(e.path));for(const e of rows)all?mediaState.selected.delete(e.path):mediaState.selected.add(e.path);renderMedia();};
 $('mediaDelete').onclick=()=>void task(async()=>{if(!mediaState.selected.size)return;await saveAll();await loadMedia();const files=mediaState.data.files.filter(e=>mediaState.selected.has(e.path));if(!files.length)return;const used=files.filter(e=>e.references.length);if(!confirm(files.length+' Datei(en) endgültig löschen?'+(used.length?'\nWARNUNG: '+used.length+' Datei(en) werden statisch referenziert.':'')+'\nDynamische Referenzen können fehlen.'))return;for(const e of files){await api(base()+'/file','DELETE',{path:e.path});if(tabs.has(e.path))closeTab(e.path);}clearMediaDetail();mediaState.selected.clear();await refresh();await loadMedia();stale();schedule();});
 $('mediaDetailClose').onclick=clearMediaDetail;
 $('mediaDownload').onclick=()=>void task(async()=>{const e=mediaState.detail;if(e)download(await (await request(base()+'/file?raw=1&path='+encodeURIComponent(e.path))).blob(),e.path.split('/').at(-1));});
 $('mediaOpenFile').onclick=()=>{const e=mediaState.detail;if(e&&textFile(e.path)&&!active){$('mediaDialog').close();void task(()=>openFile(e.path));}};
 $('mediaInsert').onclick=()=>{const e=mediaState.detail;if(e&&!active){$('mediaDialog').close();try{insertMediaCode(e);}catch(err){status(err.message,true);}}};
 $('mediaRename').onclick=()=>void task(async()=>{const e=mediaState.detail;if(!e)return;const to=ask('Neuer Projektpfad (Zielordner muss existieren)',e.path);if(!to||to===e.path)return;await saveAll();await loadMedia();const fresh=mediaState.data.files.find(x=>x.path===e.path);if(!fresh)return;if(fresh.references.length&&!confirm('Datei wird referenziert. Pfade in den betroffenen Dokumenten müssen nach dem Verschieben geprüft werden:\n'+fresh.references.map(r=>r.file+':'+r.line).join('\n')+'\nFortfahren?'))return;await api(base()+'/move','POST',{from:e.path,to});if(tabs.has(e.path))closeTab(e.path);clearMediaDetail();await refresh();await loadMedia();mediaMessage('Verschoben. Referenzen ggf. anpassen.');schedule();});
 $('mdConvert').onclick=()=>void task(convertMarkdown);
 $('studio').addEventListener('paste',e=>{if($('mediaDialog').open||active||!project)return;const files=[...e.clipboardData.files];if(!files.length)return;e.preventDefault();void task(()=>uploadMediaFiles(files,parent().replace(/\/$/,'')));});
}
// END MEDIA EDITOR 030


// BEGIN STYLE UI 035
const styleUI={styles:[],installed:false,editing:null,urls:[],generation:0};
const styleMessage=s=>$('stylesMessage').textContent=s;
function clearStylePreviews(){styleUI.generation++;for(const u of styleUI.urls)URL.revokeObjectURL(u);styleUI.urls=[];}
function styleGroups(){const s=$('styleGroup'),old=s.value;s.replaceChildren(new Option('Alle Gruppen',''));for(const g of [...new Set(styleUI.styles.map(x=>x.group))])s.add(new Option(g,g));if([...s.options].some(o=>o.value===old))s.value=old;}
function styleButton(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;}
function renderStyles(){
 clearStylePreviews();const generation=styleUI.generation,host=$('styleGallery'),q=$('styleQuery').value.toLowerCase(),group=$('styleGroup').value;
 host.replaceChildren();
 const visible=styleUI.styles.filter(s=>(!group||s.group===group)&&(!s.hidden||$('styleHidden').checked)&&(!$('styleFavorites').checked||s.favorite)&&(!q||(s.label+' '+s.id+' '+s.group).toLowerCase().includes(q)));
 const previews=[];
 for(const g of [...new Set(visible.map(s=>s.group))]){
  const details=document.createElement('details');details.open=true;const sum=document.createElement('summary');sum.textContent=g;details.append(sum);const grid=document.createElement('div');grid.className='style-grid';
  for(const s of visible.filter(x=>x.group===g)){
   const card=document.createElement('article');card.className='style-card';const image=document.createElement('img');image.alt='Typst-Vorschau: '+s.label;image.hidden=true;
   const fallback=document.createElement('div');fallback.className='style-placeholder';fallback.style.background=s.background;fallback.style.color=s.accent;fallback.style.borderColor=s.accent;fallback.textContent=(s.showIcon?s.icon+' ':'')+s.label;
   const title=document.createElement('strong');title.textContent=s.label;const code=document.createElement('code');code.textContent='#'+s.id+'[...]';
   const actions=document.createElement('div');actions.className='media-controls';
   actions.append(styleButton('Einfügen',()=>{if(!active)void task(()=>applyStyle(s));}),styleButton('Bearbeiten',()=>editStyle(s)),styleButton(s.favorite?'★':'☆',()=>void task(()=>storeStyles(styleUI.styles.map(x=>x.id===s.id?{...x,favorite:!x.favorite}:x)))),styleButton('Kopie',()=>editStyle({...s,id:s.id.slice(0,41)+'-kopie',label:s.label+' Kopie'},true)),styleButton('Löschen',()=>void task(async()=>{if(confirm('Stil '+s.label+' entfernen? Bestehende Aufrufe können danach fehlschlagen.'))await storeStyles(styleUI.styles.filter(x=>x.id!==s.id));})));
   card.append(fallback,image,title,code,actions);grid.append(card);previews.push({s,image,fallback});
  }details.append(grid);host.append(details);
 }
 if(!visible.length)host.textContent='Keine passenden Stile.';
 const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);const job=previews.find(x=>x.fallback===entry.target);if(job)queueStylePreview(job,generation);}}, {root:host,rootMargin:'100px'});
 for(const job of previews)observer.observe(job.fallback);
 styleUI.observer?.disconnect();styleUI.observer=observer;
}
let previewChain=Promise.resolve();
function queueStylePreview(job,generation){previewChain=previewChain.catch(()=>{}).then(async()=>{
 if(generation!==styleUI.generation||!$('stylesDialog').open)return;
 try{const r=await request(base()+'/style-preview?id='+encodeURIComponent(job.s.id));const blob=await r.blob();if(generation!==styleUI.generation)return;const u=URL.createObjectURL(blob);styleUI.urls.push(u);job.image.src=u;job.image.hidden=false;job.fallback.hidden=true;}
 catch(e){if(generation===styleUI.generation)job.fallback.title='Vorschau nicht verfügbar: '+e.message;}
});}
async function openStyles(){await saveAll();const r=await api(base()+'/styles');styleUI.styles=r.styles;styleUI.installed=r.installed;styleUI.custom=!!r.custom;$('styleEdit').hidden=true;styleGroups();$('stylesDialog').showModal();styleMessage(r.custom?'Individuelle stile.typ ohne verwaltete Konfiguration – wird nicht überschrieben.':r.installed?'Projektbibliothek':'Grundbestand');renderStyles();}
async function storeStyles(styles){
 if(styleUI.custom)throw Error('Individuelle stile.typ bleibt unverändert. Bitte die eigene Datei sichern und umbenennen.');
 await saveAll();const r=await api(base()+'/styles','PUT',{styles});styleUI.styles=r.styles;styleUI.installed=true;
 for(const p of ['stile.typ','stile.json'])if(tabs.has(p))closeTab(p);
 await refresh();styleGroups();renderStyles();styleMessage('Stilbibliothek gespeichert');stale();
}
const styleFields={id:'styleId',label:'styleLabel',group:'styleGroupName',icon:'styleIcon',iconSet:'styleIconSet',iconShape:'styleIconShape',accent:'styleAccent',background:'styleBackground',color:'styleColor',font:'styleFont',size:'styleSize',weight:'styleWeight',stroke:'styleStroke',radius:'styleRadius',padding:'stylePadding',spacing:'styleSpacing',heading:'styleHeading',showIcon:'styleShowIcon',numbered:'styleNumbered',teacher:'styleTeacher',breakable:'styleBreakable',field:'styleField',hidden:'styleHiddenEdit'};
function editStyle(s,isNew=false){
 styleUI.editing=isNew?null:s.id;styleUI.editingFavorite=!!s.favorite;
 for(const [k,id] of Object.entries(styleFields)){const el=$(id);if(el.type==='checkbox')el.checked=!!s[k];else el.value=s[k]??(k==='iconSet'?'symbol':k==='iconShape'?'info':'');}
 $('styleId').readOnly=!isNew;$('styleEdit').hidden=false;$('styleEdit').scrollIntoView({block:'start'});
 $('styleFontNames').replaceChildren(...fontNames.map(n=>new Option(n)));
}
function styleFromForm(){const s={favorite:styleUI.editingFavorite};for(const [k,id] of Object.entries(styleFields)){const el=$(id);s[k]=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value;}return s;}
function styleInsertion(s,body,options={}){
 const args=[];if(options.punkte>0)args.push('punkte: '+options.punkte);if(options.dauer)args.push('dauer: '+JSON.stringify(options.dauer));if(options.sozialform)args.push('sozialform: '+JSON.stringify(options.sozialform));if(options.niveau)args.push('niveau: '+JSON.stringify(options.niveau));if(s.field)args.push('zeilen: '+(options.zeilen||3));
 return '#'+s.id+(args.length?'('+args.join(', ')+')':'')+'['+(body||(s.field?'':'Text'))+']';
}
async function applyStyle(s){
 if(!current.endsWith('.typ')||current==='stile.typ'){styleMessage('Bitte zuerst eine Typst-Inhaltsdatei öffnen.');return;}
 const file=current,selection=getEditorSelection(),opts={};
 if(s.numbered){const p=prompt('Punkte (0 = keine)','0');if(p===null)return;opts.punkte=Number(p);if(!Number.isInteger(opts.punkte)||opts.punkte<0||opts.punkte>10000)throw Error('Ungültige Punkte');opts.dauer=prompt('Bearbeitungszeit (optional)','')||'';opts.sozialform=prompt('Sozialform (optional)','')||'';opts.niveau=prompt('Niveau (optional)','')||'';}
 if(s.field){const n=prompt('Anzahl Schreiblinien','3');if(n===null)return;opts.zeilen=Number(n);if(!Number.isInteger(opts.zeilen)||opts.zeilen<1||opts.zeilen>30)throw Error('1–30 Zeilen erforderlich');}
 if(styleUI.custom)throw Error('Individuelle stile.typ: Befehle bitte direkt im Quellcode verwenden.');if(!styleUI.installed)await storeStyles(styleUI.styles);
 const t=tabs.get(file),source=t.value,imp='#import '+JSON.stringify(typstRelative(file,'stile.typ'))+': *';
 const has=source.split('\n').some(l=>l.trim()===imp),model=editor?.getModel();
 if(model&&current===file){const range=editor.getSelection(),code=styleInsertion(s,model.getValueInRange(range),opts);model.pushStackElement();model.pushEditOperations(null,[{range,text:code}],()=>null);if(!has)model.pushEditOperations(null,[{range:new monaco.Range(1,1,1,1),text:imp+'\n'}],()=>null);model.pushStackElement();}
 else if(current===file){selection.replace(styleInsertion(s,selection.text,opts));if(!has){$('fallback').value=imp+'\n'+$('fallback').value;change($('fallback').value);}}
 $('stylesDialog').close();status('Logischer Stil eingefügt: '+s.label);schedule();
}
function initStyles035(){
 $('stylesOpen').onclick=()=>void task(openStyles);$('stylesClose').onclick=()=>$('stylesDialog').close();$('stylesDialog').addEventListener('close',()=>{clearStylePreviews();styleUI.observer?.disconnect();});
 for(const id of ['styleQuery','styleGroup','styleFavorites','styleHidden'])$(id).oninput=renderStyles;
 $('styleEditClose').onclick=()=>$('styleEdit').hidden=true;
 $('styleNew').onclick=()=>editStyle({...styleUI.styles[0],id:'eigener-stil',label:'Eigener Stil',group:$('styleGroup').value||'Eigene Stile',favorite:false,numbered:false,teacher:false,field:false,hidden:false},true);
 $('styleSetApply').onclick=()=>void task(async()=>{const set=$('styleSetAll').value;if(confirm('Icon-Set auf alle Stile des Projekts anwenden?'))await storeStyles(styleUI.styles.map(s=>({...s,iconSet:set,showIcon:set!=='none'})));});
 $('styleGroupRename').onclick=()=>void task(async()=>{const old=$('styleGroup').value;if(!old){styleMessage('Bitte eine Gruppe auswählen');return;}const name=ask('Neuer Gruppenname',old);if(name)await storeStyles(styleUI.styles.map(s=>s.group===old?{...s,group:name}:s));});
 $('styleForm').onsubmit=e=>{e.preventDefault();void task(async()=>{const s=styleFromForm();if(styleUI.editing===null&&styleUI.styles.some(x=>x.id===s.id))throw Error('Stilname existiert bereits');await storeStyles(styleUI.editing===null?[...styleUI.styles,s]:styleUI.styles.map(x=>x.id===styleUI.editing?s:x));$('styleEdit').hidden=true;});};
 $('styleExport').onclick=()=>download(new Blob([JSON.stringify({version:1,styles:styleUI.styles},null,2)],{type:'application/json'}),'stile.json');
 $('styleImport').onclick=()=>$('styleImportFile').click();
 $('styleImportFile').onchange=()=>{const f=$('styleImportFile').files[0];$('styleImportFile').value='';if(!f)return;void task(async()=>{if(f.size>256*1024)throw Error('Stilbibliothek zu groß');const d=JSON.parse(await f.text());if(!Array.isArray(d.styles))throw Error('Ungültige Stilbibliothek');if(confirm('Stile mit gleichen Befehlsnamen ersetzen und neue ergänzen?')){const m=new Map(styleUI.styles.map(s=>[s.id,s]));for(const s of d.styles)m.set(s.id,s);await storeStyles([...m.values()]);}});};
 $('studioMode').onchange=()=>{setPreview(null);if(project&&main)void task(compile);};
}
// END STYLE UI 035


// BEGIN ACCOUNT UI 036
let resetToken='';
function passwordRules036(s){return [...s].length>=8&&new TextEncoder().encode(s).length<=512&&[/\p{Lu}/u,/\p{Ll}/u,/\p{Nd}/u,/[^\p{L}\p{N}\s]/u].filter(r=>r.test(s)).length>=3;}
async function enterAccount036(){
 cookieLogin=true;token='';
 try{const r=await api('/api/status');identity=await api('/api/me');if(!identity.account)throw Error('Keine Sitzung');const list=await loadProjects();$('connection').textContent=identity.workspace.name+' · '+identity.name+' · '+r.typst;$('adminOpen').hidden=identity.role!=='admin';$('accountOpen').hidden=false;$('fontScopeLabel').hidden=true;$('fontMigrate041').hidden=identity.role!=='admin';$('login').hidden=true;$('studio').hidden=false;await switchProject(list[0]?.id||'');editor?.layout();}
 catch(e){cookieLogin=false;identity=null;$('login').hidden=false;$('studio').hidden=true;throw e;}finally{controls();}
}
const smtpFields={baseUrl:'smtpBaseUrl',host:'smtpHost',port:'smtpPort',mode:'smtpMode',user:'smtpUser',password:'smtpPassword',name:'smtpName',from:'smtpFrom',reply:'smtpReply'};
async function loadAccounts036(){
 const {users}=await api('/api/admin/accounts'),{smtp}=await api('/api/admin/smtp');const rows=$('accountRows');rows.replaceChildren();
 for(const u of users){if(u.type==='agent'){renderAgentAccount050(rows,u);continue;}const row=document.createElement('div');row.className='account-row';const info=document.createElement('span');info.textContent=u.name+' · E-Mail/Kennwort · '+u.email+' · '+(u.active?(u.hasPassword?'Aktiv':'Eingeladen'):'Gesperrt')+' · '+u.projects+' Projekte · '+bytesLabel(u.usedBytes)+' / '+u.limitMiB+' MiB · Letzte Anmeldung: '+(u.lastLogin?new Date(u.lastLogin).toLocaleString('de-DE'):'–');row.append(info);
 row.append(adminButton('Einladung / Reset',async()=>{await api('/api/admin/accounts/'+u.id+'/invite','POST',{});$('accountAdminStatus').textContent='E-Mail gesendet';}),adminButton('Limit',async()=>{const n=prompt('Speicherlimit (MiB)',u.limitMiB);if(n!==null){await api('/api/admin/accounts/'+u.id,'PATCH',{limitMiB:Number(n)});await loadAccounts036();}}));
 if(u.role!=='admin')row.append(adminButton(u.active?'Sperren':'Entsperren',async()=>{await api('/api/admin/accounts/'+u.id,'PATCH',{active:!u.active});await loadAccounts036();}),adminButton('Stilllegen',async()=>{if(prompt('Konto stilllegen, Projektdaten bleiben zur Sicherung erhalten. E-Mail zur Bestätigung eingeben:')===u.email){await api('/api/admin/accounts/'+u.id,'DELETE',{confirm:u.email});await loadAccounts036();}}));rows.append(row);}
 $('accountBootstrap').disabled=users.some(u=>u.role==='admin')||!!identity?.account;if($('accountBootstrap').disabled)$('accountBootstrap').checked=false;accountType050();
 if(smtp)for(const [k,id] of Object.entries(smtpFields))$(id).value=k==='password'?'':smtp[k]??'';
}
async function loadOwnKeys(){const {keys}=await api('/api/account/keys');const rows=$('ownKeys');rows.replaceChildren();for(const k of keys){const row=document.createElement('div');row.textContent=k.name+' · '+(k.active?'Aktiv':'Gesperrt');row.append(styleButton('Widerrufen',()=>void task(async()=>{if(confirm('Schlüssel widerrufen?')){await api('/api/account/keys','DELETE',{id:k.id});await loadOwnKeys();}})));rows.append(row);}}
function initAccounts036(){
 $('accountLogin').onsubmit=e=>{e.preventDefault();if(active)return;void task(async()=>{try{await api('/api/auth/login','POST',{email:$('loginEmail').value,password:$('loginPassword').value,remember:$('rememberLogin').checked});$('loginPassword').value='';await enterAccount036();$('loginError').textContent='';}catch(err){$('loginError').textContent=err.message;}});};
 $('forgotOpen').onclick=()=>{const email=prompt('E-Mail-Adresse',$('loginEmail').value);if(email)void task(async()=>{try{await api('/api/auth/forgot','POST',{email});$('loginError').textContent='Falls das Konto existiert, wurde ein Link angefordert.';}catch(e){$('loginError').textContent=e.message;}});};
 $('resetForm').onsubmit=e=>{e.preventDefault();void task(async()=>{const p=$('resetPassword').value;if(!passwordRules036(p)||p!==$('resetConfirm').value){$('loginError').textContent='Kennwortanforderungen oder Wiederholung nicht erfüllt.';return;}try{await api('/api/auth/reset','POST',{token:resetToken,password:p});resetToken='';$('resetPassword').value=$('resetConfirm').value='';$('resetForm').hidden=true;$('accountLogin').hidden=false;$('loginError').textContent='Kennwort gespeichert. Jetzt anmelden.';}catch(e){$('loginError').textContent=e.message;}});};
 $('resetPassword').oninput=()=>{$('passwordRules').textContent=passwordRules036($('resetPassword').value)?'Kennwort erfüllt die Anforderungen.':'Mindestens 8 Zeichen und 3 von 4 Zeichengruppen.';};
 $('accountCreate').onsubmit=e=>{e.preventDefault();void adminTask(createAccount050);};
 $('smtpForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{const d={};for(const [k,id] of Object.entries(smtpFields))d[k]=k==='port'?Number($(id).value):$(id).value;await api('/api/admin/smtp','PUT',d);$('smtpPassword').value='';$('accountAdminStatus').textContent='SMTP gespeichert';});};
 $('smtpTest').onclick=()=>void adminTask(async()=>{const to=prompt('Empfänger der Testmail',$('smtpFrom').value);if(to){await api('/api/admin/smtp/test','POST',{to});$('accountAdminStatus').textContent='Testmail gesendet';}});
 $('accountOpen').onclick=()=>void task(async()=>{$('ownKeySecret').textContent='';await loadOwnKeys();$('accountDialog').showModal();});$('accountClose').onclick=()=>$('accountDialog').close();$('accountDialog').addEventListener('close',()=>{$('ownKeySecret').textContent='';$('oldPassword').value=$('newPassword').value='';});
 $('ownKeyCreate').onclick=()=>void task(async()=>{const name=prompt('Bezeichnung','OpenClaw');if(name){const r=await api('/api/account/keys','POST',{name});$('ownKeySecret').textContent='Nur jetzt sichtbar: '+r.token;await loadOwnKeys();}});
 $('changePassword').onsubmit=e=>{e.preventDefault();void task(async()=>{const p=$('newPassword').value;if(!passwordRules036(p)){ $('accountStatus').textContent='Kennwortanforderungen nicht erfüllt';return;}try{await api('/api/account/password','POST',{oldPassword:$('oldPassword').value,password:p});location.reload();}catch(e){$('accountStatus').textContent=e.message;}});};
 const match=location.hash.match(/^#reset=([a-f0-9]{64})$/);if(match){resetToken=match[1];history.replaceState(null,'',location.pathname);$('accountLogin').hidden=true;$('resetForm').hidden=false;}else if(location.protocol==='https:'){void task(async()=>{try{await enterAccount036();}catch{}});}
}
// END ACCOUNT UI 036


// BEGIN PDF UI 037
function pdfNotice(s){$('pdfInspectorStatus').textContent=s;}
function resetPDF037(){pdfInspect.epoch++;if(pdfInspect.url)URL.revokeObjectURL(pdfInspect.url);pdfInspect.url=null;pdfInspect.revision='';pdfInspect.runs=[];pdfInspect.sourceFiles=null;pdfInspect.sourceRevision=-1;pdfInspect.font='';pdfInspect.family='';pdfInspect.selection='';$('pdfTextLayer').replaceChildren();$('pdfPageImage').removeAttribute('src');$('pdfDetectedFont').hidden=true;$('pdfFontSwap').disabled=true;$('pdfInteractive').hidden=true;$('pdfInspectOpen').hidden=true;}
function normalizePDFText(s){return String(s||'').normalize('NFKC').replace(/\u00ad/g,'').replace(/\s+/g,' ').trim();}
function sourceMatches037(files,needle){
 const q=normalizePDFText(needle);if(q.length<4)return [];
 const found=[];
 for(const file of files){let normalized='',offsets=[];const s=file.source;for(let i=0;i<s.length;i++){const ch=s[i].normalize('NFKC');if(/\s/.test(ch)){if(normalized&&!normalized.endsWith(' ')){normalized+=' ';offsets.push(i);}}else if(ch!=='\u00ad'){normalized+=ch;for(let k=0;k<ch.length;k++)offsets.push(i);}}
  let at=normalized.indexOf(q);while(at>=0){const offset=offsets[at],end=offsets[at+q.length-1]+1;found.push({path:file.path,offset,end,line:s.slice(0,offset).split('\n').length});if(found.length>20)return found;at=normalized.indexOf(q,at+1);}
 }return found;
}
function normalizePDFFont(s){return String(s||'').replace(/^[A-Z]{6}\+/,'').replace(/[^a-z0-9]/gi,'').toLowerCase();}
function matchPDFFont(name,available){const n=normalizePDFFont(name);if(!n)return '';const exact=available.filter(f=>normalizePDFFont(f)===n);if(exact.length===1)return exact[0];const reduced=n.replace(/(regular|normal|roman|medium|semibolditalic|bolditalic|boldoblique|semibold|bold|italic|oblique|light|black|psmt|mt)$/,'');const hits=available.filter(f=>normalizePDFFont(f)===reduced);return hits.length===1?hits[0]:'';}
function fontRules037(files,family){const out=[];for(const f of files){if(f.path==='stile.typ')continue;const re=/#(?:set\s+)?text\s*\([^()\n]*?\bfont\s*:\s*("(?:[^"\\]|\\.)*")/g;for(const m of f.source.matchAll(re)){let name;try{name=JSON.parse(m[1]);}catch{continue;}if(name!==family)continue;const start=m.index+m[0].lastIndexOf(m[1]);const line=f.source.slice(0,start).split('\n').length;const prefix=f.source.slice(f.source.lastIndexOf('\n',start-1)+1,m.index);if(prefix.includes('//'))continue;out.push({path:f.path,start,end:start+m[1].length,line,label:f.path+':'+line+' · '+m[0].slice(0,120),source:f.source});}}return out;}
async function pdfSources037(){
 if(pdfInspect.sourceRevision!==editorRevision037||dirty())throw Error('Bitte aktuellen Quelltext speichern und neu kompilieren.');
 if(pdfInspect.sourceFiles)return pdfInspect.sourceFiles;
 const files=[];let total=0;for(const e of tree.filter(e=>e.type==='file'&&e.path.endsWith('.typ')&&e.path!=='stile.typ').slice(0,100)){if(e.size>512*1024)continue;const r=await api(base()+'/file?path='+encodeURIComponent(e.path));total+=r.source.length;if(total>2*1024*1024)break;files.push({path:e.path,source:r.source});}pdfInspect.sourceFiles=files;return files;
}
function showNativePDF037(){pdfInspect.interactive=false;$('pdfInteractive').hidden=true;$('pdfFrame').hidden=!pdfUrl;$('pdfInspectOpen').hidden=!pdfUrl;}
async function startPDF037(){
 if(!pdfUrl||!project)return;const epoch=pdfInspect.epoch;pdfInspect.interactive=true;
 try{const info=await api(base()+'/pdf-info?mode='+encodeURIComponent($('studioMode').value));if(epoch!==pdfInspect.epoch)return;pdfInspect.revision=info.revision;pdfInspect.pages=info.pages;$('pdfPageNumber').max=String(info.pages);$('pdfPageCount').textContent='/ '+info.pages;$('pdfInteractive').hidden=false;$('pdfFrame').hidden=true;$('pdfInspectOpen').hidden=true;await loadPDFPage037(1);}
 catch(e){showNativePDF037();status('Interaktive Vorschau nicht verfügbar: '+e.message,true);}
}
function xmlPage037(xml){
 const doc=new DOMParser().parseFromString(xml,'application/xml');if(doc.querySelector('parsererror'))throw Error('PDF-Textdaten unlesbar');const p=doc.querySelector('page');if(!p)throw Error('PDF-Seite nicht gefunden');const width=Number(p.getAttribute('width')),height=Number(p.getAttribute('height'));if(!(width>0&&height>0))throw Error('Ungültige Seitengröße');
 const fonts=new Map([...doc.querySelectorAll('fontspec')].map(f=>[f.getAttribute('id'),{family:f.getAttribute('family')||'',size:Number(f.getAttribute('size'))||0}]));
 const runs=[...p.querySelectorAll('text')].slice(0,10000).map(t=>({text:t.textContent||'',font:fonts.get(t.getAttribute('font'))||{},left:Number(t.getAttribute('left')),top:Number(t.getAttribute('top')),width:Number(t.getAttribute('width')),height:Number(t.getAttribute('height'))})).filter(t=>t.text.trim()&&[t.left,t.top,t.width,t.height].every(Number.isFinite)&&t.width>0&&t.height>0);
 return {width,height,runs};
}
async function loadPDFPage037(n){
 if(!pdfInspect.revision)return;n=Math.max(1,Math.min(pdfInspect.pages,Math.trunc(n)||1));const epoch=++pdfInspect.epoch;pdfNotice('Lade PDF-Seite '+n+' …');
 const d=await api(base()+'/pdf-page?page='+n+'&revision='+encodeURIComponent(pdfInspect.revision)+'&mode='+encodeURIComponent($('studioMode').value));if(epoch!==pdfInspect.epoch||d.revision!==pdfInspect.revision)return;
 const page=xmlPage037(d.xml),sheet=$('pdfSheet'),layer=$('pdfTextLayer');layer.replaceChildren();if(pdfInspect.url)URL.revokeObjectURL(pdfInspect.url);
 const raw=atob(d.png),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));pdfInspect.url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));$('pdfPageImage').src=pdfInspect.url;
 sheet.style.aspectRatio=page.width+' / '+page.height;pdfInspect.runs=page.runs;
 for(const [i,t] of page.runs.entries()){const span=document.createElement('span');span.textContent=t.text;span.dataset.run=String(i);span.style.left=t.left/page.width*100+'%';span.style.top=t.top/page.height*100+'%';span.style.width=t.width/page.width*100+'%';span.style.height=t.height/page.height*100+'%';span.style.fontSize=Math.max(.5,t.height/page.width*100)+'cqw';span.style.fontFamily='sans-serif';layer.append(span);}
 pdfInspect.page=n;$('pdfPageNumber').value=String(n);$('pdfPrevious').disabled=n<=1;$('pdfNext').disabled=n>=pdfInspect.pages;pdfNotice('Doppelklick: Quelltext suchen · Markieren: Schrift erkennen');
}
function pdfRunsSelection037(){const s=window.getSelection();if(!s||!s.rangeCount||s.isCollapsed)return null;const range=s.getRangeAt(0),layer=$('pdfTextLayer');if(!layer.contains(range.startContainer)||!layer.contains(range.endContainer))return null;const spans=[...layer.querySelectorAll('[data-run]')].filter(e=>range.intersectsNode(e));return {text:s.toString(),runs:spans.map(x=>pdfInspect.runs[Number(x.dataset.run)]).filter(Boolean)};}
async function detectFont037(){const sel=pdfRunsSelection037();if(!sel)return;const names=[...new Set(sel.runs.map(r=>r.font.family).filter(Boolean))];pdfInspect.selection=sel.text;pdfInspect.font=names.length===1?names[0]:'';pdfInspect.family='';$('pdfFontSwap').disabled=true;$('pdfDetectedFont').hidden=false;
 if(names.length!==1){$('pdfDetectedFont').textContent=names.length?'Mehrere Schriften markiert':'Schrift nicht ermittelbar';return;}
 if(!fontNames.length)await loadFonts();const family=matchPDFFont(names[0],fontNames);pdfInspect.family=family;$('pdfDetectedFont').textContent='PDF-Schrift: '+names[0]+(family&&family!==names[0]?' → '+family:'');$('pdfDetectedFont').closest('details').open=true;
 if(family){chosenFont=family;$('fontFilter').value=family;filterFonts();$('pdfFontSwap').disabled=false;}else pdfNotice('PDF-Schrift konnte keiner installierten Familie eindeutig zugeordnet werden.');
}
async function jumpPDFSource037(run){
 const files=await pdfSources037();const matches=sourceMatches037(files,run.text);if(matches.length!==1){pdfNotice(matches.length?'Mehrdeutige Textstelle ('+matches.length+' Treffer) – kein automatischer Sprung.':'Keine eindeutige Stelle im Quelltext gefunden.');return;}
 const hit=matches[0];await openFile(hit.path);const model=editor?.getModel();if(model){const a=model.getPositionAt(hit.offset),b=model.getPositionAt(hit.end);editor.setSelection(new monaco.Range(a.lineNumber,a.column,b.lineNumber,b.column));editor.revealPositionInCenter(a);editor.focus();}else{$('fallback').focus();$('fallback').setSelectionRange(hit.offset,hit.end);}pdfNotice('Quelltext: '+hit.path+':'+hit.line);
}
async function forwardPDF037(){
 const text=normalizePDFText(getEditorSelection().text||editor?.getModel()?.getLineContent(editor.getPosition().lineNumber)||'');if(text.length<4)throw Error('Bitte einen eindeutigen Textabschnitt auswählen.');
 await pdfSources037();const needle=text.slice(0,180);const pages=Math.min(pdfInspect.pages,30);for(let n=1;n<=pages;n++){await loadPDFPage037(n);const i=pdfInspect.runs.findIndex(t=>normalizePDFText(t.text).includes(needle)||needle.includes(normalizePDFText(t.text))&&normalizePDFText(t.text).length>=8);if(i>=0){const span=$('pdfTextLayer').querySelector('[data-run="'+i+'"]');span?.classList.add('pdf-found');span?.scrollIntoView({block:'center'});pdfNotice('Texttreffer auf Seite '+n+' (Textabgleich)');return;}}pdfNotice('Kein Treffer auf den ersten '+pages+' Seiten.');
}
async function swapPDFFont037(){
 const old=pdfInspect.family,next=chosenFont;if(!old||!next||next===old)throw Error('Bitte zwei unterschiedliche Schriftarten auswählen.');
 if(!confirm('Schrift '+old+' → '+next+' in allen statischen Projektregeln und verwalteten Stilen ersetzen?'))return;
 await saveAll();const r=await api(base()+'/typography','PUT',{replaceFrom:old,replaceTo:next,boxes:true});await reloadChanged041();await compile();if(r.warnings?.length){diag('Nicht automatisch geänderte Schriftdefinitionen:\n'+r.warnings.join('\n'));status('Schriftwechsel abgeschlossen mit '+r.warnings.length+' Hinweisen',true);}else status('Schriftwechsel abgeschlossen: '+old+' → '+next);
}
function initPDF037(){
 $('pdfNative').onclick=showNativePDF037;$('pdfInspectOpen').onclick=()=>void task(startPDF037);
 $('pdfPrevious').onclick=()=>void task(()=>loadPDFPage037(pdfInspect.page-1));$('pdfNext').onclick=()=>void task(()=>loadPDFPage037(pdfInspect.page+1));$('pdfPageNumber').onchange=()=>void task(()=>loadPDFPage037(Number($('pdfPageNumber').value)));
 $('pdfForward').onclick=()=>void task(forwardPDF037);$('pdfFontSwap').onclick=()=>void task(swapPDFFont037);
 $('pdfTextLayer').addEventListener('dblclick',e=>{const el=e.target.closest('[data-run]');if(el&&!active){const run=pdfInspect.runs[Number(el.dataset.run)];if(run)void task(()=>jumpPDFSource037(run));}});
 $('pdfTextLayer').addEventListener('mouseup',()=>{if(!active)setTimeout(()=>{if(!active&&pdfRunsSelection037())void task(detectFont037);},100);});
}
// END PDF UI 037

function initAbout038(){
 $('aboutClose').onclick=()=>$('aboutDialog').close();
 $('aboutOpen').onclick=async()=>{$('aboutDialog').showModal();$('aboutStatus').textContent='Ermittle installierte Versionen …';try{const r=await fetch(PREFIX+'/api/about',{cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);const d=await r.json();$('aboutVersion').textContent=d.version;for(const e of document.querySelectorAll('[data-about-version]'))e.textContent=d.versions[e.dataset.aboutVersion]||'Nicht ermittelt';$('aboutStatus').textContent='';}catch{$('aboutStatus').textContent='Installierte Versionen konnten nicht ermittelt werden. Die Lizenzlinks bleiben verfügbar.';}};
}

// BEGIN DESIGN UI 040
const designUI040={mode:'new',catalog:null,design:null,vars:{},ref:'sachlich',preview:null,epoch:0,loadedProject:'',configuration:null,loading:false,fields:new Map(),variables:new Map(),extra:new Map()};
const designFieldGroups040=[
 ['Seite',[['paper','Papierformat','select',['a4','a5','a3','us-letter']],['landscape','Querformat','checkbox'],['top','Rand oben (mm)','number',8,60,1],['bottom','Rand unten (mm)','number',8,60,1],['left','Rand links (mm)','number',5,60,1],['right','Rand rechts (mm)','number',5,60,1]]],
 ['Schrift und Absätze',[['font','Grundschrift','font'],['size','Grundschrift (pt)','number',6,36,.5],['leading','Zeilenabstand (em)','number',.15,2,.05],['paragraph','Absatzabstand (em)','number',0,3,.05],['indent','Erstzeileneinzug (mm)','number',0,20,.5],['justify','Blocksatz','checkbox'],['headingFont','Überschriftenschrift','font'],['numbering','Überschriftennummerierung','select',['none','1.','1.1','I.']]]],
 ['Farbpalette',[['primary','Primärfarbe','color'],['secondary','Sekundärfarbe','color'],['accent','Akzentfarbe','color'],['background','Box-Hintergrund','color'],['ink','Textfarbe','color']]],
 ['Kopf- und Fußzeile',[['header','Kopfzeile (Variablen in geschweiften Klammern)','text'],['headerAlign','Kopfzeile ausrichten','select',['left','center','right']],['headerLine','Trennlinie','checkbox'],['logoHeight','Logo-Höhe (mm)','number',4,28,1],['footer','Fußzeile','text'],['footerAlign','Fußzeile ausrichten','select',['left','center','right']],['pageNumbers','Seitenzahlen','checkbox'],['showDate','Datum in Fußzeile','checkbox']]],
 ['Tabellen und Abbildungen',[['tableStroke','Tabellenrahmen (pt)','number',0,4,.1],['tableHeader','Erste Tabellenzeile','color'],['tableStripe','Alternierende Zeilen','color'],['tableInset','Zellinnenabstand (pt)','number',0,24,.5],['captionSize','Bildbeschriftung (pt)','number',6,20,.5],['captionColor','Farbe Bildbeschriftung','color'],['figureStroke','Bildrahmen (pt)','number',0,4,.1]]],
 ['Listen, Deckblatt und Inhaltsverzeichnis',[['listMarker','Aufzählungszeichen','select',['•','–','▪','○']],['enumNumbering','Nummerierte Liste','select',['1.','a)','(1)','I.']],['coverTitleSize','Deckblatt-Titel (pt)','number',16,64,1],['outlineDepth','Gliederungstiefe','number',1,6,1],['outlineSize','Inhaltsverzeichnis (pt)','number',6,24,.5]]],
 ['Logische Stile',[['boxSize','Box-Grundschrift (pt)','number',6,36,.5],['boxRadius','Eckenradius (pt)','number',0,24,.5],['boxStroke','Rahmen (pt)','number',0,5,.1],['boxPadding','Innenabstand (pt)','number',0,36,.5],['boxSpacing','Abstand (pt)','number',0,36,.5],['iconSet','Icon-Set','select',['outline','color','mono','none','symbol']]]]
];
const variableFieldsUI040=[['titel','Titel'],['untertitel','Untertitel'],['institution','Schule / Institution'],['bildungsgang','Bildungsgang'],['lernfeld','Lernfeld'],['klasse','Klasse'],['autor','Autor'],['datum','Datum'],['absender','Absender (Brief)'],['empfaenger','Empfänger (Brief)'],['betreff','Betreff (Brief)'],['namensfeld','Namensfeld','checkbox'],['deckblatt','Deckblatt','checkbox'],['inhaltsverzeichnis','Inhaltsverzeichnis','checkbox']];
const clone040=x=>JSON.parse(JSON.stringify(x));
const scopeName040=x=>({builtin:'Grundbestand',personal:'Persönlich',global:'Global'}[x]||x);
const selectedTemplate040=()=>$('templateChoice040').value;
const templateItem040=()=>designUI040.catalog?.templates.find(t=>t.id===selectedTemplate040());
const designItem040=()=>designUI040.catalog?.designs.find(d=>d.id===designUI040.ref);
function designStatus040(text,error=false){const e=$('designStatus040');e.textContent=text;e.classList.toggle('error',error);}
function designField040(label,type,opts=[],value){
 const wrap=document.createElement('label');wrap.textContent=label;let el;
 if(type==='select'){el=document.createElement('select');const labels={inherit:'Dokumentstandard',regular:'Normal',medium:'Mittel',bold:'Fett',none:'Keine',left:'Links',center:'Zentriert',right:'Rechts',outline:'Outline',color:'Farbig',mono:'Schwarz-Weiß',symbol:'Textsymbole'};for(const v of opts.flat())el.add(new Option(labels[v]||v,v));el.required=true;}
 else if(type==='textarea'){el=document.createElement('textarea');el.rows=3;el.maxLength=1000;}
 else{el=document.createElement('input');el.type=type==='font'?'text':type;if(type==='number'){el.min=opts[0];el.max=opts[1];el.step=label==='Gliederungstiefe'?'1':'any';el.required=true;}else if(type==='font'){el.readOnly=true;el.maxLength=120;el.required=true;}else if(type==='text')el.maxLength=500;}
 if(type==='checkbox')el.checked=!!value;else el.value=value??'';
 if(type==='checkbox'){wrap.textContent='';wrap.append(el,document.createTextNode(' '+label));wrap.classList.add('design-check040');}else {wrap.append(el);if(type==='font'){const btn=document.createElement('button');btn.type='button';btn.textContent='Schrift auswählen';btn.onclick=()=>void openFontPicker041(el.value,name=>{el.value=name;if(label==='Überschriftenschrift'){for(let i=0;i<4;i++){const field=designUI040.fields.get('h'+i+'.font');if(field)field.el.value=name;}}el.dispatchEvent(new Event('input',{bubbles:true}));},label);wrap.append(btn);}}
 return {wrap,el,type,label};
}
// BEGIN DESIGN VALIDATION 051
function fieldError051(f,message){
 f.el.setAttribute('aria-invalid','true');f.wrap.classList.add('invalid051');
 for(let p=f.wrap.closest('details');p;p=p.parentElement?.closest('details'))p.open=true;
 f.el.focus({preventScroll:true});f.el.scrollIntoView({block:'center',behavior:'auto'});
 throw Error(f.label+': '+message);
}
function clearField051(f){f.el.removeAttribute('aria-invalid');f.wrap.classList.remove('invalid051');}
function applyNumericRule051(field,rule){if(!rule||field.type!=='number')return;field.el.min=String(rule.min);field.el.max=String(rule.max);field.el.step=String(rule.step);}
function designReadField040(f){
 clearField051(f);
 if(f.type==='select'&&(!f.el.value||f.el.selectedIndex<0))fieldError051(f,'Bitte eine gültige Auswahl treffen.');
 if(f.type==='number'){
  const n=Number(f.el.value),min=Number(f.el.min),max=Number(f.el.max);
  if(!f.el.value.trim()||!Number.isFinite(n)||f.el.validity.badInput||n<min||n>max)fieldError051(f,'Bitte eine Zahl zwischen '+min+' und '+max+' eingeben.');
  if(f.el.step==='1'&&!Number.isInteger(n))fieldError051(f,'Bitte eine ganze Zahl eingeben.');
  return n;
 }
 if(f.type==='font'&&!f.el.value.trim())fieldError051(f,'Schriftfamilie erforderlich.');
 if(['text','textarea'].includes(f.type)&&f.el.maxLength>=0&&f.el.value.length>f.el.maxLength)fieldError051(f,'Maximal '+f.el.maxLength+' Zeichen.');
 return f.type==='checkbox'?f.el.checked:f.el.value;
}
// END DESIGN VALIDATION 051
function designGroup040(host,title,open=false){const el=document.createElement('details');el.open=open;const sum=document.createElement('summary');sum.textContent=title;const fields=document.createElement('div');fields.className='design-fields040';el.append(sum,fields);host.append(el);return fields;}
function designRenderFields040(){
 const host=$('designFields040'),d=designUI040.design;host.replaceChildren();designUI040.fields.clear();if(!d)return;
 for(const [group,fields] of designFieldGroups040){const grid=designGroup040(host,group,group==='Seite'||group==='Schrift und Absätze');for(const [key,label,type,...opts] of fields){const field=designField040(label,type,opts,d[key]);applyNumericRule051(field,designUI040.catalog?.numericSchema?.fields?.[key]);if(key==='header'||key==='footer')field.el.maxLength=400;designUI040.fields.set(key,field);grid.append(field.wrap);}}
 const headings=designGroup040(host,'Überschriften (4 Ebenen)');for(let i=0;i<4;i++){const title=document.createElement('strong');title.textContent='Ebene '+(i+1);title.className='design-level040';headings.append(title);for(const [key,label,type,...opts] of [['font','Schrift','font'],['weight','Schriftgewicht','select',['regular','medium','bold']],['numbering','Nummerierung','select',['inherit','none','1.','1.1','I.']],['size','Größe (pt)','number',6,64,.5],['color','Farbe','color'],['above','Abstand davor (pt)','number',0,36,.5],['below','Abstand danach (pt)','number',0,36,.5]]){const field=designField040(label,type,opts,d.headings[i][key]??(key==='font'?d.headingFont:key==='weight'?'bold':key==='numbering'?'inherit':undefined));applyNumericRule051(field,designUI040.catalog?.numericSchema?.headings?.[key]);field.label='Ebene '+(i+1)+' – '+field.label;designUI040.fields.set('h'+i+'.'+key,field);headings.append(field.wrap);}}
 designLogo040();
}
function designRead040(){
 const d=clone040(designUI040.design);for(const [k,f] of designUI040.fields){if(/^h[0-3]\./.test(k))d.headings[Number(k[1])][k.slice(3)]=designReadField040(f);else d[k]=designReadField040(f);}if(d.headings.length>4&&d.headingFont!==designUI040.design.headingFont)for(let i=4;i<d.headings.length;i++)d.headings[i].font=d.headingFont;return d;
}
function designLogo040(){const img=$('designLogoPreview040');img.hidden=!designUI040.design?.logo;if(!img.hidden)img.src='data:image/png;base64,'+designUI040.design.logo;else img.removeAttribute('src');}
function variableRender040(v){
 designUI040.vars=clone040(v||{});const host=$('variableFields040');host.replaceChildren();designUI040.variables.clear();designUI040.extra.clear();$('variableExtra040').replaceChildren();
 for(const [key,label,type] of variableFieldsUI040){const field=designField040(label,type||(['absender','empfaenger'].includes(key)?'textarea':'text'),[],designUI040.vars[key]);if(field.type==='text')field.el.maxLength=300;designUI040.variables.set(key,field);host.append(field.wrap);}
 const known=new Set(variableFieldsUI040.map(x=>x[0]));for(const [key,value] of Object.entries(designUI040.vars))if(!known.has(key))variableAdd040(key,value);
}
function variableAdd040(key='',value=''){
 const row=document.createElement('div');row.className='variable-extra040';const k=document.createElement('input'),v=document.createElement('input'),del=document.createElement('button');k.placeholder='variablenname';k.pattern='[a-z][a-z0-9_-]{0,39}';k.required=true;k.maxLength=40;k.value=key;v.placeholder='Wert';v.value=value;v.maxLength=500;del.type='button';del.textContent='Entfernen';del.onclick=()=>{designUI040.extra.delete(row);row.remove();};row.append(k,v,del);designUI040.extra.set(row,{k,v});$('variableExtra040').append(row);
}
function variableRead040(){
 const v=Object.create(null);for(const [k,f] of designUI040.variables)v[k]=designReadField040(f);
 for(const {k,value,v:val} of designUI040.extra.values()){const key=k.value.trim();if(!key||!(/^[a-z][a-z0-9_-]{0,39}$/.test(key))||Object.hasOwn(v,key)||['constructor','prototype','__proto__'].includes(key))fieldError051({el:k,wrap:k.parentElement,label:'Eigene Variable'},'Ungültiger oder doppelter Variablenname: '+key);v[key]=val.value;}return v;
}
function designChoose040(ref){
 const item=designUI040.catalog.designs.find(d=>d.id===ref);if(!item)throw Error('Design nicht gefunden');designUI040.ref=ref;designUI040.design=clone040(item.design);$('designChoice040').value=ref;designRenderFields040();renderDesignChoices040();showDesignRepair051(item);$('designUpdateSaved040').hidden=!canEditLibrary040(item);designPreviewStale040();scheduleDesignPreview040();
}
function showDesignRepair051(item){const note=$('designRepair051');const issues=designUI040.catalog?.invalidDesigns||[];const repairs=item?.repairs||[];note.textContent=[repairs.length?'Gespeicherte Zahlenwerte korrigiert (erst beim Speichern dauerhaft): '+repairs.map(r=>r.field+' → '+r.replacement).join(', '):'',issues.length?'Nicht verwendbare gespeicherte Designs bleiben unverändert: '+issues.map(r=>r.name+' ('+r.error+')').join('; '):''].filter(Boolean).join('\n');note.hidden=!note.textContent;}
function renderDesignChoices040(){
 const host=$('designChoices040');host.replaceChildren();for(const item of designUI040.catalog.designs.filter(x=>x.scope==='builtin')){
  const btn=document.createElement('button');btn.type='button';btn.className='design-preset040'+(item.id===designUI040.ref?' selected040':'');btn.setAttribute('aria-pressed',String(item.id===designUI040.ref));const title=document.createElement('strong');title.textContent=item.name;
  const sample=document.createElement('div');sample.className='design-sample040';sample.style.color=item.design.primary;sample.style.borderColor=item.design.secondary;const heading=document.createElement('b');heading.textContent='Überschrift';const box=document.createElement('span');box.textContent='Definition · Beispieltext';box.style.background=item.design.background;box.style.color=item.design.secondary;sample.append(heading,box);btn.append(sample,title);btn.onclick=()=>designChoose040(item.id);host.append(btn);
 }
}
function canEditLibrary040(item){return !!item&&(item.scope==='personal'||item.scope==='global'&&identity?.role==='admin');}
function libraryScopeUI040(){return identity?.role==='admin'&&$('libraryGlobal040').checked?'global':'personal';}
function designButton040(text,fn){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>void designTask040(fn);return b;}
let designPreviewTimer040=null;
function scheduleDesignPreview040(){clearTimeout(designPreviewTimer040);designPreviewTimer040=setTimeout(()=>{if($('designDialog040').open&&designUI040.mode!=='library'&&!active&&!designUI040.loading)void designTask040(()=>previewUI040(false));},850);}
function designPreviewStale040(){if(designUI040.preview)$('designPreviewStatus040').textContent='Vorschau ggf. veraltet – erneut kompilieren.';}
function designClearPreview040(){clearTimeout(designPreviewTimer040);designUI040.epoch++;if(designUI040.preview)URL.revokeObjectURL(designUI040.preview);designUI040.preview=null;$('designPreviewImage040').hidden=true;$('designPreviewImage040').removeAttribute('src');$('designPreviewStatus040').textContent='';}
async function designTask040(fn){if(designUI040.loading||active)return;designUI040.loading=true;designStatus040('');try{await task(async()=>{try{await fn();}catch(e){designStatus040(e.message,true);}});}finally{designUI040.loading=false;}}
function fillCatalog040(){
 const c=designUI040.catalog;for(const [id,list] of [['templateChoice040',c.templates],['designChoice040',c.designs]]){const sel=$(id),prev=sel.value;sel.replaceChildren();for(const scope of ['builtin','personal','global']){const group=document.createElement('optgroup');group.label=scopeName040(scope);for(const item of list.filter(x=>x.scope===scope))group.append(new Option(item.name,item.id));if(group.children.length)sel.append(group);}if(list.some(x=>x.id===prev))sel.value=prev;}
}
async function refreshCatalog040(){designUI040.catalog=await api('/api/library');fillCatalog040();}
function setTemplate040(ref,updateVars=true){
 const item=designUI040.catalog.templates.find(t=>t.id===ref);if(!item)throw Error('Vorlage nicht gefunden');$('templateChoice040').value=ref;$('templateDescription040').textContent=item.description||scopeName040(item.scope)+' · '+(item.size?bytesLabel(item.size):'');
 $('snapshotOverrideWrap040').hidden=item.scope==='builtin'||designUI040.mode!=='new';
 if(updateVars&&item.scope==='builtin'&&designUI040.mode==='new'){
  const vars=variableRead040();vars.namensfeld=['worksheet','exam'].includes(ref);vars.deckblatt=['book','report'].includes(ref);vars.inhaltsverzeichnis=vars.deckblatt;variableRender040(vars);
 }
 updateSnapshot040();designPreviewStale040();scheduleDesignPreview040();
}
function updateSnapshot040(){const snapshot=designUI040.mode==='new'&&templateItem040()?.scope!=='builtin';const useCopy=snapshot&&!$('snapshotOverride040').checked;$('designFieldsWrap040').hidden=useCopy;$('designPreviewCaption040').textContent=useCopy?'Originalvorlage – erste Seite, echt kompiliert.':'Echte Typst-Mustervorschau oder erste Dokumentseite.';}
async function showDesignMode040(mode,opts={}){
 designUI040.mode=mode;designClearPreview040();designStatus040('');$('designLibrary040').hidden=mode!=='library';$('designEditor040').hidden=mode==='library';
 $('designTabProject040').disabled=!project;for(const [m,id] of [['new','designTabNew040'],['project','designTabProject040'],['library','designTabLibrary040'],['defaults','designTabDefaults040']])$(id).classList.toggle('selected040',mode===m);
 $('designTitle040').textContent={new:'Neues Projekt',project:'Dokumentdesign',library:'Vorlagen und Designsysteme',defaults:'Persönliches Corporate Design',edit:'Designsystem bearbeiten'}[mode];
 if(mode==='library'){renderLibrary040();return;}
 const pref=designUI040.catalog.preferences;
 $('projectNameWrap040').hidden=mode!=='new';$('projectName040').required=mode==='new';$('templateWrap040').hidden=!['new','defaults'].includes(mode);
 $('designApplyStylesWrap040').hidden=!['new','project'].includes(mode);$('designApplyStyles040').checked=mode==='new';
 $('designSubmit040').textContent={new:'Projekt anlegen',project:'Design auf Projekt anwenden',defaults:'Persönlichen Standard speichern',edit:'Als persönliches Design speichern'}[mode];
 $('snapshotOverride040').checked=false;
 let vars=clone040(pref.variables||{});
 if(mode==='project'){
  if(!project)throw Error('Kein Projekt geöffnet');await saveAll();const r=await api(base()+'/design');designUI040.loadedProject=project;designUI040.configuration=r.configuration;const ref=opts.design||pref.defaultDesign;designChoose040(ref);
  if(r.configuration){designUI040.design=clone040(r.configuration.design);designUI040.ref='';$('designChoice040').selectedIndex=-1;designRenderFields040();renderDesignChoices040();$('designUpdateSaved040').hidden=true;vars=r.configuration.variables;}else{vars={...vars,titel:project};designStatus040('Bestehendes Projekt: Das Layout wird erst nach Bestätigung eingebunden. Vorhandene lokale #set-Regeln können Vorrang haben.');}
 }else{
  designChoose040(opts.design||pref.defaultDesign);
  if(mode==='new'){$('projectName040').value='projekt-'+Date.now();vars.titel='Neues Dokument';}
 }
 variableRender040(vars);setTemplate040(opts.template||pref.defaultTemplate,mode==='new');if(!['new','defaults'].includes(mode))$('templateWrap040').hidden=true;
 $('designFieldsWrap040').hidden=false;updateSnapshot040();scheduleDesignPreview040();
}
async function openDesignDialog040(mode,opts={}){
 if(!designUI040.catalog||!$('designDialog040').open)await refreshCatalog040();
 if(!$('designDialog040').open)$('designDialog040').showModal();await showDesignMode040(mode,opts);
}
async function designSave040(update=false,forceName=null,forceScope=null){
 const d=designRead040(),item=designItem040();const name=forceName||ask(update?'Designname':'Name des neuen Designsystems',item?.name||'Mein Design');if(!name)return null;
 const scope=forceScope||(designUI040.mode==='edit'?libraryScopeUI040():'personal');let result;
 if(update){if(!canEditLibrary040(item))throw Error('Dieses Design ist schreibgeschützt');result=await api('/api/library/designs/'+item.id,'PUT',{name,description:item.description||'',design:d});}
 else result=await api('/api/library/designs','POST',{name,scope,description:'',design:d});
 await refreshCatalog040();designUI040.ref=result.id;$('designChoice040').value=result.id;renderDesignChoices040();$('designUpdateSaved040').hidden=false;return result;
}
async function designSubmit040(){
 const mode=designUI040.mode,tid=selectedTemplate040();
 if(mode==='new'){
  const id=$('projectName040').value.trim();if(!/^[A-Za-z0-9_-]{1,80}$/.test(id))fieldError051({el:$('projectName040'),wrap:$('projectNameWrap040'),label:'Projektname'},'Buchstaben, Zahlen, - und _ (1–80 Zeichen).');
  if(!await leave())return;
  const item=templateItem040(),data={id,templateId:tid};if(item.scope==='builtin'||$('snapshotOverride040').checked){data.design=designRead040();data.variables=variableRead040();data.applyStyles=$('designApplyStyles040').checked;}
  await api('/api/projects','POST',data);closeAll();await loadProjects();await switchProject(id);$('designDialog040').close();status('Projekt '+id+' angelegt.');
 }else if(mode==='project'){
  if(project!==designUI040.loadedProject)throw Error('Projekt wurde gewechselt');
  if(!confirm('Layout und Dokumentvariablen ändern?'+($('designApplyStyles040').checked?' Die grafische Gestaltung der logischen Stile wird ebenfalls geändert.':' Individuelle logische Stile bleiben unverändert.')))return;
  await saveAll();const r=await api(base()+'/design','PUT',{design:designRead040(),variables:variableRead040(),applyStyles:$('designApplyStyles040').checked});designUI040.configuration=r;await reloadChanged041();$('designDialog040').close();status('Dokumentdesign gespeichert.');await compile();
 }else if(mode==='defaults'){
  const d=designRead040(),item=designItem040();let ref=designUI040.ref;
  // Always make a personal copy for edited corporate design; never mutate a global preset implicitly.
  if(!item||item.repairs?.length||JSON.stringify(d)!==JSON.stringify(item.design)){
   const existing=designUI040.catalog.designs.find(x=>x.scope==='personal'&&x.name==='Mein Corporate Design');
   if(existing){await api('/api/library/designs/'+existing.id,'PUT',{name:existing.name,design:d});ref=existing.id;}
   else{const created=await api('/api/library/designs','POST',{name:'Mein Corporate Design',scope:'personal',design:d});ref=created.id;}
  }
  await api('/api/library/preferences','PUT',{defaultDesign:ref,defaultTemplate:tid,variables:variableRead040()});await refreshCatalog040();designStatus040('Persönlicher Standard gespeichert.');
 }else if(mode==='edit'){const result=await designSave040(false);if(result){designStatus040('Design gespeichert.');await showDesignMode040('library');}}
}
async function previewUI040(actual=false){
 clearTimeout(designPreviewTimer040);const epoch=++designUI040.epoch,item=templateItem040(),snapshot=designUI040.mode==='new'&&item?.scope!=='builtin'&&!$('snapshotOverride040').checked;
 const data=snapshot?{snapshot:true,templateId:item.id}:{templateId:['new','defaults'].includes(designUI040.mode)?selectedTemplate040():'info',design:designRead040(),variables:variableRead040(),representative:!actual};
 $('designPreviewStatus040').textContent='Typst kompiliert …';try{const blob=await (await request('/api/library/preview','POST',data)).blob();if(epoch!==designUI040.epoch)return;if(designUI040.preview)URL.revokeObjectURL(designUI040.preview);designUI040.preview=URL.createObjectURL(blob);const img=$('designPreviewImage040');img.src=designUI040.preview;img.hidden=false;$('designPreviewStatus040').textContent='Vorschau bereit.';}catch(e){$('designPreviewStatus040').textContent=e.message;throw e;}
}
function libraryCard040(item,kind){
 const card=document.createElement('article');card.className='library-card040';const heading=document.createElement('strong'),meta=document.createElement('small'),desc=document.createElement('p'),actions=document.createElement('div');heading.textContent=item.name;meta.textContent=scopeName040(item.scope)+(item.size?' · '+bytesLabel(item.size):'');desc.textContent=item.description||'';actions.className='actions';card.append(heading,meta,desc,actions);
 if(kind==='templates'){
  actions.append(designButton040('Neues Projekt',()=>showDesignMode040('new',{template:item.id})));
  if(item.scope!=='builtin'){
   actions.append(designButton040('ZIP exportieren',async()=>download(await (await request('/api/library/templates/'+item.id+'/zip')).blob(),item.name+'.zip')),designButton040('Duplizieren',async()=>{const name=ask('Name der Kopie',item.name+' – Kopie');if(name){await api('/api/library/templates','POST',{name,source:item.id,scope:libraryScopeUI040()});await refreshCatalog040();renderLibrary040();}}));
   if(canEditLibrary040(item))actions.append(designButton040('Umbenennen',async()=>{const name=ask('Vorlagenname',item.name);if(name){await api('/api/library/templates/'+item.id,'PATCH',{name});await refreshCatalog040();renderLibrary040();}}),designButton040('Durch aktuelles Projekt ersetzen',async()=>{if(!project)throw Error('Kein Projekt geöffnet');if(!confirm('Vorlage vollständig durch das aktuelle Projekt ersetzen? Alle Inhalte und Medien werden kopiert.'))return;await saveAll();await api('/api/library/templates/'+item.id,'PUT',{project});await refreshCatalog040();renderLibrary040();}),designButton040('Löschen',async()=>{if(confirm('Vorlage löschen? Bestehende Projekte bleiben unverändert.')){await api('/api/library/templates/'+item.id,'DELETE');await refreshCatalog040();renderLibrary040();}}));
  }
 }else{
  const palette=document.createElement('div');palette.className='palette040';for(const key of ['primary','secondary','accent','background','ink']){const c=document.createElement('span');c.style.background=item.design[key];c.title=item.design[key];palette.append(c);}card.insertBefore(palette,desc);
  actions.append(designButton040('Bearbeiten / Kopieren',()=>showDesignMode040('edit',{design:item.id})),designButton040('Export',()=>download(new Blob([JSON.stringify({version:1,name:item.name,description:item.description||'',design:item.design},null,2)],{type:'application/json'}),item.name+'.json')));
  if(project)actions.append(designButton040('Für Projekt wählen',async()=>{await showDesignMode040('project');designChoose040(item.id);}));
  if(canEditLibrary040(item))actions.append(designButton040('Löschen',async()=>{if(confirm('Designsystem löschen? Bestehende Projekte bleiben unverändert.')){await api('/api/library/designs/'+item.id,'DELETE');await refreshCatalog040();renderLibrary040();}}));
 }return card;
}
function renderLibrary040(){
 $('libraryScopeWrap040').hidden=identity?.role!=='admin';$('librarySnapshot040').disabled=!project;
 for(const [key,id] of [['templates','libraryTemplates040'],['designs','libraryDesigns040']]){const host=$(id);host.replaceChildren();for(const item of designUI040.catalog[key])host.append(libraryCard040(item,key));if(key==='designs')for(const item of designUI040.catalog.invalidDesigns||[]){const card=document.createElement('article');card.className='library-card040';const title=document.createElement('strong');title.textContent=item.name;const note=document.createElement('p');note.textContent='Ungültiges gespeichertes Design: '+item.error+' – Original bleibt unverändert.';card.append(title,note);if(canEditLibrary040(item))card.append(designButton040('Löschen',async()=>{if(confirm('Ungültiges Design '+item.name+' löschen?')){await api('/api/library/designs/'+encodeURIComponent(item.id),'DELETE');await refreshCatalog040();renderLibrary040();}}));host.append(card);}}
}
function initDesign040(){
 $('newProject').onclick=()=>void designTask040(()=>openDesignDialog040('new'));$('designOpen').onclick=()=>void designTask040(()=>openDesignDialog040('project'));$('libraryOpen').onclick=$('loadTemplates').onclick=()=>void designTask040(()=>openDesignDialog040('library'));
 $('designClose040').onclick=()=>$('designDialog040').close();$('designDialog040').addEventListener('close',()=>{designClearPreview040();designUI040.catalog=null;$('libraryGlobal040').checked=false;$('designLogoInput040').value='';});
 for(const [mode,id] of [['new','designTabNew040'],['project','designTabProject040'],['library','designTabLibrary040'],['defaults','designTabDefaults040']])$(id).onclick=()=>void designTask040(()=>showDesignMode040(mode));
 $('designChoice040').onchange=()=>{if(!designUI040.loading){try{designChoose040($('designChoice040').value);}catch(e){designStatus040(e.message,true);}}};$('templateChoice040').onchange=()=>{try{setTemplate040($('templateChoice040').value,true);}catch(e){designStatus040(e.message,true);}};$('snapshotOverride040').onchange=()=>{updateSnapshot040();designPreviewStale040();scheduleDesignPreview040();};
 $('designForm040').addEventListener('input',e=>{e.target.removeAttribute('aria-invalid');e.target.closest('label,.variable-extra040')?.classList.remove('invalid051');designPreviewStale040();});
 $('designForm040').onsubmit=e=>{e.preventDefault();void designTask040(designSubmit040);};
 $('designSaveCopy040').onclick=()=>void designTask040(async()=>{const r=await designSave040(false);if(r)designStatus040('Design gespeichert: '+r.name);});$('designUpdateSaved040').onclick=()=>void designTask040(async()=>{const r=await designSave040(true);if(r)designStatus040('Design aktualisiert: '+r.name);});
 $('designExport040').onclick=()=>{try{download(new Blob([JSON.stringify({version:1,name:designItem040()?.name||'Mein Design',design:designRead040()},null,2)],{type:'application/json'}),'design.json');}catch(e){designStatus040(e.message,true);}};
 $('designLoadFonts040').onclick=()=>void designTask040(async()=>{await loadFonts();$('designFontList040').replaceChildren(...fontNames.map(n=>new Option(n,n)));designStatus040(fontNames.length+' installierte Schriften geladen.');});
 $('designLogoInput040').onchange=()=>void designTask040(async()=>{const file=$('designLogoInput040').files[0];$('designLogoInput040').value='';if(!file)return;if(file.size>256*1024||file.type!=='image/png')throw Error('PNG bis 256 KiB erforderlich');designUI040.design.logo=await base64(file);designLogo040();designPreviewStale040();});
 $('designLogoRemove040').onclick=()=>{designUI040.design.logo='';designLogo040();designPreviewStale040();};
 $('variableAdd040').onclick=()=>{if(designUI040.extra.size<24)variableAdd040();};
 $('designPreview040').onclick=()=>void designTask040(()=>previewUI040(false));$('designPreviewActual040').onclick=()=>void designTask040(()=>previewUI040(true));
 $('librarySnapshot040').onclick=()=>void designTask040(async()=>{if(!project)throw Error('Kein Projekt geöffnet');const name=ask('Vorlagenname',project);if(!name)return;if(!confirm('Alle Dateien, Inhalte und Medien des aktuellen Projekts in '+scopeName040(libraryScopeUI040())+'e Vorlage kopieren?'))return;await saveAll();await api('/api/library/templates','POST',{project,name,scope:libraryScopeUI040()});await refreshCatalog040();renderLibrary040();designStatus040('Vorlage gespeichert.');});
 $('libraryImportZip040').onclick=()=>$('libraryZipInput040').click();$('libraryZipInput040').onchange=()=>void designTask040(async()=>{const file=$('libraryZipInput040').files[0];$('libraryZipInput040').value='';if(!file)return;const name=ask('Vorlagenname',file.name.replace(/\.zip$/i,''));if(!name)return;await api('/api/library/templates','POST',{name,scope:libraryScopeUI040(),zip:await base64(file)});await refreshCatalog040();renderLibrary040();designStatus040('Vorlage importiert.');});
 $('libraryImportDesign040').onclick=()=>$('libraryDesignInput040').click();$('libraryDesignInput040').onchange=()=>void designTask040(async()=>{const file=$('libraryDesignInput040').files[0];$('libraryDesignInput040').value='';if(!file)return;if(file.size>600000)throw Error('Design-Datei zu groß');const data=JSON.parse(await file.text());if(data.version!==1||!data.design)throw Error('Ungültiges Designformat');const name=ask('Designname',data.name||file.name.replace(/\.json$/i,''));if(!name)return;await api('/api/library/designs','POST',{name,scope:libraryScopeUI040(),description:data.description||'',design:data.design});await refreshCatalog040();renderLibrary040();designStatus040('Design importiert.');});
}
// END DESIGN UI 040


// BEGIN PDF EXPORT 0402
let pdfExport0402=null;
function pdfExportName0402(project,mode){
 const safe=String(project||'Dokument').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,100);
 return safe+(mode==='lehrkraft'?'-Lehrkraft':'')+'.pdf';
}
function normalizePdfName0402(s){
 const name=String(s).trim();
 if(!name||name.length>150||/[<>:"/\\|?*\x00-\x1f]/.test(name)||/^\.+$/.test(name))throw Error('Bitte einen gültigen Dateinamen ohne Ordnerpfad eingeben.');
 return /\.pdf$/i.test(name)?name:name+'.pdf';
}
async function preparePdfExport0402(){
 if(!project||!main)return;
 const id=project,mode=$('studioMode').value;
 pdfExport0402=null;
 await saveAll();status('PDF-Ausgabe wird kompiliert …');diag();markers('');
 try{
  const result=await api(base()+'/compile?mode='+encodeURIComponent(mode),'POST');
  if(result.success!==true)throw Error(result.error||'PDF-Kompilierung fehlgeschlagen');
  const response=await request(result.pdf),blob=await response.blob();
  if(blob.size<5||await blob.slice(0,5).text()!=='%PDF-')throw Error('Der Server hat keine gültige PDF-Datei geliefert.');
  if(id!==project||dirty()||mode!==$('studioMode').value)throw Error('Dokument wurde während des Exports geändert. Bitte erneut exportieren.');
  setPreview(blob);pdfInspect.sourceRevision=editorRevision037;
  diag(result.warnings||'');markers(result.warnings||'');
  pdfExport0402={blob,id,mode};
  $('pdfExportName0402').value=pdfExportName0402(id,mode);
  $('pdfExportDetails0402').textContent=(mode==='lehrkraft'?'Lehrkraftversion':'Schülerversion')+' · '+Math.max(1,Math.round(blob.size/1024))+' KiB · neu kompiliert';
  $('pdfExportMessage0402').textContent=typeof window.showSaveFilePicker==='function'?'Wähle Dateiname und Speicherort.':'Der Speicherort richtet sich nach den Download-Einstellungen des Browsers.';
  $('pdfExportDialog0402').showModal();status('PDF erstellt – bereit zum Speichern.');
 }catch(e){stale();diag(e.message);markers(e.message);throw e;}
}
async function savePdfExport0402(){
 const data=pdfExport0402;if(!data)return;
 const message=$('pdfExportMessage0402'),button=$('pdfExportSave0402');let name;
 try{name=normalizePdfName0402($('pdfExportName0402').value);}catch(e){message.textContent=e.message;return;}
 button.disabled=true;
 try{
  if(typeof window.showSaveFilePicker==='function'){
   let handle;
   try{handle=await window.showSaveFilePicker({suggestedName:name,types:[{description:'PDF-Dokument',accept:{'application/pdf':['.pdf']}}]});}
   catch(e){if(e.name==='AbortError'){message.textContent='Speichern abgebrochen. Du kannst erneut einen Speicherort wählen.';return;}if(!['SecurityError','NotSupportedError'].includes(e.name))throw e;}
   if(handle){const writer=await handle.createWritable();try{await writer.write(data.blob);await writer.close();}catch(e){try{await writer.abort();}catch{}throw e;}status('PDF gespeichert: '+name);$('pdfExportDialog0402').close();return;}
  }
  // Synchronous download from the actual save-button click on browsers without a file picker.
  const url=URL.createObjectURL(data.blob),a=document.createElement('a');a.href=url;a.download=name;a.style.display='none';document.body.append(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  status('PDF-Download angefordert: '+name+' – Speicherort gemäß Browser-Einstellungen.');$('pdfExportDialog0402').close();
 }catch(e){message.textContent='Speichern fehlgeschlagen: '+e.message;}finally{button.disabled=false;}
}
function initPdfExport0402(){
 $('pdfExportClose0402').onclick=()=>$('pdfExportDialog0402').close();
 $('pdfExportForm0402').onsubmit=e=>{e.preventDefault();void savePdfExport0402();};
 $('pdfExportDialog0402').addEventListener('close',()=>{pdfExport0402=null;});
}
// END PDF EXPORT 0402


// BEGIN FONT AND HISTORY UI 041

function controls041(){
 const t=tabs.get(current),model=editor?.getModel();$('textUndo041').disabled=active||!t||!(model?typeof model.canUndo==='function'?model.canUndo():true:t.textUndo041?.length);$('textRedo041').disabled=active||!t||!(model?typeof model.canRedo==='function'?model.canRedo():true:t.textRedo041?.length);
 for(const [id,dir] of [['projectUndo041','undo'],['projectRedo041','redo']]){const e=$(id);e.disabled=active||!project||!historyUI041[dir].length;e.title=(historyUI041[dir].at(-1)||'Keine Projektänderung')+' · '+historyUI041[dir].length+' Schritt(e)';}
 $('typographyOpen041').disabled=active||!project;
}
function textUndo041(dir){
 if(active||!current)return;const t=tabs.get(current);if(!t)return;
 if(editor?.getModel()){editor.trigger('toolbar',dir,null);editor.focus();}
 else{const from=dir==='undo'?'textUndo041':'textRedo041',to=dir==='undo'?'textRedo041':'textUndo041';if(!t[from]?.length)return;t[to]??=[];t[to].push(t.value);const v=t[from].pop();fallbackUndoApplying041=true;try{$('fallback').value=v;change(v);}finally{fallbackUndoApplying041=false;}$('fallback').focus();}
 controls041();
}
async function refreshHistory041(){try{historyUI041=project?await api(base()+'/history'):{undo:[],redo:[]};}catch{historyUI041={undo:[],redo:[]};}controls041();}
async function reloadChanged041(){
 const prev=current;setPreview(null);await refresh();
 for(const [name,t] of [...tabs]){
  if(!tree.some(e=>e.path===name&&e.type==='file')){closeTab(name);continue;}
  const data=await api(base()+'/file?path='+encodeURIComponent(name));if(data.source!==t.saved){closeTab(name);await openFile(name);}
 }
 if(prev&&tabs.has(prev))selectTab(prev);else if(!current&&main)await openFile(main);
 editorRevision037++;await refreshHistory041();
}
async function projectUndo041(dir){
 if(!project)return;if(dirty())await saveAll();
 const r=await api(base()+'/history','POST',{direction:dir});historyUI041={undo:r.undo,redo:r.redo};await reloadChanged041();status((dir==='undo'?'Rückgängig: ':'Wiederholt: ')+r.label);await compile();
}
function fontPrefs041(k){try{const v=JSON.parse(setting('font041-'+(identity?.workspace?.id||'none')+'-'+k)||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string').slice(0,200):[];}catch{return [];}}
function storeFontPrefs041(k,v){setting('font041-'+(identity?.workspace?.id||'none')+'-'+k,JSON.stringify(v.slice(0,200)));}
function rememberFont041(name){if(name)storeFontPrefs041('recent',[name,...fontPrefs041('recent').filter(n=>n!==name)].slice(0,30));}
function fontCleanup041(){fontPickerEpoch041++;fontObserver041?.disconnect();fontQueue041=[];for(const u of fontUrls041)URL.revokeObjectURL(u);fontUrls041.clear();}
async function openFontPicker041(currentFont,callback,title='Schrift auswählen',allowDefault=false){
 if($('fontPicker041').open)return;fontPickerCurrent041=currentFont||'';fontPickerCallback041=callback;fontLimit041=60;
 $('fontPickerTitle041').textContent=title;$('fontSearch041').value='';$('fontCategory041').value='all';$('fontPickerDefault041').hidden=!allowDefault;$('fontRows041').replaceChildren();$('fontPickerInfo041').textContent='Installierte Schriften werden geladen …';$('fontPicker041').showModal();
 try{await loadFonts();if($('fontPicker041').open)renderFontPicker041();}catch(e){$('fontPickerInfo041').textContent=e.message;}
}
function pickFont041(name){rememberFont041(name);const callback=fontPickerCallback041;fontCleanup041();$('fontPicker041').close();fontPickerCallback041=null;if(callback){if(!fontWorking041)callback(name);else void (async()=>{for(let i=0;i<80&&fontWorking041;i++)await new Promise(r=>setTimeout(r,150));callback(name);})();}}
function renderFontPicker041(){
 fontCleanup041();const epoch=fontPickerEpoch041,q=$('fontSearch041').value.toLowerCase(),cat=$('fontCategory041').value,fav=fontPrefs041('fav'),recent=fontPrefs041('recent');
 let list=fontCatalog041.filter(x=>x.name.toLowerCase().includes(q)&&(cat==='all'||cat==='fav'&&fav.includes(x.name)||cat==='recent'&&recent.includes(x.name)||x.category===cat));if(cat==='recent')list.sort((a,b)=>recent.indexOf(a.name)-recent.indexOf(b.name));
 const host=$('fontRows041');host.replaceChildren();$('fontPickerInfo041').textContent=list.length+' Schriftfamilien'+(fontPickerCurrent041?' · Ausgewählt: '+fontPickerCurrent041:'');$('fontMore041').hidden=list.length<=fontLimit041;
 fontObserver041=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){fontObserver041.unobserve(entry.target);fontQueue041.push({el:entry.target,name:entry.target.dataset.font,epoch});}void drainFontQueue041();},{root:host,rootMargin:'100px'}):null;
 for(const x of list.slice(0,fontLimit041)){
  const row=document.createElement('div');row.className='font-row041'+(fontPickerCurrent041===x.name?' current041':'');const choose=document.createElement('button');choose.type='button';choose.className='font-pick041';choose.setAttribute('aria-label',x.name);const img=document.createElement('img');img.alt='Schriftprobe '+x.name;img.hidden=true;const label=document.createElement('span');label.textContent=x.name;choose.append(img,label);choose.onclick=()=>pickFont041(x.name);
  const star=document.createElement('button');star.type='button';star.textContent=fav.includes(x.name)?'★':'☆';star.title='Favorit umschalten';star.onclick=()=>{const v=fontPrefs041('fav');storeFontPrefs041('fav',v.includes(x.name)?v.filter(n=>n!==x.name):[...v,x.name]);renderFontPicker041();};row.append(choose,star);
  if(identity?.role==='admin'){const b=document.createElement('button');b.type='button';b.textContent='⋯';b.title='Kategorie korrigieren';b.onclick=async()=>{const cat=prompt('Kategorie: serif, sans, other, auto',x.category);if(!cat)return;try{await api('/api/font-category','PUT',{name:x.name,category:cat});await loadFonts();renderFontPicker041();}catch(e){$('fontPickerInfo041').textContent=e.message;}};row.append(b);}
  choose.dataset.font=x.name;choose.dataset.epoch=String(epoch);host.append(row);if(fontObserver041)fontObserver041.observe(choose);
  if(!fontObserver041&&list.indexOf(x)<12)fontQueue041.push({el:choose,name:x.name,epoch});
 }
 if(!fontObserver041)void drainFontQueue041();
}
async function drainFontQueue041(){
 if(fontWorking041)return;fontWorking041=true;
 try{while(fontQueue041.length){const item=fontQueue041.shift();if(item.epoch!==fontPickerEpoch041||!$('fontPicker041').open)continue;
  try{const response=await request('/api/font-thumbnail?font='+encodeURIComponent(item.name)),blob=await response.blob();if(item.epoch!==fontPickerEpoch041||!item.el.isConnected)continue;const url=URL.createObjectURL(blob);fontUrls041.add(url);const img=item.el.querySelector('img');img.src=url;img.hidden=false;}
  catch(e){if(item.epoch===fontPickerEpoch041&&e.status===409&&(item.retries||0)<8){item.retries=(item.retries||0)+1;fontQueue041.unshift(item);await new Promise(r=>setTimeout(r,500));}else if(item.el.isConnected)item.el.title='Vorschau nicht verfügbar: '+e.message;}
 }}finally{fontWorking041=false;}
}
async function openTypography041(preselect=false){
 if(!project)return;const r=await api(base()+'/design'),d=r.configuration?.design||{};
 await loadFonts();const fallback=fontNames.includes('Libertinus Sans')?'Libertinus Sans':fontNames[0]||'';
 $('bodyFont041').value=preselect&&fontNames.includes(chosenFont)?chosenFont:fontNames.includes(d.font)?d.font:fallback;$('headingFont041').value=fontNames.includes(d.headingFont)?d.headingFont:fallback;$('bodySize041').value=d.size||11;$('typographyStatus041').textContent='';$('typographyDialog041').showModal();
}
async function submitTypography041(){
 if(!confirm('Dokumentweite Schriftänderung anwenden? Die Änderung ist über Projekt-Undo rückgängig machbar.'))return;
 await saveAll();const r=await api(base()+'/typography','PUT',{bodyFont:$('bodyFont041').value,headingFont:$('headingFont041').value,size:Number($('bodySize041').value),force:$('forceFont041').checked,boxes:$('boxFont041').checked});
 await reloadChanged041();$('typographyDialog041').close();await compile();if(r.warnings?.length){diag('Nicht automatisch geänderte Schriftdefinitionen:\n'+r.warnings.join('\n'));status('Schriftwechsel durchgeführt · '+r.changed+' lokale Regeln · '+r.warnings.length+' Hinweise',true);}else status('Dokumenttypografie übernommen · '+r.changed+' lokale Regeln');
}
let compilerCandidate041=null;
async function compilerCheckUI041(){
 compilerCandidate041=null;$('compilerInstall041').disabled=true;$('compilerInfo041').textContent='Prüfe offiziellen Typst-Release …';
 try{const d=await api('/api/admin/compiler/check');$('compilerRelease041').href=d.releaseUrl;$('compilerSetup041').hidden=d.enabled;$('compilerInfo041').textContent='Installiert: '+d.current+' · Stabiler Release: '+d.version+(d.available?' · Update verfügbar':' · Aktuell')+(d.available&&!d.verifiedAsset?' · SHA-256-Digest fehlt; Ein-Klick-Update gesperrt':'');if(d.available&&d.enabled&&d.verifiedAsset){compilerCandidate041=d;$('compilerInstall041').disabled=false;}else if(d.available&&!d.enabled){$('compilerInfo041').textContent+=' · Alternativ im Terminal: '+d.command;}}catch(e){$('compilerInfo041').textContent=e.message;}
}
async function compilerStatusUI041(){const d=await api('/api/admin/compiler/status');$('compilerSetup041').hidden=d.enabled;$('compilerInfo041').textContent=d.state+(d.message?' · '+d.message:'');}
function init041(){
 $('textUndo041').onclick=()=>textUndo041('undo');$('textRedo041').onclick=()=>textUndo041('redo');$('projectUndo041').onclick=()=>void task(()=>projectUndo041('undo'));$('projectRedo041').onclick=()=>void task(()=>projectUndo041('redo'));
 const oldKey=$('fallback').onkeydown;$('fallback').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();textUndo041(e.key.toLowerCase()==='y'||e.shiftKey?'redo':'undo');return;}oldKey?.(e);};
 $('fontBrowse041').onclick=()=>void openFontPicker041(chosenFont,name=>{chosenFont=name;filterFonts();},'Schriftart auswählen');
 $('fontPickerClose041').onclick=()=>$('fontPicker041').close();$('fontPicker041').addEventListener('close',()=>{fontCleanup041();fontPickerCallback041=null;});$('fontPickerDefault041').onclick=()=>pickFont041('');
 $('fontSearch041').oninput=$('fontCategory041').onchange=()=>{fontLimit041=60;renderFontPicker041();};$('fontMore041').onclick=()=>{fontLimit041+=60;renderFontPicker041();};
 $('styleFontPick041').onclick=()=>void openFontPicker041($('styleFont').value,name=>{$('styleFont').value=name;},'Schrift des logischen Stils',true);
 $('fontSet').onclick=()=>void task(()=>openTypography041(true));$('typographyOpen041').onclick=()=>void task(()=>openTypography041(false));$('layoutOpen').onclick=()=>void designTask040(()=>openDesignDialog040('project'));
 $('typographyClose041').onclick=()=>$('typographyDialog041').close();$('bodyFontPick041').onclick=()=>void openFontPicker041($('bodyFont041').value,n=>{$('bodyFont041').value=n;},'Grundschrift wählen');$('headingFontPick041').onclick=()=>void openFontPicker041($('headingFont041').value,n=>{$('headingFont041').value=n;},'Überschriftenschrift wählen');
 $('typographyForm041').onsubmit=e=>{e.preventDefault();void task(async()=>{try{await submitTypography041();}catch(err){$('typographyStatus041').textContent=err.message;}});};
 $('fontMigrate041').onclick=()=>void task(async()=>{if(!confirm('Alle bisherigen persönlichen Schriftdateien global kopieren? Originale bleiben erhalten. Bitte Lizenzrechte prüfen.'))return;const r=await api('/api/font-migrate','POST',{});await loadFonts();await fontFiles();status(r.copied.length+' übernommen · '+r.duplicates.length+' bereits vorhanden · '+r.skipped.length+' übersprungen');if(r.skipped.length)diag(r.skipped.map(x=>x.name+': '+x.error).join('\n'));});
 $('pdfFontSwap').onclick=()=>{const old=pdfInspect.family;if(!old)return;void openFontPicker041(old,name=>{if(name===old)return;chosenFont=name;filterFonts();void task(swapPDFFont037);},'PDF-Schrift ersetzen: '+old);};
 $('compilerCheck041').onclick=()=>void adminTask(compilerCheckUI041);$('compilerStatus041').onclick=()=>void adminTask(compilerStatusUI041);
 $('compilerInstall041').onclick=()=>void adminTask(async()=>{if(!compilerCandidate041||!confirm('Typst '+compilerCandidate041.version+' installieren? Der Dienst startet kurz neu.'))return;if(dirty())await saveAll();await api('/api/admin/compiler','POST',{version:compilerCandidate041.version});compilerCandidate041=null;$('compilerInstall041').disabled=true;$('compilerInfo041').textContent='Compiler-Update angefordert. Status nach Neustart prüfen.';});
 controls041();
}
// END FONT AND HISTORY UI 041

initEditor026();initMedia030();initStyles035();initAccounts036();initPDF037();initAbout038();initDesign040();initPdfExport0402();
if(window.require){window.require.config({paths:{vs:PREFIX+'/monaco/vs'}});window.require(['vs/editor/editor.main'],()=>{monaco.languages.register({id:'typst'});installTypstIntelliSense(monaco);installEditorNavigation(monaco);installMarkdownCompletion(monaco);monaco.languages.setMonarchTokensProvider('typst',{tokenizer:{root:[[/\/\/.*$/,'comment'],[/\/\*/,'comment','@comment'],[/^\s*=+\s.*$/,'keyword'],[/"(?:[^"\\]|\\.)*"/,'string'],[/#[a-zA-Z_][\w-]*/,'keyword'],[/\b(?:let|set|show|import|include|if|else|for|in|return|true|false|none|auto)\b/,'keyword'],[/\b\d+(?:\.\d+)?(?:pt|cm|mm|em|%|fr)?/,'number'],[/[{}()[\]]/,'delimiter'],[/\$[^$]*\$/,'string'],[/\*[^*]+\*/,'strong']],comment:[[/[^/*]+/,'comment'],[/\*\//,'comment','@pop'],[/[/*]/,'comment']]}});monaco.languages.setLanguageConfiguration('typst',{wordPattern:/[A-Za-z_][\w-]*/g,comments:{lineComment:'//',blockComment:['/*','*/']},brackets:[['{','}'],['[',']'],['(',')']],autoClosingPairs:[{open:'(',close:')'},{open:'[',close:']'},{open:'{',close:'}'},{open:'"',close:'"'}],indentationRules:{increaseIndentPattern:/[\[{(]\s*$/,decreaseIndentPattern:/^\s*[\]})]/}});$('editorHost').hidden=false;$('fallback').hidden=true;editor=monaco.editor.create($('editorHost'),{automaticLayout:true,theme:document.documentElement.dataset.theme==='dark'?'vs-dark':'vs',model:null,minimap:{enabled:false},fontSize:14,tabSize:2,insertSpaces:true,wordWrap:'on',scrollBeyondLastLine:false,quickSuggestions:{other:'on',comments:'off',strings:'on'},suggestOnTriggerCharacters:true,tabCompletion:'on',snippetSuggestions:'inline',acceptSuggestionOnEnter:'on',wordBasedSuggestions:'off'});editor.onDidChangeCursorPosition(position);editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>void task(saveAll));editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.Enter,()=>void task(compile));ready=true;applyEditorSettings();showEditor();},()=>status('Monaco nicht geladen; einfacher Editor aktiv',true));}controls();

let identity=null;
function adminButton(text,fn){const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>void adminTask(fn);return b;}
let adminBusy=false;
async function adminTask(fn){if(adminBusy)return;adminBusy=true;$('adminError').textContent='';try{await fn();}catch(e){$('adminError').textContent=e.message;}finally{adminBusy=false;}}
function adminCell(row,text){const c=document.createElement('td');c.textContent=text;row.append(c);return c;}
function showSecret(r){$('newSecret').hidden=false;$('secretValue').value=r.token;$('secretStatus050').textContent='';$('secretValue').scrollIntoView({block:'nearest'});$('secretValue').focus();$('secretValue').select();}
function clearSecret(){$('secretValue').value='';$('secretStatus050').textContent='';$('newSecret').hidden=true;}
function expiryInput(current=null){const s=prompt('Ablaufdatum und Uhrzeit (lokal, JJJJ-MM-TT HH:MM; leer = unbegrenzt)',current?new Date(new Date(current).getTime()-new Date(current).getTimezoneOffset()*60000).toISOString().slice(0,16).replace('T',' '):'');if(s===null)return undefined;if(!s.trim())return null;if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s))throw Error('Bitte JJJJ-MM-TT HH:MM eingeben');const date=new Date(s.replace(' ','T'));if(!Number.isFinite(date.getTime())||date.getTime()<=Date.now())throw Error('Ablauf muss in der Zukunft liegen');return date.toISOString();}
async function loadAdmin(){const d=await api('/api/admin/access'),ws=$('workspaceRows'),ks=$('keyRows'),select=$('keyWorkspace'),prev=select.value;ws.replaceChildren();ks.replaceChildren();select.replaceChildren();
 for(const w of d.workspaces){select.add(new Option(w.name,w.id));const row=document.createElement('tr');adminCell(row,w.name);adminCell(row,`${(w.usedBytes/1048576).toFixed(1)} / ${w.limitMiB} MiB`);const actions=adminCell(row,'');actions.append(adminButton('Bearbeiten',async()=>{const name=prompt('Bezeichnung',w.name);if(name===null)return;const value=prompt('Speicherlimit in MiB (16–1024)',String(w.limitMiB));if(value===null)return;await api('/api/admin/workspaces/'+w.id,'PATCH',{name,limitMiB:Number(value)});await loadAdmin();await loadAccounts036();}));ws.append(row);}
 if([...select.options].some(o=>o.value===prev))select.value=prev;const agentWS=$('accountWorkspace050'),previous=agentWS.value;agentWS.replaceChildren(new Option('Eigener neuer Arbeitsbereich','new'),...d.workspaces.map(w=>new Option(w.name,w.id)));agentWS.value=[...agentWS.options].some(o=>o.value===previous)?previous:'new';accountType050();
 for(const k of d.keys){const row=document.createElement('tr');adminCell(row,k.name+(k.role==='admin'?' (Admin)':''));adminCell(row,d.workspaces.find(w=>w.id===k.workspace)?.name||k.workspace);const expired=k.expires&&Date.parse(k.expires)<=Date.now();adminCell(row,!k.active?'Deaktiviert':expired?'Abgelaufen':'Aktiv');adminCell(row,k.expires?new Date(k.expires).toLocaleString('de-DE'):'—');adminCell(row,k.lastUsed?new Date(k.lastUsed).toLocaleString('de-DE'):'—');const a=adminCell(row,'');if(k.protected)a.textContent='Geschützt';else{const u='/api/admin/keys/'+k.id;a.append(adminButton(k.active?'Sperren':'Aktivieren',async()=>{await api(u,'PATCH',{active:!k.active});await loadAdmin();await loadAccounts036();}),adminButton('Bearbeiten',async()=>{const name=prompt('Bezeichnung',k.name);if(name===null)return;const expires=expiryInput(k.expires);if(expires===undefined)return;await api(u,'PATCH',{name,expires});await loadAdmin();await loadAccounts036();}),adminButton('Erneuern',async()=>{if(!confirm('Der alte Schlüssel wird sofort ungültig. Fortfahren?'))return;showSecret(await api(u+'/rotate','POST'));await loadAdmin();await loadAccounts036();}),adminButton('Löschen',async()=>{if(!confirm('Zugang löschen? Projekte bleiben erhalten.'))return;await api(u,'DELETE');await loadAdmin();await loadAccounts036();}));}ks.append(row);}
}
$('adminOpen').onclick=()=>void task(async()=>{clearSecret();$('adminError').textContent='';await loadAdmin();await loadAccounts036();compilerCandidate041=null;$('compilerInstall041').disabled=true;updateCandidate=null;$('updateInstall').disabled=true;$('adminDialog').showModal();try{await updateStatus();await compilerStatusUI041();}catch(e){$('updateInfo').textContent=e.message;}});
$('adminClose').onclick=()=>{$('adminDialog').close();};$('adminDialog').addEventListener('close',clearSecret);
$('workspaceForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{await api('/api/admin/workspaces','POST',{name:$('workspaceName').value,limitMiB:Number($('workspaceLimit').value)});$('workspaceName').value='';await loadAdmin();await loadAccounts036();});};
$('keyForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{const value=$('keyExpiry').value;const expires=value?new Date(value).toISOString():null;showSecret(await api('/api/admin/keys','POST',{name:$('keyName').value,workspace:$('keyWorkspace').value,expires}));$('keyName').value='';$('keyExpiry').value='';await loadAdmin();await loadAccounts036();});};
$('copySecret').onclick=async()=>{try{await navigator.clipboard.writeText($('secretValue').value);$('adminError').textContent='Schlüssel kopiert.';}catch{$('secretValue').focus();$('secretValue').select();$('adminError').textContent='Bitte Strg+C drücken.';}};
$('hideSecret').onclick=clearSecret;

let updateCandidate=null;
async function updateStatus(){const d=await api('/api/admin/update/status');$('updateInfo').textContent='Installiert: '+d.current+' · '+d.state+(d.message?' · '+d.message:'');}
$('updateCheck').onclick=()=>void adminTask(async()=>{updateCandidate=null;$('updateInstall').disabled=true;try{const d=await api('/api/admin/update/check');$('updateInfo').textContent=d.available?'Verfügbar: '+d.version+' · Commit '+d.sha:'Keine neuere Version (GitHub: '+d.version+')';if(d.available){updateCandidate=d;$('updateInstall').disabled=false;}}catch(e){$('updateInfo').textContent=e.message;}await compilerCheckUI041();});
$('updateStatus').onclick=()=>void adminTask(async()=>{await updateStatus();await compilerStatusUI041();});
$('updateInstall').onclick=()=>void adminTask(async()=>{if(!updateCandidate||!confirm('Version '+updateCandidate.version+' installieren? Der Dienst wird kurz neu gestartet.'))return;if(dirty())await saveAll();await api('/api/admin/update','POST',{sha:updateCandidate.sha});$('updateInstall').disabled=true;updateCandidate=null;$('updateInfo').textContent='Download und Installation angefordert. Nach dem Neustart Status abrufen und die Seite neu laden.';});

init041();


// BEGIN UNIFIED ACCOUNTS 050
function accountType050(){
 const agent=$('accountType050').value==='agent',own=!agent||$('accountWorkspace050').value==='new';
 for(const [id,visible] of [['accountEmailWrap050',!agent],['accountBootstrapWrap050',!agent],['accountWorkspaceWrap050',agent],['accountExpiryWrap050',agent],['accountLimitWrap050',own]])$(id).hidden=!visible;
 $('accountEmail').required=!agent;$('accountEmail').disabled=agent;$('accountExpiry050').disabled=!agent;$('accountWorkspace050').disabled=!agent;$('accountLimit').disabled=!own;
 if(agent)$('accountBootstrap').checked=false;
 $('accountCreateButton050').textContent=agent?'Benutzer anlegen / API-Key erzeugen':'Benutzer anlegen / Einladung senden';
 $('accountCreateHint050').textContent=agent?(own?'Ein neuer eigener Arbeitsbereich wird erstellt. Der Schlüssel wird nur einmal angezeigt.':'Dieser Agent erhält Zugriff auf alle Projekte und persönlichen Vorlagen des ausgewählten Arbeitsbereichs. Bestehendes Speicherlimit bleibt erhalten.'):'E-Mail-Benutzer erhalten einen Einladungslink zur Kennwortvergabe.';
}
async function createAccount050(){
 const agent=$('accountType050').value==='agent',name=$('accountName').value.trim(),d={type:agent?'agent':'human',name};
 if(!name)throw Error('Name erforderlich');
 if(agent){d.workspace=$('accountWorkspace050').value;const value=$('accountExpiry050').value;d.expires=value?new Date(value).toISOString():null;if(d.workspace==='new')d.limitMiB=Number($('accountLimit').value);if(d.workspace!=='new'&&!confirm('Agent erhält vollständigen Projekt- und Vorlagenzugriff auf den ausgewählten Arbeitsbereich. Fortfahren?'))return;}
 else{d.email=$('accountEmail').value;d.limitMiB=Number($('accountLimit').value);d.bootstrap=$('accountBootstrap').checked;}
 const r=await api('/api/admin/accounts','POST',d);
 // Show newly issued secret before refreshing anything. It cannot be recovered later.
 if(agent){showSecret(r);$('accountCreateHint050').textContent='Agent angelegt. Schlüssel jetzt kopieren und sicher hinterlegen.';}
 $('accountAdminStatus').textContent=agent?'Agentischer Benutzer erstellt.':r.mailed?'Einladung gesendet':'Konto erstellt, Mailversand fehlgeschlagen. Einladung erneut senden.';
 $('accountName').value='';$('accountEmail').value='';$('accountExpiry050').value='';
 await loadAdmin();await loadAccounts036();
 if(agent)$('secretValue').focus();
}
function renderAgentAccount050(rows,u){
 const row=document.createElement('div');row.className='account-row';
 const label=document.createElement('span'),expired=u.expires&&Date.parse(u.expires)<=Date.now();
 label.textContent=u.name+' · API-Key (Agent) · '+(u.workspaceName||u.workspace)+' · '+(u.ownerBlocked?'Arbeitsbereich gesperrt':!u.keyActive?'Gesperrt':expired?'Abgelaufen':'Aktiv')+' · '+bytesLabel(u.usedBytes)+' / '+u.limitMiB+' MiB · Ablauf: '+(u.expires?new Date(u.expires).toLocaleString('de-DE'):'unbegrenzt')+' · Letzte Nutzung: '+(u.lastUsed?new Date(u.lastUsed).toLocaleString('de-DE'):'–');row.append(label);
 const uri='/api/admin/keys/'+encodeURIComponent(u.id),reload=async()=>{await loadAdmin();await loadAccounts036();};
 row.append(adminButton(u.keyActive?'Sperren':'Aktivieren',async()=>{await api(uri,'PATCH',{active:!u.keyActive});await reload();}),
 adminButton('Bearbeiten',async()=>{const name=prompt('Benutzername',u.name);if(name===null)return;const expires=expiryInput(u.expires);if(expires===undefined)return;await api(uri,'PATCH',{name,expires});await reload();}),
 adminButton('Limit',async()=>{const n=prompt('Speicherlimit des gesamten Arbeitsbereichs (MiB)',String(u.limitMiB));if(n!==null){await api('/api/admin/workspaces/'+encodeURIComponent(u.workspace),'PATCH',{limitMiB:Number(n)});await reload();}}),
 adminButton('API-Key erneuern',async()=>{if(confirm('Der bisherige Schlüssel wird sofort ungültig. Fortfahren?')){showSecret(await api(uri+'/rotate','POST'));await reload();}}),
 adminButton('Löschen',async()=>{if(confirm('Agentenzugang widerrufen? Projekte und Vorlagen bleiben erhalten.')){await api(uri,'DELETE');await reload();}}));
 rows.append(row);
}
function init050(){
 $('accountType050').onchange=$('accountWorkspace050').onchange=accountType050;accountType050();
 $('testSecret050').onclick=()=>void adminTask(async()=>{
  const secret=$('secretValue').value;if(!secret)return;const status=$('secretStatus050');status.textContent='Verbindung wird geprüft …';
  try{const r=await fetch(PREFIX+'/api/agent/context',{headers:{Authorization:'Bearer '+secret},cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);const d=await r.json();status.textContent='Verbindung erfolgreich: ESS '+d.version+' · '+d.templates.length+' Vorlagen · '+d.designs.length+' Designs.';}catch(e){status.textContent='Verbindung fehlgeschlagen: '+e.message;}
 });
 $('copyAgentConfig050').onclick=async()=>{const text='ESS_BASE_URL='+location.origin+PREFIX+'\nESS_API_KEY=<sicher hinterlegter Schlüssel>\nESS_CONTEXT_PATH=/api/agent/context\nESS_RENDER_PATH=/api/agent/render';try{await navigator.clipboard.writeText(text);$('secretStatus050').textContent='Agentenkonfiguration kopiert (ohne Schlüssel).';}catch{$('secretStatus050').textContent=text;}};
}
// END UNIFIED ACCOUNTS 050

init050();

initFileMenu051();
