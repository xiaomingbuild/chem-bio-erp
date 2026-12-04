#!/usr/bin/env node
// WP-FIX F9 GOV-05 (workplan G1: a number has one generated source). The plan documents cite test runs by id;
// the counts themselves are read here from the run's own output (node test summary, python unittest summary,
// vite build summary or a desktop check report) and written to review-evidence/test-counts.generated.md.
// Usage: node scripts/test-counts.mjs          regenerate
//        node scripts/test-counts.mjs --check  fail when the generated file is stale
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const prototype=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const evidence=path.join(prototype,'review-evidence');
export const generatedPath=path.join(evidence,'test-counts.generated.md');

// id → [what the run is, evidence file under prototype/review-evidence]. Documents link to #<id>.
export const runs={
  'k0-targeted-baseline':['WP-CORE K0 定向基线','wp-core/K0-baseline/targeted-baseline.tap'],
  'k1-author-directed':['WP-CORE K1 作者定向（返修后）','wp-core/K1-partner-identity/author-repair-targeted.tap'],
  'k1-author-adjacent':['WP-CORE K1 作者扩展邻接','wp-core/K1-partner-identity/author-targeted.tap'],
  'k1-independent-probe':['WP-CORE K1 独立探针（最终）','wp-core/K1-partner-identity/independent-probes-final.tap'],
  'k1-independent-integration':['WP-CORE K1 独立补充集成','wp-core/K1-partner-identity/independent-final-integration.tap'],
  'k2-author-directed':['WP-CORE K2 作者定向','wp-core/K2-mrp-gate/author-directed.tap'],
  'k2-author-adjacent':['WP-CORE K2 作者受影响邻接','wp-core/K2-mrp-gate/author-adjacent.tap'],
  'k2-blocker-retest':['WP-CORE K2 独立窄复核','wp-core/K2-mrp-gate/independent-blocker-retest.tap'],
  'k2-final-directed':['WP-CORE K2 独立最终定向','wp-core/K2-mrp-gate/independent-directed-final.tap'],
  'k3-author-directed':['WP-CORE K3 作者最终定向','wp-core/K3-budget-control/author-directed.tap'],
  'k3-author-adjacent':['WP-CORE K3 作者受影响邻接','wp-core/K3-budget-control/author-adjacent.tap'],
  'k3-independent-probe':['WP-CORE K3 独立探针','wp-core/K3-budget-control/independent-directed.tap'],
  'k3-blocker-recheck':['WP-CORE K3 独立窄复验','wp-core/K3-budget-control/independent-blocker-recheck.tap'],
  'k4-author-directed':['WP-CORE K4 作者定向','wp-core/K4-inventory-impairment/author-directed.tap'],
  'k4-author-adjacent':['WP-CORE K4 作者受影响邻接','wp-core/K4-inventory-impairment/author-adjacent.tap'],
  'k4-independent-probe':['WP-CORE K4 独立探针','wp-core/K4-inventory-impairment/independent-probe.tap'],
  'k4-independent-regression':['WP-CORE K4 独立受影响回归','wp-core/K4-inventory-impairment/independent-regression.tap'],
  'k5-author-directed':['WP-CORE K5 作者最终定向','wp-core/K5-multi-organization/author-directed.tap'],
  'k5-author-adjacent':['WP-CORE K5 作者受影响邻接','wp-core/K5-multi-organization/author-adjacent.tap'],
  'k5-recheck':['WP-CORE K5 独立窄复核','wp-core/K5-multi-organization/independent-recheck.tap'],
  'k6-full':['WP-CORE K6 Node 24 全量','wp-core/K6-full-regression/full-final.tap'],
  'k8-final-probe':['WP-CORE K8 最终独立探针','wp-core/K8-final-independent-acceptance/independent-final-probe.tap'],
  'k8-final-k3':['WP-CORE K8 K3 定向','wp-core/K8-final-independent-acceptance/independent-final-k3.tap'],
  'k8-module-directed':['WP-CORE K8 六模块定向','wp-core/K8-final-independent-acceptance/module-directed-regression.tap'],
  'k8-recheck-adjacent':['WP-CORE K8 授权/跨域/恢复邻接','wp-core/K8-final-independent-acceptance/independent-recheck-adjacent.tap'],
  'k8-final-u3':['WP-CORE K8 U3 精确冻结','wp-core/K8-final-independent-acceptance/independent-final-u3.tap'],
  'k8reg-before':['WP-CORE K8-REG-01 修复前全量','wp-core/K8-post-acceptance-regression/before-fix-full.tap'],
  'k8reg-after':['WP-CORE K8-REG-01 修复后全量','wp-core/K8-post-acceptance-regression/after-fix-full.tap'],
  'wpcfg-first-full':['WP-CFG 首次全量回归','workplan-execution/final-regression/wp-cfg-first-full-regression-failed.tap'],
  'wpcfg-full':['WP-CFG 全量回归','workplan-execution/final-regression/wp-cfg-full-regression.tap'],
  'wpbiz-full':['WP-BIZ 全量回归','workplan-execution/final-regression/wp-biz-full-regression.tap'],
  'final-build':['WP-CFG / WP-BIZ Node 24 构建','workplan-execution/final-regression/final-build.log'],
  'c5-targeted':['C5 独立紧凑回归','workplan-execution/final-cross-module/cfg-independent-targeted.tap'],
  'g7-targeted':['G7 业务跨模块回归','workplan-execution/final-cross-module/biz-targeted.log'],
  'g7-u3':['G7 U3 精确冻结','workplan-execution/final-cross-module/biz-u3.log'],
  'g7-probe':['G7 只读证据探针','workplan-execution/final-cross-module/biz-evidence-probe.log'],
  'ux-flow-01-full':['UX-FLOW-01 Node 24 全量','ux-flow-01/final-full.tap'],
  'ux-flow-01-desktop':['UX-FLOW-01 本批页面验收','ux-flow-01/ux-flow-01-desktop.json'],
};

