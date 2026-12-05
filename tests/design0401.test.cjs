const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const b=fs.readFileSync(path.join(__dirname,'../backend/server.mjs'),'utf8').split('// BEGIN DESIGN SYSTEM 040')[1].split('// END DESIGN SYSTEM 040')[0];
const j=fs.readFileSync(path.join(__dirname,'../frontend/studio.js'),'utf8');
const lib=new Function('fail',b+'\nreturn {cleanDesign040,designPresets040};')((s,m)=>Object.assign(Error(m),{status:s}));
const groups=new Function(j.slice(j.indexOf('const designFieldGroups040='),j.indexOf('const variableFieldsUI040='))+'\nreturn designFieldGroups040;')();
const fn=j.slice(j.indexOf('function designField040('),j.indexOf('function designGroup040('));
class Select{constructor(){this.options=[];this.selectedIndex=-1;this._value='';}add(o){this.options.push(o);}set value(v){this.selectedIndex=this.options.findIndex(o=>o.value===String(v));this._value=this.selectedIndex<0?'':String(v);}get value(){return this._value;}}
const doc={createElement(t){return t==='select'?new Select():{append(){},classList:{add(){}}};}};
const create=new Function('document','Option',fn+'\nreturn {designField040,designReadField040};')(doc,function(label,value){this.label=label;this.value=String(value);});
for(const p of lib.designPresets040){const d=lib.cleanDesign040(p.design);for(const [,fields] of groups)for(const [key,label,type,...opts] of fields)if(type==='select')assert.equal(create.designReadField040(create.designField040(label,type,opts,d[key])),d[key]);}
assert.throws(()=>lib.cleanDesign040({paper:''}),/Papierformat:/);assert.throws(()=>lib.cleanDesign040({size:0}),/Grundschrift/);console.log('0.4.0.1 select regression checks passed');
