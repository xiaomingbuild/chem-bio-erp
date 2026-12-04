import {readdirSync,readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const directory=path.dirname(fileURLToPath(import.meta.url));
const available=readdirSync(directory).filter(name=>name.endsWith('-desktop.mjs')).sort();
const requested=process.argv.slice(2);
if(requested[0]==='list'){
  console.log(available.map(name=>name.replace(/\.mjs$/,'')).join('\n'));
  process.exit(0);
}
if(!requested.length){
  console.error('请指定桌面检查脚本；使用 list 查看清单，scenes 执行十三场景，all 执行冻结的既有专项。');
  process.exit(2);
}
const group=['all','scenes'].includes(requested[0])?requested[0]:null;
let names;
if(group){
  if(requested.length!==1){console.error('分组不能与其他参数混用');process.exit(2);}
  const manifest=JSON.parse(readFileSync(path.join(directory,'u2-desktop-manifest.json'),'utf8'));
  names=group==='all'?manifest.legacyAll:manifest.scenes.map(row=>row.script);
  if(!Array.isArray(names)||!names.length||new Set(names).size!==names.length||group==='scenes'&&(names.length!==13||new Set(manifest.scenes.map(row=>row.id)).size!==13)){
    console.error('冻结清单为空、重复或十三场景缺项');process.exit(2);
  }
}else names=requested.map(item=>item.endsWith('.mjs')?item:`${item}.mjs`);
if(!group&&names.some(name=>!available.includes(name))){console.error('未知桌面检查：'+names.find(name=>!available.includes(name)));process.exit(2);}
const summary={group:group||'explicit',expected:names.length,executed:0,passed:0,failed:0,notRun:0,results:[]};
for(const name of names){
  if(path.basename(name)!==name||!available.includes(name)||!existsSync(path.join(directory,name))){
    summary.notRun++;summary.results.push({script:name,status:'not_run',reason:'脚本缺失或未注册'});continue;
  }
  const result=spawnSync(process.execPath,[path.join(directory,name)],{stdio:'inherit'});
  summary.executed++;
  const passed=result.status===0&&!result.error;
  summary[passed?'passed':'failed']++;
  summary.results.push({script:name,status:passed?'passed':'failed',exitCode:result.status,error:result.error?.message||null});
}
console.log('DESKTOP_RUN_SUMMARY '+JSON.stringify(summary));
if(summary.failed||summary.notRun||summary.executed!==summary.expected)process.exit(1);
