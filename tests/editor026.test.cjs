const fs=require('node:fs');const path=require('node:path');

function tests(src){
 const a=new Function(src+'\nreturn {scanEditorStructure,conservativeIndent,formatMarkup,headingMarkup,layoutRules};')();
 const check=(x,msg)=>{if(!x)throw Error(msg);};
 const st=a.scanEditorStructure('= Titel\n== Kapitel\n#let foo = 1\n#let bar(x) = x\n// #let fake = 1\n\x60\x60\x60typst\n= Kein Titel\n\x60\x60\x60\n= Ende');
 check(st.headings.length===3&&st.headings[2].line===9,'outline and raw');
 check(st.defs.length===2&&st.defs[1].fn&&st.defs[0].name==='foo','definitions');
 check(a.formatMarkup('strong','Wichtig')==='#strong[Wichtig]','semantic strong');
 check(a.formatMarkup('emph','')==='#emph[Text]','placeholder');
 check(a.formatMarkup('list','A\nB')==='#list([A], [B])','list');
 check(a.formatMarkup('link','A',{url:'https://example.com'})==='#link("https://example.com")[A]','link');
 check(a.formatMarkup('table','',{rows:2,cols:2}).includes('[Zelle 4]'),'table');
 check(a.formatMarkup('pagebreak','')==='\n#pagebreak()\n','pagebreak');
 check(a.headingMarkup('= Titel',2)==='== Titel','heading conversion');
 check(a.headingMarkup('== Titel',0)==='Titel','paragraph conversion');
 check(a.conservativeIndent('#set page(\npaper: "a4",\nmargin: 2cm,\n)')==='#set page(\n  paper: "a4",\n  margin: 2cm,\n)','indent');
 const safe='#table(\n[Text],\n[Text],\n)';check(a.conservativeIndent(safe)===safe,'preserve markup');
 check(a.layoutRules({paper:'a4',margin:'2',orientation:'false',font:'Libertinus Serif',size:'11',justify:'true'})==='#set page(paper: "a4", margin: 2cm, flipped: false)\n#set text(font: "Libertinus Serif", size: 11pt)\n#set par(justify: true)','layout');
 check(a.layoutRules({paper:'',margin:'',font:'',size:'',orientation:'',justify:''})==='','empty layout');
 return '14 editor assertions passed';
}

const src=fs.readFileSync(path.join(__dirname,'../frontend/studio.js'),'utf8');console.log(tests(src.split('// BEGIN EDITOR 026')[1].split('// END EDITOR 026')[0]));
const parts=src.split('// BEGIN TYPOGRAPHY TOOLS')[1].split('// END TYPOGRAPHY TOOLS')[0]+'\n'+src.split('// BEGIN EDITOR 026')[1].split('// END EDITOR 026')[0];
const a=new Function(parts+'\nreturn {insertLayoutRules};')();
const source='#set page(paper: "a4")\n#set text(size: 11pt)\n\n= Titel',edit=a.insertLayoutRules(source,'#set text(size: 14pt)');if(edit.at!==source.indexOf('= Titel'))throw Error('Layout preamble ordering');
console.log('Layout preamble test passed');
