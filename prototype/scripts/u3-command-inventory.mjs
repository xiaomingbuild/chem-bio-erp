import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {parseAst} from 'rollup/parseAst';
import {masterReviewTypes} from '../src/domain/master-reviews.mjs';
import {recallControlCommands} from '../src/domain/recall.mjs';
import {varianceCommands} from '../src/domain/variance.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const text=fs.readFileSync(path.join(root,'prototype/src/erp-store.mjs'),'utf8');
const ast=parseAst(text),command=ast.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name==='command');
if(!command)throw Error('command declaration missing');
const slice=node=>text.slice(node.start,node.end),sets={masterReviewTypes:[...masterReviewTypes],recallControlCommands:[...recallControlCommands],varianceCommands:[...varianceCommands]};
function actions(node){
  if(node.type==='BinaryExpression'&&['===','=='].includes(node.operator)&&node.left.type==='Identifier'&&node.left.name==='type'&&node.right.type==='Literal')return [node.right.value];
  if(node.type==='LogicalExpression')return [...actions(node.left),...actions(node.right)];
  if(node.type==='CallExpression'&&node.callee.type==='MemberExpression'&&['includes','has'].includes(node.callee.property.name)&&node.arguments[0]?.name==='type'){
    const object=node.callee.object;
    if(object.type==='ArrayExpression'&&object.elements.every(item=>item.type==='Literal'))return object.elements.map(item=>item.value);
    if(object.type==='Identifier'&&sets[object.name])return sets[object.name];
    throw Error('Unresolved action condition: '+slice(node));
  }
  return [];
}
let branch=command.body.body.find(node=>node.type==='IfStatement'&&slice(node.test)==='type === "submit"');
if(!branch)throw Error('Baseline lifecycle chain missing; this inventory must run before migration');
const handlers=[];
while(branch?.type==='IfStatement'){
  const names=[...new Set(actions(branch.test))];if(!names.length)throw Error('Unmapped branch: '+slice(branch.test));
  handlers.push({actions:names,condition:slice(branch.test),lines:slice(branch.consequent).split('\n').length,bodyHash:createHash('sha256').update(slice(branch.consequent)).digest('hex'),body:slice(branch.consequent)});
  branch=branch.alternate;
}
if(branch.type!=='ThrowStatement'||!slice(branch).includes('不支持该操作'))throw Error('Unknown action rejection changed');
handlers.unshift({actions:[...varianceCommands],condition:'varianceCommands.has(type)',specialEarlyDispatch:true});
const all=handlers.flatMap(row=>row.actions);if(new Set(all).size!==all.length)throw Error('Duplicate command actions');
const report={source:'prototype/src/erp-store.mjs',commandLines:slice(command).split('\n').length,actions:all.sort(),handlerGroups:handlers.length,handlers,unknownAction:slice(branch),sourceHash:createHash('sha256').update(text).digest('hex')};
const output=process.argv[2];if(output)fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({actions:all.length,handlerGroups:handlers.length,commandLines:report.commandLines}));
