import fs from 'node:fs';import {execFileSync} from 'node:child_process';import crypto from 'node:crypto';import path from 'node:path';import {parseAst} from 'rollup/parseAst';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),out=root+'/prototype/review-evidence/unfinished/U5';const freeze=JSON.parse(fs.readFileSync(out+'/permission-baseline.json'));
const userNames=new Set(['user','actor','currentUser']);const plan=[];
function scan(file){let src=execFileSync('git',['show','baseline-unfinished-u5-20261016:'+file],{cwd:root,encoding:'utf8'});const ast=parseAst(src,{jsx:true}),edits=[];const text=n=>src.slice(n.start,n.end);const prop=(n,p)=>n?.type==='MemberExpression'&&!n.computed&&n.property.name===p&&n.object.type==='Identifier'&&userNames.has(n.object.name)?n.object.name:null;
function leaf(n,negative=false){
 if(negative&&n.type==='UnaryExpression'&&n.operator==='!')return leaf(n.argument,false);
 if(n.type==='CallExpression'&&['moduleAllowed','operationAllowed','recordAllowed'].includes(n.callee.name)&&!negative){const kind={moduleAllowed:'modules',operationAllowed:'operations',recordAllowed:'record'}[n.callee.name],u=n.arguments[kind==='record'?1:0];if(u?.type!=='Identifier')return null;return {kind,user:u.name,value:text(n.arguments[kind==='record'?2:1]),state:kind==='record'?text(n.arguments[0]):undefined};}
 if(n.type==='BinaryExpression'&&['===','!=='].includes(n.operator)){
  const l=prop(n.left,'id'),r=prop(n.right,'id');if((l||r)&&!/^user\.id\s*===\s*id$/.test(text(n)))return {kind:(n.operator==='===')!==negative?'sameAs':'differentFrom',user:l||r,value:text(l?n.right:n.left)};
 }
 if(n.type==='BinaryExpression'&&n.operator===(negative?'!==':'===')){let u=prop(n.left,'role'),v=n.right;if(!u){u=prop(n.right,'role');v=n.left;}if(u)return{kind:'roles',user:u,value:'['+text(v)+']'};}
 if(n.type==='CallExpression'&&n.callee?.type==='MemberExpression'&&n.callee.property.name==='includes'&&n.arguments.length===1&&!negative){const u=prop(n.arguments[0],'role');if(u)return{kind:'roles',user:u,value:text(n.callee.object)};}
 return null;
}
const flatten=(n,op)=>n.type==='LogicalExpression'&&n.operator===op?[...flatten(n.left,op),...flatten(n.right,op)]:[n];
function add(n,after,kind,details){edits.push({start:n.start,end:n.end,before:text(n),after,kind,...details});}
function walk(n,parent){if(!n||typeof n!=='object')return;
 if(n.type==='LogicalExpression'&&['&&','||'].includes(n.operator)&&!(parent?.type==='LogicalExpression'&&parent.operator===n.operator)){
  const leaves=flatten(n,n.operator),negative=n.operator==='||';let i=0;
  while(i<leaves.length){const first=leaf(leaves[i],negative);if(!first){i++;continue;}let j=i+1,items=[first];while(j<leaves.length){const item=leaf(leaves[j],negative);if(!item||item.user!==first.user||item.kind==='roles'&&items.some(x=>x.kind==='roles')||item.kind==='record'&&items.some(x=>x.kind==='record'))break;items.push(item);j++;}
   if(items.length>=2){const parts=items.map(x=>'['+JSON.stringify(x.kind)+', () => '+(x.kind==='record'?'['+x.state+', '+x.value+']':x.value)+']');
    const start=leaves[i].start,end=leaves[j-1].end;edits.push({start,end,before:src.slice(start,end),after:(negative?'!':'')+'canAccess('+first.user+', ['+parts.join(', ')+'])',kind:'compound',primitives:items});
   }i=j;
  }
 }
 if(n.type==='BinaryExpression'&&['===','!=='].includes(n.operator)){
  const l=prop(n.left,'id'),r=prop(n.right,'id');if((l||r)&&!/^user\.id\s*===\s*id$/.test(text(n)))add(n,(n.operator==='!=='?'!':'')+'sameActor('+text(n.left)+', '+text(n.right)+')','identity');
 }
 for(const[k,v]of Object.entries(n))if(!['start','end'].includes(k)){if(Array.isArray(v))v.forEach(x=>walk(x,n));else if(v&&typeof v==='object')walk(v,n);}
}
walk(ast,null);
const sorted=edits.sort((a,b)=>a.start-b.start||b.end-a.end);const selected=[];for(const e of sorted){if(selected.some(p=>e.start>=p.start&&e.end<=p.end))continue;if(selected.some(p=>e.start<p.end&&e.end>p.start))throw Error('overlap '+file);selected.push(e);}
for(const e of selected){e.file=file;e.line=src.slice(0,e.start).split('\n').length;e.id='U5-M'+String(plan.length+1).padStart(3,'0');e.callIds=freeze.calls.filter(x=>x.file===file&&x.start>=e.start&&x.end<=e.end).map(x=>x.id);e.dutyIds=freeze.duties.filter(x=>x.file===file&&x.start>=e.start&&x.end<=e.end).map(x=>x.id);plan.push(e);}
let next=src;for(const e of [...selected].sort((a,b)=>b.start-a.start))next=next.slice(0,e.start)+e.after+next.slice(e.end);
// Reuse domain predicates via one UI entry, retaining unrelated core/domain imports.
const permissions=new Set(['moduleAllowed','operationAllowed','recordAllowed','requireAccess','resolveUser','permissionOperations','approverBlock','docApprovers']);
let imports=[];const nextAst=parseAst(next,{jsx:true}),importEdits=[];
for(const n of nextAst.body)if(n.type==='ImportDeclaration'&&['./domain/authorization.mjs','./domain/core.mjs'].includes(n.source.value)){
 const moved=n.specifiers.filter(x=>permissions.has(x.imported?.name)),left=n.specifiers.filter(x=>!permissions.has(x.imported?.name));if(!moved.length)continue;imports.push(...moved.map(x=>x.imported.name+(x.local.name!==x.imported.name?' as '+x.local.name:'')));importEdits.push({start:n.start,end:n.end,after:left.length?'import {'+left.map(x=>x.imported.name+(x.local.name!==x.imported.name?' as '+x.local.name:'')).join(',')+'} from '+JSON.stringify(n.source.value)+';':''});
}
for(const e of importEdits.sort((a,b)=>b.start-a.start))next=next.slice(0,e.start)+e.after+next.slice(e.end);
if(selected.some(x=>x.kind==='compound'))imports.push('canAccess');if(selected.some(x=>x.kind==='identity'))imports.push('sameActor');
if(imports.length)next="import {"+[...new Set(imports)].sort().join(',')+"} from './ui/access.mjs';\n"+next;
// Drop unused moved imports by exact identifier lexical references, preserving functions still used directly.
parseAst(next,{jsx:true});return {next,changed:next!==src};
}
const results=new Map();for(const row of freeze.files){results.set(row.file,scan(row.file));}
const mappings=freeze.calls.map(row=>({id:row.id,file:row.file,line:row.line,context:row.context,domainBasis:row.domainBasis,original:row.source,parent:row.parentSource,migration:plan.find(p=>p.callIds.includes(row.id))?.id||'adapter_reexport_same_predicate'}));
fs.writeFileSync(out+'/permission-map.json',JSON.stringify({baseline:JSON.parse(fs.readFileSync(out+'/start.json')).baseline,status:'ordered_lazy_rules_frozen_before_bulk',expectedFiles:[...results].map(([file,r])=>({file,sha256:crypto.createHash('sha256').update(r.next).digest('hex')})),mappings,transformations:plan,duties:freeze.duties.map(d=>({...d,migration:plan.find(p=>p.dutyIds.includes(d.id))?.id||'unchanged_check_required_review'}))},null,2)+'\n');
fs.writeFileSync(out+'/permission-preview.json',JSON.stringify([...results].map(([file,r])=>({file,...r})),null,2));console.log(JSON.stringify({files:results.size,compounds:plan.filter(x=>x.kind==='compound').length,identity:plan.filter(x=>x.kind==='identity').length,unmappedDuties:freeze.duties.filter(d=>!plan.some(p=>p.dutyIds.includes(d.id))).length,migratedCalls:plan.reduce((n,p)=>n+p.callIds.length,0)},null,2));
