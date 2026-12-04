import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {contractOrderPatch} from '../src/domain/contracts.mjs';
import {validateOrderPriceReference} from '../src/domain/price-terms.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {priceBasisFields,withPriceBasisContract} from './helpers/price-basis-fixture.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,,executor]=users,prc='PRC-202609-0001',so='SO-202609-0001';
const cmd=(s,id,type,user=executor,values={})=>command(type==='submit'?withCommercialConfigurationPreview(s,modules,id,user):s,modules,id,type,user,values);
const edit=(s,id,fields={},lines)=>save(s,modules,id,{fields,...(lines?{lines}:{})},maker);
const approve=(s,id)=>{while(s.docs[id].status==='待审核'){const plan=s.docs[id].approvalPlan;s=cmd(s,id,'approve',users.find(user=>user.id===plan.steps[plan.index]));}return s;};
const priceLines=[{id:'L1',item:'生物多糖A',price:20,index:'',low:'',high:'',boundary:'',adjust:0,valid:'2026-09-25'}];
const validFields={产品:'生物多糖A',适用客户:'华北食品配料有限公司',币种:'CNY',汇率:1,基础单价:20,条款版本:'V1',有效日期:'2026-09-25',...priceBasisFields()};

test('GAP-03: missing contract or explicit tax basis rejects submission without mutating the draft',()=>{
  let s=withPriceBasisContract(seed(modules)).s;
  s=edit(s,prc,{...validFields,合同版本:''},priceLines);const before=structuredClone(s.docs[prc]);
  assert.throws(()=>cmd(s,prc,'submit',maker),/销售合同版本/);
  assert.deepEqual(s.docs[prc],before);
  s=edit(s,prc,{合同版本:'CTR-PRICE-BASIS-001',价税口径:''});
  assert.throws(()=>cmd(s,prc,'submit',maker),/价税口径/);
  s=edit(s,prc,{价税口径:'不含税',适用税率:'',税率来源:''});
  assert.throws(()=>cmd(s,prc,'submit',maker),/适用税率/);
  s=edit(s,prc,{适用税率:0});
  assert.throws(()=>cmd(s,prc,'submit',maker),/税率来源/);
});

test('GAP-03: every price line must be covered by the signed contract',()=>{
  let s=withPriceBasisContract(seed(modules)).s;
  s=edit(s,prc,validFields,[{...priceLines[0],item:'玉米淀粉'}]);
  assert.throws(()=>cmd(s,prc,'submit',maker),/合同版本.*(没有覆盖|未覆盖全部价目明细物料)/);
});

test('GAP-03: submission freezes contract, tax and currency basis; changes require reapproval and publication keeps it',()=>{
  let s=withPriceBasisContract(seed(modules)).s;
  s=cmd(edit(s,prc,validFields,priceLines),prc,'submit',maker);
  assert.deepEqual(s.docs[prc].snapshot.priceBasisReference,s.docs[prc].priceBasisReference);
  assert.deepEqual([s.docs[prc].priceBasisReference.contract.id,s.docs[prc].priceBasisReference.taxBasis,s.docs[prc].priceBasisReference.taxRate,s.docs[prc].priceBasisReference.currency],['CTR-PRICE-BASIS-001','不含税',0,'CNY']);
  const changed=structuredClone(s);changed.docs[prc].fields['税率来源']='送审后改写';
  assert.throws(()=>approve(changed,prc),/偏离送审依据/);
  s=approve(s,prc);
  const approvedChanged=structuredClone(s);approvedChanged.docs[prc].fields['汇率']=2;
  assert.throws(()=>cmd(approvedChanged,prc,'execute',executor),/原样承接合同版本|偏离送审依据/);
  s=cmd(s,prc,'execute',executor);
  assert.deepEqual(s.published.find(row=>row.source===prc).priceBasis,s.docs[prc].priceBasisReference);
});

test('GAP-03: sales orders must reuse the frozen contract, tax and currency basis without silent conversion',()=>{
  let s=withPriceBasisContract(seed(modules)).s;
  s=cmd(edit(s,prc,validFields,priceLines),prc,'submit',maker);s=approve(s,prc);s=cmd(s,prc,'execute',executor);
  const patch=contractOrderPatch(s,'CTR-PRICE-BASIS-001','SO','2026-09-25',{L1:40});
  s=edit(s,so,{...patch.fields,价目版本:prc},patch.lines);s=cmd(s,so,'submit',maker);
  assert.equal(s.docs[so].priceReference.priceBasis.fingerprint,s.docs[prc].priceBasisReference.fingerprint);
  assert.throws(()=>validateOrderPriceReference(s,{...s.docs[so],fields:{...s.docs[so].fields,汇率:2}},{capture:true}),/不得静默换汇/);
  assert.throws(()=>validateOrderPriceReference(s,{...s.docs[so],fields:{...s.docs[so].fields,合同版本:'CTR-OTHER'}},{capture:true}),/合同版本与价目冻结/);
  assert.throws(()=>validateOrderPriceReference(s,{...s.docs[so],lines:s.docs[so].lines.map(line=>({...line,tax:13}))},{capture:true}),/税率与价目冻结/);
  s=approve(s,so);
  assert.equal(s.docs[so].status,'已批准');
});
