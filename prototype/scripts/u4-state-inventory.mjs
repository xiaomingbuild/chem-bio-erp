import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {parseAst} from 'rollup/parseAst';
import {stateRegistry} from '../src/state/registry.mjs';import {seed} from '../src/erp-store.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),src=path.join(root,'prototype/src'),evidence=path.join(root,'prototype/review-evidence/unfinished/U4');
const frozen=JSON.parse(fs.readFileSync(path.join(evidence,'state-inventory.json'))),keys=new Set(Object.keys(stateRegistry)),expected=new Set([...frozen.keys.map(r=>r.key),'stateRegistryVersion']),writes=[],lazy=[],dynamic=[],errors=[];
for(const file of fs.readdirSync(src,{recursive:true}).filter(f=>/\.(mjs|jsx|js)$/.test(f))){const source=fs.readFileSync(path.join(src,file),'utf8');let ast;try{ast=parseAst(source,{jsx:true});}catch(error){errors.push({file,error:error.message});continue;}
 function walk(node){if(!node||typeof node!=='object')return;
  if(node.type==='AssignmentExpression'&&node.left?.type==='MemberExpression'&&['s','state'].includes(node.left.object?.name)){
   const left=node.left,entry={file,line:source.slice(0,node.start).split('\n').length,operator:node.operator};
   if(!left.computed||left.property.type==='Literal'){entry.key=left.computed?left.property.value:left.property.name;writes.push(entry);if(['||=','??='].includes(node.operator))lazy.push(entry);}else dynamic.push({...entry,key:source.slice(left.property.start,left.property.end)});
  }
  for(const value of Object.values(node))if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);
 }walk(ast);
}
const modules=JSON.parse(fs.readFileSync(path.join(src,'modules.json'))),initial=seed(modules),registrySource=fs.readFileSync(path.join(src,'state/registry.mjs'),'utf8'),registryAst=parseAst(registrySource),props=registryAst.body.find(n=>n.declaration?.declarations?.some(d=>d.id.name==='stateRegistry')).declaration.declarations[0].init.arguments[0].properties.map(p=>p.key.name||p.key.value);
const missingDeclaration=writes.filter(w=>!keys.has(w.key)),missingSeed=[...keys].filter(k=>!Object.hasOwn(initial,k)),unexpected=[...keys].filter(k=>!expected.has(k)),missingFrozen=[...expected].filter(k=>!keys.has(k));
const report={passed:!errors.length&&!lazy.length&&!missingDeclaration.length&&!missingSeed.length&&!unexpected.length&&!missingFrozen.length&&new Set(props).size===props.length,existingKeys:frozen.keys.length,declaredKeys:keys.size,seedKeys:Object.keys(initial).length,baselineLazy:frozen.counts,directLazyRemaining:lazy,missingDeclaration,missingSeed,unexpected,missingFrozen,errors,dynamicWrites:dynamic,writes,boundary:'Nested document, batch and per-period maps are not top-level state-key initialization. Dynamic registry writes are the sole declaration defaults; recovery replay keeps recorded keys, including unknown extensions.'};
const at=process.argv.indexOf('--out'),output=at>=0?process.argv[at+1]:path.join(evidence,'state-inventory-final.json');fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,declared:keys.size,lazy:lazy.length,errors:errors.length,missingDeclaration,missingSeed,unexpected,missingFrozen}));if(!report.passed)process.exitCode=1;
