const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const b=fs.readFileSync(path.join(__dirname,'../backend/server.mjs'),'utf8');
const lib=new Function('fail',b.split('// BEGIN DESIGN SYSTEM 040')[1].split('// END DESIGN SYSTEM 040')[0]+'\nreturn {templatePreamble052,templateContent040,builtinTemplates040};')((s,m)=>Object.assign(Error(m),{status:s}));
for(const t of lib.builtinTemplates040){
 const source=lib.templateContent040(t.id)['main.typ'];
 assert(source.startsWith(lib.templatePreamble052()));
 assert(!source.includes('\n#dokument-vorspann()\n'));
 if(t.id!=='letter')assert(source.includes('#if not dokument.at("deckblatt")'));
}
assert(b.includes('await write(main,templatePreamble052()+d.content)'));
console.log('All seven template scaffolds and agent renderer use conditional preamble');
