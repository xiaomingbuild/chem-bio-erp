import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,jsxChildren,pageTree} from './helpers/source-ast.mjs';
import {seed,users,save,command,createContractOrder,requiredHeaderField} from '../src/erp-store.mjs';
import {requireReceiptPriceMatchAllowed} from '../src/domain/purchasing.mjs';
import {prepareExistingMaterialCompliance} from './helpers/compliance-fixture.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';

// WP-FIX 收尾包 desktop：桌面验收脚本 all/scenes 恢复全绿（AUD-1-ui-e2e-7 / AUD-1-tokens-and-tests-1）。脚本过期的问题按
// 现行规则修正脚本（见 review-evidence/wp-fix/closeout/desktop/notes.md）；产品缺陷先在此复现再修复。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor]=users,ctr='CTR-202609-0001';
const act=(s,id,action)=>{if(action==='submit')s=withCommercialConfigurationPreview(s,modules,id,maker);const d=s.docs[id];const actor=action==='submit'?maker:action==='approve'?users.find(u=>u.id===d?.approvalPlan?.steps?.[d.approvalPlan.index])||reviewer:executor;return command(s,modules,id,action,actor,{});};
const approve=(s,id)=>{if(s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);let next=act(s,id,'submit');while(next.docs[id].status==='待审核')next=act(next,id,'approve');return next;};

// ---------------------------------------------------------------- CLOSE-desktop-6（AUD-1-ui-e2e-3 / PUR-05 残余，PU10–PU11；U2 T04/T05/T06）
test('WP-FIX CLOSE-desktop-6 (AUD-1-ui-e2e-3, PU10–PU11, U2 T04/T05/T06): 采购合同可不约定质价条款，其订单的实收仍可按收货暂估价匹配发票',()=>{
  const ctrModule=modules.find(m=>m.code==='CTR');
  assert.equal(requiredHeaderField({code:'CTR',fields:{质价条款:''}},ctrModule,'质价条款'),false,'合同质价条款可不填（与采购订单一致）');
  assert.equal(requiredHeaderField({code:'CTR',fields:{付款条件:''}},ctrModule,'付款条件'),true,'付款条件仍必填');
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'葡萄糖',activity:'采购',date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s;
  s=save(s,modules,ctr,{fields:{合同方向:'采购',客商:'东海原料供应有限公司',额度控制:'数量',质价条款:'',本方签署日期:'2026-09-24',对方签署日期:'2026-09-25',签署证据:'双方签署原件演练',生效日期:'2026-09-25'},lines:[{...s.docs[ctr].lines[0],item:'葡萄糖',unit:'kg',qty:100,price:20,tax:0}]},maker);
  s=act(approve(s,ctr),ctr,'execute');
  assert.ok(s.contracts.some(r=>r.id===ctr&&r.terms.quality===''),'未约定质价条款的合同可签署生效');
  const made=createContractOrder(s,modules,ctr,'2026-09-26',{L1:40},maker,undefined,{market:'国内'});s=made.s;
  assert.equal(s.docs[made.id].fields['质价条款'],'','订单承接合同：无质价条款');
  // The receipt-price fallback of PUR-05 stays reachable for a contract order without quality-price terms.
  const probe=structuredClone(s);probe.docs['RCV-PROBE']={id:'RCV-PROBE',code:'RCV',source:made.id,fields:{},lines:[{id:'L1'}]};
  assert.doesNotThrow(()=>requireReceiptPriceMatchAllowed(probe,'RCV-PROBE','L1'));
});

// ---------------------------------------------------------------- CLOSE-desktop-11（CLOSE-ui-p2-1 回归，UI-14；cross-domain 桌面检查 5）
test('WP-FIX CLOSE-desktop-11 (CLOSE-ui-p2-1 回归, UI-14): 执行页对不能办理的执行员仍显示禁用的执行按钮及原因，不隐藏',()=>{
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const main=pageTree();
  // The enabled button keeps the shared check (CLOSE-ui-p2-1) ...
  assert.ok(hasCode(main,
    jsxChildren('{canExecuteDocument(d, user) && (c!=="PO"||d.orderDispatch?.status==="供方已确认") && <>{$$}</>}')),
    '可办理时显示执行按钮');
  // ... and an approved document the user cannot execute shows the same action disabled with the executeBlock reason.
  assert.ok(hasCode(main,jsxChildren(`{!canExecuteDocument(d, user) && d.status === "已批准"
    && (c!=="PO"||d.orderDispatch?.status==="供方已确认") && <>
    <Text type="secondary" data-execute-block>{executeBlock()||"当前账号不能办理本环节"}</Text>
    <Button type="primary" disabled title={executeBlock()||"当前账号不能办理本环节"}>{m.action}</Button></>}`)),
    '不能办理时显示禁用的执行按钮及原因');
});
