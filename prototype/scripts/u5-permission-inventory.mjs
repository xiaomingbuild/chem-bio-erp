import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import crypto from 'node:crypto';import {parseAst} from 'rollup/parseAst';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),out=path.join(root,'prototype/review-evidence/unfinished/U5');
const names=new Set(['moduleAllowed','operationAllowed','recordAllowed','approverBlock','docApprovers','requireAccess','resolveUser','delegationActive']);
const rows=[],duties=[],files=[];
function walk(n,source,file,ancestors=[]){if(!n||typeof n!=='object')return;
 const enclosing=[...ancestors].reverse().find(x=>x.type==='FunctionDeclaration'||x.type==='VariableDeclarator'&&['ArrowFunctionExpression','FunctionExpression'].includes(x.init?.type));
 const context=enclosing?.id?.name||'module';
 if(n.type==='CallExpression'&&names.has(n.callee?.name)){
  const parent=ancestors.at(-1);rows.push({id:'U5-C'+String(rows.length+1).padStart(3,'0'),file,line:source.slice(0,n.start).split('\n').length,start:n.start,end:n.end,context,primitive:n.callee.name,source:source.slice(n.start,n.end),parentType:parent?.type,parentSource:parent?source.slice(parent.start,parent.end):'',domainBasis:'prototype/src/domain/'+(['approverBlock','docApprovers'].includes(n.callee.name)?'core.mjs':'authorization.mjs')+'#'+n.callee.name});
 }
 if(n.type==='BinaryExpression'&&['===','!=='].includes(n.operator)){
  const text=source.slice(n.start,n.end);if(/\b(?:user|currentUser|actor)\.id\b/.test(text)&&context!=='person')duties.push({id:'U5-D'+String(duties.length+1).padStart(3,'0'),file,line:source.slice(0,n.start).split('\n').length,start:n.start,end:n.end,context,source:text});
 }
 for(const[k,v]of Object.entries(n))if(!['start','end'].includes(k)){if(Array.isArray(v))v.forEach(x=>walk(x,source,file,[...ancestors,n]));else if(v&&typeof v==='object')walk(v,source,file,[...ancestors,n]);}
}
for(const name of fs.readdirSync(path.join(root,'prototype/src')).filter(f=>f.endsWith('.jsx')).sort()){
 const file='prototype/src/'+name,source=fs.readFileSync(path.join(root,file),'utf8'),count=rows.length,ds=duties.length;walk(parseAst(source,{jsx:true}),source,file);if(count!==rows.length||ds!==duties.length)files.push({file,sha256:crypto.createHash('sha256').update(source).digest('hex')});
}
const report={files,calls:rows,duties,counts:{calls:rows.length,duties:duties.length,files:files.length,primitives:Object.fromEntries([...names].map(n=>[n,rows.filter(x=>x.primitive===n).length]))}};
const baseline=process.argv.includes('--baseline');if(!rows.length&&!baseline&&process.argv.includes('--strict'))throw Error('No permission calls found; inspect adapter coverage explicitly');
fs.writeFileSync(path.join(out,baseline?'permission-baseline.json':'inventory-final.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report.counts));
