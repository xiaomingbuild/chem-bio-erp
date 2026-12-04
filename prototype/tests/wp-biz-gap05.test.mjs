import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,command} from '../src/erp-store.mjs';
import {setBusinessDate} from '../src/demo-state.mjs';
import {scanSupplierRenewals} from '../src/domain/supplier-renewal.mjs';
import {validateSupplierQualification} from '../src/domain/purchasing.mjs';
import {workbenchQueues} from '../src/workbench.mjs';
import {copyPartnerReference} from '../src/domain/partner-identity.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,,, ,admin]=users;
function expiring(){
  const s=seed(modules),sup=Object.values(s.docs).find(row=>row.code==='SUP'&&row.status==='已完成'&&row.fields['供应商']==='江南生物材料有限公司'),published=s.published.find(row=>row.code==='SUP'&&row.source===sup.id),po=s.docs['PO-202609-0001'];
  sup.fields['证照有效期']='2026-09-30';sup.lines.forEach(line=>line.valid='2026-09-30');published.fields['证照有效期']='2026-09-30';published.lines.forEach(line=>line.valid='2026-09-30');
  po.fields['供应商']='江南生物材料有限公司';copyPartnerReference(sup,po);po.status='已批准';po.lines=[{...po.lines[0],item:'葡萄糖'}];
  return {s,sup,po};
}

test('GAP-05: crossing the actual expiry creates one renewal task with unfinished order impact',()=>{
  const fixture=expiring(),changed=setBusinessDate(fixture.s,{date:'2026-10-01',reason:'进入证照到期后的业务日',requestId:'GAP05-DATE-1'},admin),task=changed.docs[fixture.sup.id].renewalTask;
  assert.deepEqual([task.event,task.status,task.expiry],[`${fixture.sup.id}:2026-09-30`,'待接收','2026-09-30']);
  assert.deepEqual(task.affectedOrders.map(row=>row.object),[fixture.po.id]);
  const again=structuredClone(changed);scanSupplierRenewals(again,'2026-10-02',admin);
  assert.deepEqual(again.docs[fixture.sup.id].renewalTask,task,'同一证书到期事件不会重复派单');
});

test('GAP-05: purchaser receives the task idempotently while an unapproved renewal cannot remove the expiry gate',()=>{
  const fixture=expiring();let s=setBusinessDate(fixture.s,{date:'2026-10-01',reason:'进入证照到期后的业务日',requestId:'GAP05-DATE-2'},admin);
  const values={requestId:'GAP05-RECEIVE-1',reason:'已联系供应商补交新证并安排独立审核',at:'2026-10-01'};
  s=command(s,modules,fixture.sup.id,'receiveSupplierRenewal',maker,values);
  assert.deepEqual([s.docs[fixture.sup.id].renewalTask.status,s.docs[fixture.sup.id].renewalTask.received.orders[0].object],['资料跟踪中',fixture.po.id]);
  assert.deepEqual(command(s,modules,fixture.sup.id,'receiveSupplierRenewal',maker,values),s,'精确重放不新增记录');
  assert.throws(()=>command(s,modules,fixture.sup.id,'receiveSupplierRenewal',maker,{...values,reason:'改写依据'}),/不同内容/);
  assert.throws(()=>validateSupplierQualification(s,{...fixture.po,date:'2026-10-01'}),/证照.*失效/);
  const draft=Object.values(s.docs).find(row=>row.code==='SUP'&&row.status==='草稿');draft.fields={...fixture.sup.fields,证照有效期:'2027-12-31'};draft.lines=fixture.sup.lines.map(line=>({...line,valid:'2027-12-31'}));
  assert.throws(()=>validateSupplierQualification(s,{...fixture.po,date:'2026-10-01'}),/证照.*失效/,'续证草稿不解除原门禁');
});

test('GAP-05: receipt date is bounded and part of exact replay content',()=>{
  for(const at of ['not-a-date','2026-09-29','2026-10-02']){
    const fixture=expiring(),s=setBusinessDate(fixture.s,{date:'2026-10-01',reason:'进入证照到期后的业务日',requestId:'GAP05-DATE-'+at},admin);
    assert.throws(()=>command(s,modules,fixture.sup.id,'receiveSupplierRenewal',maker,{requestId:'GAP05-BOUNDED',reason:'跟踪新证',at}),/日期/);
  }
  const fixture=expiring();let s=setBusinessDate(fixture.s,{date:'2026-10-01',reason:'进入证照到期后的业务日',requestId:'GAP05-REPLAY-DATE'},admin),payload={requestId:'GAP05-EXACT',reason:'跟踪新证',at:'2026-10-01'};
  s=command(s,modules,fixture.sup.id,'receiveSupplierRenewal',maker,payload);
  assert.throws(()=>command(s,modules,fixture.sup.id,'receiveSupplierRenewal',maker,{...payload,at:'2026-10-02'}),/日期|不同内容/);
});

test('GAP-05: future or incomplete replacement does not close the renewal task and the task is in the purchaser workbench',()=>{
  const fixture=expiring();let s=setBusinessDate(fixture.s,{date:'2026-10-01',reason:'进入证照到期后的业务日',requestId:'GAP05-FUTURE'},admin),replacement=structuredClone(s.published.find(row=>row.source===fixture.sup.id));
  replacement.source='SUP-FUTURE';replacement.fields['生效日期']='2027-01-01';replacement.fields['证照有效期']='2027-12-31';replacement.lines.forEach(line=>line.valid='2027-12-31');s.published.push(replacement);s.docs[replacement.source]={...structuredClone(s.docs[fixture.sup.id]),id:replacement.source,date:'2027-01-01',fields:structuredClone(replacement.fields),lines:structuredClone(replacement.lines)};
  scanSupplierRenewals(s,'2026-10-01',admin);
  assert.equal(s.docs[fixture.sup.id].renewalTask.status,'待接收');
  assert.ok(workbenchQueues(s,maker,'all').some(queue=>queue.rows.some(row=>row.source===fixture.sup.id)),'采购经办待办须可进入原续证任务');
});