// Reads the counts a run reported about itself. Throws when the file has no recognised summary.
export function runCounts(relative){
  const file=path.join(evidence,relative),text=fs.readFileSync(file,'utf8');
  if(relative.endsWith('.json')){
    const checks=JSON.parse(text).checks;if(!Array.isArray(checks))throw new Error(`${relative}: 没有 checks 列表`);
    const pass=checks.filter(c=>c.passed===true).length;return {kind:'页面检查',tests:checks.length,pass,fail:checks.length-pass};
  }
  const node=key=>{const m=text.match(new RegExp(`^(?:ℹ|#) ${key} (\\d+)$`,'m'));return m?Number(m[1]):undefined;};
  if(node('tests')!==undefined)return {kind:'node --test',tests:node('tests'),pass:node('pass'),fail:node('fail'),todo:node('todo')??0};
  const py=text.match(/^Ran (\d+) tests? in /m);
  if(py){const failed=text.match(/^FAILED \((?:failures=(\d+))?(?:, )?(?:errors=(\d+))?\)/m),fail=failed?Number(failed[1]||0)+Number(failed[2]||0):0;return {kind:'python unittest',tests:Number(py[1]),pass:Number(py[1])-fail,fail};}
  const build=text.match(/(\d+) modules transformed/);
  if(build)return {kind:'vite build',modules:Number(build[1])};
  throw new Error(`${relative}: 没有可识别的运行汇总`);
}

export function render(){
  const rows=Object.entries(runs).map(([id,[label,relative]])=>{const c=runCounts(relative);
    return `|<a id="${id}"></a>\`${id}\`|${label}|[${relative}](${relative})|${c.kind}|${c.tests??'—'}|${c.pass??'—'}|${c.fail??'—'}|${c.todo??'—'}|${c.modules??'—'}|`;});
  return ['# 测试与构建计数（生成）','',
    '<!-- GENERATED by prototype/scripts/test-counts.mjs; do not edit. Regenerate: cd prototype && node scripts/test-counts.mjs -->','',
    '计划与交付文档不手写测试数（workplan G1），只按编号引用本表；本表的数字逐项读自所列证据文件自身的运行汇总。','',
    '|编号|运行|证据|来源|tests|pass|fail|todo|构建模块|','|---|---|---|---|---:|---:|---:|---:|---:|',...rows,''].join('\n');
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const next=render();
  if(process.argv.includes('--check')){
    const current=fs.existsSync(generatedPath)?fs.readFileSync(generatedPath,'utf8'):'';
    if(current!==next){console.error('test-counts.generated.md 已过期：cd prototype && node scripts/test-counts.mjs');process.exit(1);}
    console.log(JSON.stringify({passed:true,runs:Object.keys(runs).length}));
  }else{fs.writeFileSync(generatedPath,next);console.log(`written ${path.relative(prototype,generatedPath)} (${Object.keys(runs).length} runs)`);}
}
