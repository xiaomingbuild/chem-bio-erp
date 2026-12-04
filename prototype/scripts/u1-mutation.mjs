// Mutations only touch disposable source copies, never the live workspace.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),out=path.join(repo,'prototype/review-evidence/unfinished/U1');
const mutations=[
 {id:'F-09-capability',file:'src/demo-state.mjs',from:'export function setBusinessDate(state,{date,reason,requestId},user){',to:'export function setBusinessDate(state,{date,reason,requestId},user){ return state;',test:'review-business-date',pattern:'U1-F09'},
 {id:'F-03',file:'src/erp-store.mjs',from:"ensure(String(x['加工费']??'').trim()!=='','请填写加工费；本次无加工费请填 0');",to:'/* mutation removes empty-fee guard */',test:'review-ledger',pattern:'U1-F03'},
 {id:'F-04',file:'src/erp-store.mjs',from:"if(!m.fields.includes(k)&&!(execute2&&requiredExecutionFields[d.code]?.has(k)))return false;",to:'if(!m.fields.includes(k))return false;',test:'review-ledger',pattern:'U1-F04'},
 {id:'F-06',file:'src/erp-store.mjs',from:'if(cost)addVoucher(s,d,cost,"盘点差异 "+l.id,b.account,"6602 管理费用");',to:'if(cost)addVoucher(s,d,cost,"盘点差异 "+l.id,"1403 原材料","6602 管理费用");',test:'review-ledger',pattern:'U1-F06'},
 {id:'F-09-auth',file:'src/demo-state.mjs',from:"check(user.role==='系统管理员'&&!user.scope&&!user.warehouses?.length,'设置业务日需要未限制组织和仓库范围的系统管理员');",to:'/* mutation removes administrator and scope restriction */',test:'review-business-date',pattern:'U1-F09'},
 {id:'F-09-audit',file:'src/demo-state.mjs',from:"audit(s,'BUSINESS-DATE',user,'设置演示业务日',previous+' → '+next+'；'+reason.trim());",to:'/* mutation removes audit */',test:'review-business-date',pattern:'U1-F09'},
 {id:'F-09-idempotence',file:'src/demo-state.mjs',from:'if(requestId){const prior=s.businessDateChanges.find',to:'if(false){const prior=s.businessDateChanges.find',test:'review-business-date',pattern:'U1-F09'}
];
const results=[];
for(const m of mutations){const temp=fs.mkdtempSync(path.join(os.tmpdir(),'chem-bio-u1-mutation-')),p=path.join(temp,'prototype');fs.mkdirSync(p);for(const folder of ['src','tests','scripts'])fs.cpSync(path.join(repo,'prototype',folder),path.join(p,folder),{recursive:true});fs.copyFileSync(path.join(repo,'prototype/package.json'),path.join(p,'package.json'));fs.symlinkSync(path.join(repo,'prototype/node_modules'),path.join(p,'node_modules'),'dir');
 const run=()=>spawnSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern='+m.pattern,path.join(p,'tests/'+m.test+'.test.mjs')],{encoding:'utf8',timeout:30000});
 const baseline=run(),f=path.join(p,m.file),source=fs.readFileSync(f,'utf8');if(source.split(m.from).length!==2)throw Error('ambiguous mutation '+m.id);fs.writeFileSync(f,source.replace(m.from,m.to));const broken=run();fs.writeFileSync(f,source);const restored=run();
 const passed=baseline.status===0&&broken.status!==0&&!broken.error&&/not ok \d+ - U1-F/.test(broken.stdout)&&restored.status===0;
 results.push({id:m.id,passed,file:m.file,mutation:m.from+' -> '+m.to,baselineExit:baseline.status,mutantExit:broken.status,restoredExit:restored.status,failure:broken.stdout.match(/not ok[^]*?(?=\n# Subtest:|\n1\.\.)/)?.[0],isolatedCopy:temp});fs.rmSync(temp,{recursive:true,force:true});
}
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'domain-mutation.json'),JSON.stringify(results,null,2)+'\n');console.log(results.map(({id,passed})=>({id,passed})));if(results.some(r=>!r.passed))process.exitCode=1;
