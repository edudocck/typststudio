const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'../backend/server.mjs'),'utf8');
const x=new Function(src.split('// BEGIN TYPOGRAPHY 041')[1].split('// END TYPOGRAPHY 041')[0]+'\nreturn {fontRewrite041,record041,histSummary041};')();
const source='#set text(font: "Old", size: 11pt)\n#show heading: set text(font: "Old", weight: "bold")\n// #text(font: "Old")\n#text(font: dynamic)[A]\n#text(font: "Old")[B]';
const r=x.fontRewrite041(source,'Body','Head');assert.equal(r.count,3);assert.equal(r.warnings.length,1);assert.match(r.source,/font: "Head", weight: "bold"/);assert.match(r.source,/\/\/ #text\(font: "Old"\)/);assert.match(r.source,/font: "Body", size: 11pt/);
assert.equal(x.fontRewrite041('#text(font: "Other")[x]','New','New','Old').count,0);
for(let i=0;i<25;i++)x.record041('a','p',new Map([['main.typ',Buffer.from(String(i))]]),new Map([['main.typ',Buffer.from(String(i+1))]]),'step '+i);
assert.equal(x.histSummary041('a','p').undo.length,20);assert.deepEqual(x.histSummary041('b','p').undo,[]);
console.log('0.4.1 font rewrite, history limit and isolation passed');
