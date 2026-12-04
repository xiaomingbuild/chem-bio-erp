// WP-FIX GOV-01: regenerate the §14.4 U01–U36 scenario index from an actual run of tests/u-scenarios-*.test.mjs.
// Usage (from prototype/): node scripts/u-scenario-index.mjs <out-dir>
// Writes <out-dir>/u-scenarios.tap (raw TAP of the scenario files plus the catalog check) and
// <out-dir>/scenario-index.json (one row per executed scenario test, plus a per-U summary).
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.resolve(root,process.argv[2]||'review-evidence/wp-fix/F0');
const files=fs.readdirSync(path.join(root,'tests')).filter(name=>/^u-scenarios-.+\.test\.mjs$/.test(name)).sort();
const env={...process.env};delete env.NODE_TEST_CONTEXT;
const run=spawnSync(process.execPath,['--test','--test-reporter=tap','tests/u-scenarios.test.mjs',...files.map(f=>'tests/'+f)],{cwd:root,env,encoding:'utf8',maxBuffer:64*1024*1024});
fs.writeFileSync(path.join(out,'u-scenarios.tap'),run.stdout);

// Static titles locate the file of each executed test; a template title (for-loop) matches by its literal prefix.
const titled=/test\(\s*(['`])(U\d\d \(WP-FIX [A-Z0-9]+-[0-9A-Za-z]+\)[^'`]*)\1/g;
const statics=files.flatMap(file=>[...fs.readFileSync(path.join(root,'tests',file),'utf8').matchAll(titled)].map(m=>({file,title:m[2],prefix:m[2].split('${')[0]})));
const rows=run.stdout.split('\n').map(line=>line.match(/^(not ok|ok) \d+ - (U\d\d) \(WP-FIX ([^)]+)\)(.*?)(?: # (TODO|SKIP)(?: (.*))?)?$/)).filter(Boolean).map(m=>{
  const title=`${m[2]} (WP-FIX ${m[3]})${m[4]}`,source=statics.find(s=>s.title===title)||statics.find(s=>s.prefix!==s.title&&title.startsWith(s.prefix));
  const result=m[5]==='SKIP'?'跳过':m[5]==='TODO'?(m[1]==='ok'?'todo（已通过，须改为普通测试）':'todo（当前失败）'):(m[1]==='ok'?'通过':'失败');
  return {u:m[2],issue:m[3],title,file:source?'prototype/tests/'+source.file:null,todo:m[5]==='TODO'?(m[6]||''):null,result};
});
const byU={};
for(const row of rows){const u=byU[row.u]||={pass:0,todo:0,other:0,issues:[]};if(row.result==='通过')u.pass++;else if(row.result==='todo（当前失败）')u.todo++;else u.other++;if(row.issue!=='GOV-01'&&!u.issues.includes(row.issue))u.issues.push(row.issue);}
const summary=Object.fromEntries(Object.entries(byU).sort().map(([u,v])=>[u,{status:v.other?'有失败或跳过':!v.todo?'全部通过':!v.pass?'仅 todo':'部分通过',pass:v.pass,todo:v.todo,todoIssues:v.issues}]));
const count=key=>rows.filter(r=>r.result===key).length;
const index={generatedBy:'prototype/scripts/u-scenario-index.mjs',generatedFrom:files.map(f=>'prototype/tests/'+f),node:process.version,totals:{tests:rows.length,pass:count('通过'),todoFailing:count('todo（当前失败）'),todoPassing:count('todo（已通过，须改为普通测试）'),failed:count('失败'),skipped:count('跳过')},summary,scenarios:rows};
fs.writeFileSync(path.join(out,'scenario-index.json'),JSON.stringify(index,null,1)+'\n');
console.log(JSON.stringify(index.totals));
