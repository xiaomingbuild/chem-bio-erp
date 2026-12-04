import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'rollup/parseAst';

const args=process.argv.slice(2),option=name=>args.includes(name)?args[args.indexOf(name)+1]:null;
const root=path.resolve(option('--root')||path.join(path.dirname(fileURLToPath(import.meta.url)),'../..'));
const source=path.join(root,'prototype/src'),graph=new Map(),errors=[],external=[];
const relative=file=>path.relative(root,file),code=file=>/\.(mjs|jsx|js)$/.test(file);
function resolveLocal(file,specifier){
  const target=path.resolve(path.dirname(file),specifier);
  return [target,...['.mjs','.jsx','.js','.json','.css'].map(ext=>target+ext),...['index.mjs','index.jsx','index.js'].map(name=>path.join(target,name))].find(candidate=>fs.existsSync(candidate)&&fs.statSync(candidate).isFile());
}
function visitFile(file){
  if(graph.has(file))return;
  const edges=new Set();graph.set(file,edges);
  let ast;
  try{ast=parseAst(fs.readFileSync(file,'utf8'),{jsx:true});}
  catch(error){errors.push({file:relative(file),kind:'parse',message:error.message});return;}
  function walk(node){
    if(!node||typeof node!=='object')return;
    if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration','ImportExpression'].includes(node.type)&&node.source){
      const specifier=node.source.type==='Literal'?node.source.value:node.source.type==='TemplateLiteral'&&!node.source.expressions.length?node.source.quasis[0].value.cooked:null;
      if(typeof specifier!=='string')errors.push({file:relative(file),kind:'unresolved-dynamic-import',offset:node.start});
      else if(specifier.startsWith('.')){
        const target=resolveLocal(file,specifier);
        if(!target)errors.push({file:relative(file),kind:'unresolved-local-import',specifier});
        else if(!target.startsWith(root+path.sep))errors.push({file:relative(file),kind:'outside-repository-import',specifier});
        else if(code(target)){edges.add(target);visitFile(target);}
      }else external.push({file:relative(file),specifier});
    }
    for(const value of Object.values(node)){
      if(Array.isArray(value))value.forEach(walk);
      else if(value&&typeof value==='object')walk(value);
    }
  }
  walk(ast);
}
function scan(directory){for(const item of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,item.name);if(item.isDirectory())scan(file);else if(code(file))visitFile(file);}}
scan(source);
// Tarjan SCC detects every cyclic component, including self imports, without treating parser errors as empty edges.
let next=0;const indices=new Map(),low=new Map(),stack=[],active=new Set(),cycles=[];
function connect(file){
  indices.set(file,next);low.set(file,next++);stack.push(file);active.add(file);
  for(const dependency of graph.get(file)){
    if(!indices.has(dependency)){connect(dependency);low.set(file,Math.min(low.get(file),low.get(dependency)));}
    else if(active.has(dependency))low.set(file,Math.min(low.get(file),indices.get(dependency)));
  }
  if(low.get(file)===indices.get(file)){
    const component=[];let member;
    do{member=stack.pop();active.delete(member);component.push(member);}while(member!==file);
    if(component.length>1||graph.get(file).has(file))cycles.push(component.map(relative).sort());
  }
}
for(const file of graph.keys())if(!indices.has(file))connect(file);
const edges=[...graph].flatMap(([from,targets])=>[...targets].map(to=>({from:relative(from),to:relative(to)}))).sort((a,b)=>(a.from+a.to).localeCompare(b.from+b.to));
const reverse=edges.filter(edge=>edge.from.startsWith('prototype/src/domain/')&&edge.to==='prototype/src/erp-store.mjs');
const report={passed:!errors.length&&!cycles.length&&!reverse.length,mode:args.includes('--baseline')?'baseline-observation':'acceptance',files:graph.size,edges,cycles,reverse,errors,externalPackages:[...new Set(external.map(x=>x.specifier))].sort(),boundary:'All src JS/JSX/MJS and reachable repository JS dependencies; static imports, re-exports and literal dynamic imports; nonliteral dynamic imports fail closed. CSS/JSON are resolved but not JavaScript graph nodes.'};
if(option('--out'))fs.writeFileSync(option('--out'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:report.passed,mode:report.mode,files:report.files,cycles:cycles.length,reverse:reverse.length,errors},null,2));
if(errors.length||!args.includes('--baseline')&&!report.passed)process.exitCode=1;
