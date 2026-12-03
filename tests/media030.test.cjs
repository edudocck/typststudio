const fs=require('node:fs'),path=require('node:path'),net=require('node:net');

function mediaTests(back,front,net,path){
 const b=new Function('net','path','fail',back+'\nreturn {publicIPv4,remoteURL,assetReferences,mediaKind};')(net,path,(s,m)=>Object.assign(Error(m),{status:s}));
 const a=new Function('typstRelative',front+'\nreturn {markdownBlocks,markdownToTypst,mdFormat,projectPath};')((from,to)=>path.posix.relative(path.posix.dirname(from),to));
 const assert=(ok,m)=>{if(!ok)throw Error(m);};
 for(const ip of ['127.0.0.1','10.1.2.3','192.168.0.1','169.254.169.254','100.100.100.100','172.31.0.1','0.0.0.0','224.1.1.1','192.0.2.1','198.51.100.5','203.0.113.1','::1'])assert(!b.publicIPv4(ip),'private '+ip);
 assert(b.publicIPv4('8.8.8.8'),'public IP');
 if(typeof URL!=='undefined'){
 for(const url of ['http://example.org','https://127.1/a','https://user@example.com','https://example.com:8443','https://[::1]/','https://2130706433/']){let rejected=false;try{b.remoteURL(url);}catch{rejected=true;}assert(rejected,'reject '+url);}
 assert(b.remoteURL('https://example.org/a').hostname==='example.org','public URL');
 }
 assert(b.assetReferences('kapitel/a.typ','#image("../medien/logo.png")\n// #image("fake.png")')[0].target==='medien/logo.png','static reference');
 assert(b.assetReferences('kapitel/a.md','![Logo](../medien/logo.png)')[0].target==='medien/logo.png','Markdown reference');
 assert(b.mediaKind('abc.webp')==='image'&&b.mediaKind('foo.yaml')==='data','classification');
 const s='# Titel\n\n**Fett** und *kursiv*\n\n- A\n- B\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![Logo](../medien/logo.png)\n\n\x60\x60\x60typst\n#text("Code")\n\x60\x60\x60';
 const blocks=a.markdownBlocks(s);assert(blocks.some(x=>x.kind==='table')&&blocks.some(x=>x.kind==='code')&&blocks.some(x=>x.kind==='list'),'blocks');
 const t=a.markdownToTypst(s,'kapitel/a.md','kapitel/a.typ',['medien/logo.png']);
 assert(t.source.startsWith('= #text("Titel")')&&t.source.includes('#strong[')&&t.source.includes('#table(')&&t.source.includes('#image("../medien/logo.png"')&&t.source.includes('#raw('),'conversion');
 assert(!t.warnings.length,'local image');
 assert(a.markdownToTypst('![x](https://example.org/x.png)','a.md','a.typ').warnings.length===1,'external image warning');
 assert(a.markdownToTypst('<script>alert(1)</script>','a.md','a.typ').source.includes('#text('),'literal HTML');
 assert(a.mdFormat('strong','A')==='**A**'&&a.mdFormat('underline','A')===null,'markdown toolbar');
 assert(a.markdownToTypst('A  \nB','a.md','a.typ').source.includes('#linebreak()'),'hard line break');
 assert(a.projectPath('a.md','../secret')==='','project path traversal');
 return 'Media and Markdown assertions passed';
}

const back=fs.readFileSync(path.join(__dirname,'../backend/server.mjs'),'utf8').split('// BEGIN MEDIA 030')[1].split('// END MEDIA 030')[0],front=fs.readFileSync(path.join(__dirname,'../frontend/studio.js'),'utf8').split('// BEGIN MEDIA EDITOR 030')[1].split('// END MEDIA EDITOR 030')[0];console.log(mediaTests(back,front,net,path));
