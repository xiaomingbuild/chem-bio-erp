import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative} from 'node:path';

const root=execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const evidence=join(root,'prototype/review-evidence/wp-core/K0-baseline');
mkdirSync(evidence,{recursive:true});

const sha256=file=>createHash('sha256').update(readFileSync(join(root,file))).digest('hex');
const status=git('status','--porcelain=v1','--untracked-files=normal').split('\n').filter(Boolean);
const preexisting=status.filter(line=>!line.includes('prototype/review-evidence/wp-core/')&&!line.includes('prototype/scripts/wp-core-k0.mjs'));
const tracked=execFileSync('git',['ls-files','-z','prototype/src','prototype/tests','prototype/workplan/WP-CORE-主数据组织与计划控制增强-2026-10-17.md'],{cwd:root,encoding:'utf8'})
  .split('\0').filter(Boolean).sort();
const manifest=tracked.map(file=>({file,sha256:sha256(file)}));
const aggregate=createHash('sha256').update(manifest.map(row=>`${row.sha256}  ${row.file}`).join('\n')).digest('hex');
const baseline={
  generatedAt:new Date().toISOString(),
  branch:git('branch','--show-current'),
  head:git('rev-parse','HEAD'),
  node:process.version,
  worktree:relative(root,process.cwd())||'.',
  preexistingStatus:preexisting,
  isolationRule:'Only explicit WP-CORE paths may be staged; pre-existing GAP-02 and historical evidence are excluded.',
  trackedSourceAndTestFiles:manifest.length,
  trackedSourceAndTestAggregateSha256:aggregate,
  manifest
};
writeFileSync(join(evidence,'baseline.json'),JSON.stringify(baseline,null,2)+'\n');
writeFileSync(join(evidence,'preexisting-status.txt'),preexisting.join('\n')+'\n');
console.log(JSON.stringify({branch:baseline.branch,head:baseline.head,node:baseline.node,preexisting:preexisting.length,tracked:manifest.length,aggregate},null,2));
