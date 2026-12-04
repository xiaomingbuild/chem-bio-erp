import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
const args=process.argv.slice(2),option=name=>args.includes(name)?args[args.indexOf(name)+1]:null;
const baseline=option('--baseline')||JSON.parse(fs.readFileSync(path.join(root,'prototype/review-evidence/unfinished/U3/start.json'),'utf8')).baseline;
const output=path.resolve(option('--out')||path.join(root,'prototype/review-evidence/unfinished/U3/equivalence-final.json'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cb-u3-equivalence-'));
const baselineRoot=path.join(temp,'baseline'),currentRoot=path.join(temp,'current');
fs.mkdirSync(baselineRoot);fs.mkdirSync(path.join(currentRoot,'prototype'),{recursive:true});
const archive=execFileSync('git',['archive',baseline,'prototype/src','prototype/tests/helpers'],{cwd:root,maxBuffer:128*1024*1024});
execFileSync('tar',['-xf','-','-C',baselineRoot],{input:archive});
for(const directory of ['src','tests/helpers'])fs.cpSync(path.join(args.includes('--baseline-only')?baselineRoot:root,'prototype',directory),path.join(currentRoot,'prototype',directory),{recursive:true});
const instrument=target=>{
  const file=path.join(target,'prototype/src/erp-store.mjs');let source=fs.readFileSync(file,'utf8');
  if((source.match(/function command\(/g)||[]).length!==1)throw Error('Expected one command declaration in '+target);
  source=source.replace('function command(','function __u3OriginalCommand(');
  source+=`\nfunction command(...args){
    const before=structuredClone(args[0]);
    try { const state=__u3OriginalCommand(...args);globalThis.__u3Trace?.({action:args[3],document:args[2],actor:args[4]?.id,state:structuredClone(state)});return state; }
    catch(error){globalThis.__u3Trace?.({action:args[3],document:args[2],actor:args[4]?.id,error:error.message,before,state:structuredClone(args[0])});throw error;}
  }\n`;
  fs.writeFileSync(file,source);
};
const runs=[];
for(const [label,target] of [['baseline',baselineRoot],['current',currentRoot]]){
  instrument(target);const trace=path.join(temp,label+'.json');
  const result=spawnSync(process.execPath,[path.join(here,'u3-trace-chain.mjs'),target,trace,...(option('--chain')?[option('--chain')]:[])],{encoding:'utf8',maxBuffer:16*1024*1024});
  fs.writeFileSync(path.join(temp,label+'.log'),result.stdout+result.stderr);
  runs.push({label,exit:result.status,stdout:result.stdout,stderr:result.stderr,trace});
}
const hash=value=>createHash('sha256').update(value).digest('hex');
function firstDifference(a,b,at='$'){
  if(Object.is(a,b))return null;
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return {path:at,expected:a,actual:b};
  const ak=Object.keys(a),bk=Object.keys(b);
  if(JSON.stringify(ak.slice().sort())!==JSON.stringify(bk.slice().sort()))return {path:at,expectedKeys:ak,actualKeys:bk};
  for(const key of ak){const difference=firstDifference(a[key],b[key],at+'.'+key);if(difference)return difference;}
  return null;
}
let difference=null,stages=[];
if(runs.every(run=>run.exit===0)){
  const before=JSON.parse(fs.readFileSync(runs[0].trace,'utf8')),after=JSON.parse(fs.readFileSync(runs[1].trace,'utf8'));
  difference=firstDifference(before,after);
  stages=before.records.map((record,index)=>({index,chain:record.chain,action:record.action||record.label,error:record.error||null,baselineHash:hash(JSON.stringify(record)),currentHash:hash(JSON.stringify(after.records[index])),equal:!firstDifference(record,after.records[index])}));
  fs.writeFileSync(output.replace(/\.json$/,'.traces.json.gz'),gzipSync(JSON.stringify({baseline:before,current:after})));
}
const report={passed:runs.every(run=>run.exit===0)&&stages.length>0&&!difference,baseline,mode:args.includes('--baseline-only')?'baseline-repeat':'migration-comparison',chain:option('--chain')||'all',temp,runs:runs.map(({trace,...run})=>({...run,trace})),difference,stages,boundary:'Isolated source copies only; command wrapper records full state after every public command and unchanged input on errors. Fixed Date and UUID. Purchase, production and finance use existing domain controls, not browser evidence.'};
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:report.passed,mode:report.mode,stages:stages.length,difference,temp,runs:runs.map(run=>({label:run.label,exit:run.exit,stderr:run.stderr.slice(0,2500)}))},null,2));
if(!report.passed)process.exitCode=1;
