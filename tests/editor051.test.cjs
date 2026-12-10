const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),b=fs.readFileSync(path.join(root,'backend/server.mjs'),'utf8'),j=fs.readFileSync(path.join(root,'frontend/studio.js'),'utf8'),h=fs.readFileSync(path.join(root,'frontend/index.html'),'utf8');
const fail=(status,message)=>Object.assign(Error(message),{status});
const d=new Function('fail',b.split('// BEGIN DESIGN SYSTEM 040')[1].split('// END DESIGN SYSTEM 040')[0]+'\nreturn {cleanDesign040,libraryDesign051,numericDesignRanges051,numericHeadingRanges051,designPresets040,builtinTemplates040,templateContent040,layoutSource040,templateVariables040,cleanVariables040};')(fail);
const groups=new Function(j.slice(j.indexOf('const designFieldGroups040='),j.indexOf('const variableFieldsUI040='))+'\nreturn designFieldGroups040;')();
const ui=new Function(j.split('// BEGIN DESIGN VALIDATION 051')[1].split('// END DESIGN VALIDATION 051')[0]+'\nreturn {designReadField040,applyNumericRule051};')();
function field(v,rule){const el={value:String(v),validity:{badInput:false},setAttribute(){},removeAttribute(){},focus(){},scrollIntoView(){}};const f={el,wrap:{classList:{add(){},remove(){}},closest(){return null}},label:'Test',type:'number'};ui.applyNumericRule051(f,rule);return f;}
let combinations=0;
for(const preset of d.designPresets040)for(const t of d.builtinTemplates040){const clean=d.cleanDesign040(preset.design);
 for(const [,fields] of groups)for(const [k,,type,min,max] of fields)if(type==='number'){const rule=d.numericDesignRanges051[k];assert.equal(rule.min,min);assert.equal(rule.max,max);assert.equal(ui.designReadField040(field(clean[k],rule)),clean[k]);}
 for(const heading of clean.headings)for(const [k,rule] of Object.entries(d.numericHeadingRanges051))assert.equal(ui.designReadField040(field(heading[k],rule)),heading[k]);
 assert.match(d.layoutSource040(clean),/#?set page\(/);assert.match(d.templateContent040(t.id)['main.typ'],/#show: dokument-layout/);d.cleanVariables040(d.templateVariables040(t.id));combinations++;
}
assert.equal(combinations,28);
for(const value of [0,.03,.65,.8,4.999,5])assert.equal(ui.designReadField040(field(value,d.numericDesignRanges051.boxStroke)),d.cleanDesign040({boxStroke:value}).boxStroke);
for(const value of [-.01,5.01,NaN]){assert.throws(()=>ui.designReadField040(field(value,d.numericDesignRanges051.boxStroke)));assert.throws(()=>d.cleanDesign040({boxStroke:value}));}
assert.throws(()=>ui.designReadField040(field(2.5,d.numericDesignRanges051.outlineDepth)));
assert.throws(()=>d.cleanDesign040({outlineDepth:2.5}));
const repaired=d.libraryDesign051({boxStroke:7,outlineDepth:2.5,top:'invalid',left:17.125});assert.equal(repaired.design.boxStroke,5);assert.equal(repaired.design.outlineDepth,3);assert.equal(repaired.design.top,21);assert.equal(repaired.design.left,17.125);assert.equal(repaired.repairs.length,3);
assert.equal(d.libraryDesign051({boxStroke:.65}).repairs.length,0);
const fileCode=j.split('// BEGIN FILE ACTIONS 051')[1].split('// END FILE ACTIONS 051')[0];
const helpers=new Function('main',fileCode.slice(0,fileCode.indexOf('var fileMenuState051'))+'\nreturn {renamePath051,fileTarget051,inFileTree051};')('main.typ');
assert.equal(helpers.renamePath051('a/b.typ','c.typ'),'a/c.typ');assert.throws(()=>helpers.renamePath051('a/b.typ','../c'));assert.throws(()=>helpers.fileTarget051('main.typ','main.txt',false));assert.throws(()=>helpers.fileTarget051('a','a/b',false));assert.throws(()=>helpers.fileTarget051('a','layout.typ',false));assert.equal(helpers.fileTarget051('a','b',false),true);assert.equal(helpers.inFileTree051('ab/x','a'),false);
assert(h.indexOf('id="tree"')<h.indexOf('id="stylesOpen"')&&h.indexOf('id="stylesOpen"')<h.indexOf('id="mediaOpen"'));assert(h.includes('id="designForm040" novalidate'));
console.log('ESS 0.5.1: 28 template/design combinations, numeric validation, repairs and file path checks passed');
