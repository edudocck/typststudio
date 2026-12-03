const fs=require('node:fs'),path=require('node:path');
function test(back,front){
 const a=new Function("fail",back+"\nreturn {defaultStyles,cleanLibrary,styleSource};")((s,m)=>Error(m));
 const clean=a.cleanLibrary(a.defaultStyles),src=a.styleSource(clean);
 if(clean.length!==40||new Set(clean.map(x=>x.group)).size!==5||!src.includes("#let merksatz(body,")||!src.includes('teacher: true')||!src.includes("studio-gesamtpunkte"))throw Error("style check");
 let rejected=false;try{a.cleanLibrary([clean[0],clean[0]])}catch{rejected=true;}if(!rejected)throw Error("duplicate accepted");
 const ui=new Function(front+"\nreturn {styleInsertion};")();
 if(ui.styleInsertion(clean.find(s=>s.id==="arbeitsauftrag"),"Test",{punkte:5})!=="#arbeitsauftrag(punkte: 5)[Test]")throw Error("insertion");
 return {styles:clean.length,groups:5,sourceLength:src.length};
}
const b=fs.readFileSync(path.join(__dirname,'../backend/server.mjs'),'utf8').split('// BEGIN STYLES 035')[1].split('// END STYLES 035')[0],j=fs.readFileSync(path.join(__dirname,'../frontend/studio.js'),'utf8').split('// BEGIN STYLE UI 035')[1].split('// END STYLE UI 035')[0];console.log(test(b,j));
