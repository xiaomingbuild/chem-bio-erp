import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree} from './helpers/source-ast.mjs';
import {seed,create,requiredHeaderField} from '../src/erp-store.mjs';
import {users} from '../src/domain/context.mjs';
import {costCenterOptions} from '../src/domain/organization.mjs';
import {usageOptions,marketOptions,regulatoryOptions} from '../src/header-options.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const module=code=>modules.find(m=>m.code===code);

test('UX-FLOW-01 #3: purchase header choices come from organization, configuration and published materials',()=>{
  const s=seed(modules),org=s.organization,context={org,date:'2026-09-25'};
  assert.deepEqual(costCenterOptions(s,org,'2026-09-25'),['制造中心']);
  assert.deepEqual(costCenterOptions(s,'示例化工生物 · 二工厂','2026-09-25'),['供应链中心'],'cost centers stay inside their organization');
  assert.deepEqual(costCenterOptions(s,org,'2025-12-31'),[],'not yet effective cost centers are not offered');
  assert.ok(usageOptions(s,context).includes('食品配料'));
  assert.ok(marketOptions(s,context).includes('国内'));
  assert.equal(regulatoryOptions(s,context)[0],'非管制');
  assert.ok([usageOptions,marketOptions,regulatoryOptions].every(f=>new Set(f(s,context)).size===f(s,context).length),'choices are unique');
});

test('UX-FLOW-01 #3: 管制类别 is no longer required while 适用市场 now is, matching the compliance rules',()=>{
  const s=seed(modules),{s:next,id}=create(s,modules,'PR',users[0]),d=next.docs[id];
  assert.equal(requiredHeaderField(d,module('PR'),'管制类别'),false,'header category is only a declaration; lines carry the real classification');
  assert.equal(requiredHeaderField(d,module('PR'),'适用市场'),true,'strict compliance contexts need a market on every line');
  assert.equal(requiredHeaderField(d,module('PR'),'用途'),true);
  assert.equal(requiredHeaderField(d,module('PR'),'成本中心'),true);
  assert.equal(requiredHeaderField(d,module('PR'),'购前凭证'),false);
});

test('UX-FLOW-01 #3/#5: the PR form renders these fields as selects and pins the line identity columns',()=>{
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const source=pageTree();
  assert.ok(hasCode(source,"['PR','PO'].includes(c)&&['用途','适用市场','成本中心','管制类别'].includes(k)"),'请购与采购的表头字段为下拉');
  assert.ok(hasCode(source,'({...$$,title: "行", width: tokens.columns.rowNumber, fixed: "left",...$$})'),'行号列固定在左');
  assert.ok(hasCode(source,'({...$$,fixed: index === 0 ? "left" : undefined,...$$})'),'首个明细列固定在左');
  assert.ok(hasCode(source,'({...$$,width: tokens.columns.removeAction, fixed: "right",...$$})'),'删除列固定在右');
});
