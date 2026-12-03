'use strict';
const PREFIX=location.pathname.startsWith('/typst/')?'/typst':'';
const $=id=>document.getElementById(id);let token='',project='',selected='',tree=[],main=null,tabs=new Map(),current='',editor=null,ready=false,active=false,timer=null,pdfUrl=null,fontNames=[],collapsed=new Set(),ignore=false,pending=false;
const textFile=p=>/\.(typ|txt|md|csv|json|xml|bib|svg)$/i.test(p),base=()=>'/api/projects/'+encodeURIComponent(project),dirty=()=>[...tabs.values()].some(t=>t.value!==t.saved);
const setting=(k,v)=>{try{if(v===undefined)return localStorage.getItem('typst-'+k);localStorage.setItem('typst-'+k,v);}catch{}};
function status(s,error=false){$('status').textContent=s;$('status').classList.toggle('error',error);}
function diag(s=''){$('diagnostics').hidden=!s;$('diagnostics').open=!!s;$('messages').textContent=s;renderDiagnostics(s);}
async function request(url,method='GET',data){const r=await fetch(PREFIX+url,{method,headers:{Authorization:'Bearer '+token,...(data!==undefined?{'Content-Type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});if(!r.ok){let msg;try{msg=(await r.json()).error;}catch{}throw Object.assign(Error(r.status===401?'Nicht autorisiert (HTTP 401). Bitte neu anmelden.':(msg||'HTTP '+r.status)),{status:r.status});}return r;}
async function api(...args){return (await request(...args)).json();}
async function task(fn){if(active)return;active=true;clearTimeout(timer);controls();try{await fn();}catch(e){status(e.message,true);}finally{active=false;controls();if(pending&&$('auto').checked&&project&&main)schedule();}}
function controls(){$('adminOpen').disabled=active||!token;const has=!!project,doc=!!current;for(const id of ['save','compile','renameProject','deleteProject','zipExport','newFile','newFolder','upload','refresh','mainFile'])$(id).disabled=active||!has;for(const id of ['move','copy','deleteFile'])$(id).disabled=active||!has||!selected;for(const id of ['newProject','zipImport','projects','logout','loadFonts','loadTemplates'])$(id).disabled=active||!token;for(const id of ['downloadSource'])$(id).disabled=active||!doc;$('downloadPdf').disabled=active||!pdfUrl;$('full').disabled=!pdfUrl;$('compile').disabled=active||!main;$('fallback').disabled=!doc||active;editor?.updateOptions({readOnly:active||!doc});}
function setPreview(blob){if(pdfUrl)URL.revokeObjectURL(pdfUrl);pdfUrl=blob?URL.createObjectURL(blob):null;$('pdfFrame').hidden=!pdfUrl;$('emptyPreview').hidden=!!pdfUrl;if(pdfUrl)$('pdfFrame').src=pdfUrl;else $('pdfFrame').removeAttribute('src');$('previewState').textContent=pdfUrl?'Aktuell':'Keine Vorschau';controls();}
function stale(){if(pdfUrl)$('previewState').textContent='Älterer Stand';}
function schedule(){clearTimeout(timer);pending=$('auto').checked&&!!project&&!!main;if(pending&&!active)timer=setTimeout(()=>{pending=false;void task(compile);},1000);}
function change(value){if(ignore||!current)return;tabs.get(current).value=value;stale();renderTabs();position();schedule();}
function position(){let pos=editor?.getPosition();if(!pos){let a=$('fallback').value.slice(0,$('fallback').selectionStart).split('\n');pos={lineNumber:a.length,column:a.at(-1).length+1};}$('position').textContent=current?`Zeile ${pos.lineNumber} · Spalte ${pos.column}`:'Kein Dokument';}
function showEditor(){ignore=true;const t=tabs.get(current);if(editor){if(t&&!t.model){t.model=monaco.editor.createModel(t.value,current.endsWith('.typ')?'typst':'plaintext',monaco.Uri.parse('inmemory://studio/'+encodeURIComponent(project)+'/'+current.split('/').map(encodeURIComponent).join('/')));t.model.onDidChangeContent(()=>{if(current&&tabs.get(current)===t)change(t.model.getValue());});}editor.setModel(t?.model||null);if(t?.view)editor.restoreViewState(t.view);}else $('fallback').value=t?.value||'';ignore=false;position();controls();applyDiagnosticMarkers();}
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
function markers(message){applyDiagnosticMarkers();}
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
 if(!token||active)return [];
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
   if(!token||active)return {suggestions:[]};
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

if(window.require){window.require.config({paths:{vs:PREFIX+'/monaco/vs'}});window.require(['vs/editor/editor.main'],()=>{monaco.languages.register({id:'typst'});installTypstIntelliSense(monaco);monaco.languages.setMonarchTokensProvider('typst',{tokenizer:{root:[[/\/\/.*$/,'comment'],[/\/\*/,'comment','@comment'],[/^\s*=+\s.*$/,'keyword'],[/"(?:[^"\\]|\\.)*"/,'string'],[/#[a-zA-Z_][\w-]*/,'keyword'],[/\b(?:let|set|show|import|include|if|else|for|in|return|true|false|none|auto)\b/,'keyword'],[/\b\d+(?:\.\d+)?(?:pt|cm|mm|em|%|fr)?/,'number'],[/[{}()[\]]/,'delimiter'],[/\$[^$]*\$/,'string'],[/\*[^*]+\*/,'strong']],comment:[[/[^/*]+/,'comment'],[/\*\//,'comment','@pop'],[/[/*]/,'comment']]}});monaco.languages.setLanguageConfiguration('typst',{wordPattern:/[A-Za-z_][\w-]*/g,comments:{lineComment:'//',blockComment:['/*','*/']},brackets:[['{','}'],['[',']'],['(',')']],autoClosingPairs:[{open:'(',close:')'},{open:'[',close:']'},{open:'{',close:'}'},{open:'"',close:'"'}],indentationRules:{increaseIndentPattern:/[\[{(]\s*$/,decreaseIndentPattern:/^\s*[\]})]/}});$('editorHost').hidden=false;$('fallback').hidden=true;editor=monaco.editor.create($('editorHost'),{automaticLayout:true,theme:document.documentElement.dataset.theme==='dark'?'vs-dark':'vs',model:null,minimap:{enabled:false},fontSize:14,tabSize:2,insertSpaces:true,wordWrap:'on',scrollBeyondLastLine:false,quickSuggestions:{other:'on',comments:'off',strings:'on'},suggestOnTriggerCharacters:true,tabCompletion:'on',snippetSuggestions:'inline',acceptSuggestionOnEnter:'on',wordBasedSuggestions:'off'});editor.onDidChangeCursorPosition(position);editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>void task(saveAll));editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.Enter,()=>void task(compile));ready=true;showEditor();},()=>status('Monaco nicht geladen; einfacher Editor aktiv',true));}controls();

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
$('adminOpen').onclick=()=>void task(async()=>{clearSecret();$('adminError').textContent='';await loadAdmin();updateCandidate=null;$('updateInstall').disabled=true;$('adminDialog').showModal();try{await updateStatus();}catch(e){$('updateInfo').textContent=e.message;}});
$('adminClose').onclick=()=>{$('adminDialog').close();};$('adminDialog').addEventListener('close',clearSecret);
$('workspaceForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{await api('/api/admin/workspaces','POST',{name:$('workspaceName').value,limitMiB:Number($('workspaceLimit').value)});$('workspaceName').value='';await loadAdmin();});};
$('keyForm').onsubmit=e=>{e.preventDefault();void adminTask(async()=>{const value=$('keyExpiry').value;const expires=value?new Date(value).toISOString():null;showSecret(await api('/api/admin/keys','POST',{name:$('keyName').value,workspace:$('keyWorkspace').value,expires}));$('keyName').value='';$('keyExpiry').value='';await loadAdmin();});};
$('copySecret').onclick=async()=>{try{await navigator.clipboard.writeText($('secretValue').value);$('adminError').textContent='Schlüssel kopiert.';}catch{$('secretValue').focus();$('secretValue').select();$('adminError').textContent='Bitte Strg+C drücken.';}};
$('hideSecret').onclick=clearSecret;

let updateCandidate=null;
async function updateStatus(){const d=await api('/api/admin/update/status');$('updateInfo').textContent='Installiert: '+d.current+' · '+d.state+(d.message?' · '+d.message:'');}
$('updateCheck').onclick=()=>void adminTask(async()=>{updateCandidate=null;$('updateInstall').disabled=true;const d=await api('/api/admin/update/check');$('updateInfo').textContent=d.available?'Verfügbar: '+d.version+' · Commit '+d.sha:'Keine neuere Version (GitHub: '+d.version+')';if(d.available){updateCandidate=d;$('updateInstall').disabled=false;}});
$('updateStatus').onclick=()=>void adminTask(updateStatus);
$('updateInstall').onclick=()=>void adminTask(async()=>{if(!updateCandidate||!confirm('Version '+updateCandidate.version+' installieren? Der Dienst wird kurz neu gestartet.'))return;if(dirty())await saveAll();await api('/api/admin/update','POST',{sha:updateCandidate.sha});$('updateInstall').disabled=true;updateCandidate=null;$('updateInfo').textContent='Download und Installation angefordert. Nach dem Neustart Status abrufen und die Seite neu laden.';});
