import {openScene,selectOption,switchUser,fillField,readState,check} from './u2-scene-helper.mjs';
const t=await openScene('T03-HOLD-RELEASE'),{page}=t;
try{
 await t.goto('STK/Q');
 const baseline=await readState(page),batch=baseline.batches.find(b=>b.id==='RM20260901');
 const start=batch.ranges.find(r=>r.end-r.start>=30).start;
 t.report.expectations={batch:batch.id,baselineQty:batch.qty,ranges:[[start,start+20],[start+10,start+30]],union:30,afterOneRelease:20,fixtureNote:'Flow illustration uses 500kg; current demo has consumed stock. Use actual available contiguous range, no injected inventory.',notApplicable:'Control changes do not move stock or generate accounting vouchers.'};
 async function create(action,reason,offset,hold){
  await t.goto('STK/L');await switchUser(page,'陈敏 · 经办员');await page.getByRole('button',{name:'新建库存冻结与解冻',exact:true}).click();await page.getByRole('heading',{name:'编辑库存冻结与解冻',exact:true}).waitFor();
  await page.getByLabel('批次',{exact:true}).click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:batch.id}).click();
  for(const [field,value] of [['货主','本法人'],['位置',batch.location]]){const input=page.getByLabel(field,{exact:true});if(await input.getAttribute('readonly')!==null)check(t.report,'UI derived '+field,await input.inputValue(),value);else if(await input.getAttribute('role')==='combobox')await selectOption(page,field,value);else await fillField(page,field,value);}
  // Explicitly selected batch is verified again after execution.
  await selectOption(page,'动作',action);
  await fillField(page,'冻结原因',reason);await fillField(page,'冻结数量','20');await fillField(page,'范围起点',String(offset));
  if(hold){await fillField(page,'冻结记录',hold);await fillField(page,'解除依据','U2质量复核完成，仅解除指定原因项');}
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();await page.getByText('修改已保存',{exact:true}).waitFor();
  return page.url().split('/').at(-1);
 }
 async function approveExecute(id){
  await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();await page.waitForURL(/#\/STK\/D\//);await t.checkView();
  await switchUser(page,'王宁 · 审核员');await page.getByRole('button',{name:'审核',exact:true}).click();await fillField(page,'审核意见','核对批次、原因及范围，仅处理本申请');await page.locator('[data-flow-button="approve"]').or(page.getByRole('button',{name:'批准',exact:true})).click();await page.waitForURL(/#\/STK\/D\//);await t.checkView();
  await switchUser(page,'李涛 · 执行员');await page.getByRole('button',{name:'执行库存控制',exact:true}).click();await page.waitForURL(/#\/STK\/E\//);await t.checkView();await page.getByRole('button',{name:'执行库存控制',exact:true}).click();await page.waitForURL(/#\/STK\/D\//);await page.getByText('已完成',{exact:true}).first().waitFor();
  const s=await readState(page);check(t.report,id+' target batch',s.docs[id].fields['批次'],batch.id);return s;
 }
 async function stockUI(frozen){
  await t.goto('STK/Q');const row=page.locator('.ant-table-row').filter({hasText:batch.id});const cells=(await row.getByRole('cell').allTextContents()).map(s=>s.trim());check(t.report,'UI stock with freeze '+frozen,cells.slice(-4),[String(batch.qty),String(frozen),String(batch.qty-frozen),batch.quality]);
 }
 let id=await create('冻结','U2原因A质量调查',start);let s=await approveExecute(id);const first=s.holds.find(h=>h.source===id);await stockUI(20);
 id=await create('冻结','U2原因B包装复核',start+10);s=await approveExecute(id);const second=s.holds.find(h=>h.source===id);await stockUI(30);
 check(t.report,'two independent active reasons',s.holds.filter(h=>[first.id,second.id].includes(h.id)).map(h=>h.active),[true,true]);
 id=await create('解除','U2仅解除原因A',start,first.id);s=await approveExecute(id);await stockUI(20);
 check(t.report,'release one preserves other',s.holds.filter(h=>[first.id,second.id].includes(h.id)).map(h=>h.active),[false,true]);
 const before=await readState(page);await create('解除','U2重复解除原因A',start,first.id);await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();await page.getByText('解除申请须指明一项有效冻结记录；解冻必须明确原因项',{exact:true}).first().waitFor();
 const after=await readState(page);for(const key of ['batches','holds','moves','vouchers'])check(t.report,'rejected repeated release unchanged '+key,after[key],before[key]);
 check(t.report,'no stock movement',after.moves,baseline.moves);check(t.report,'no accounting entry',after.vouchers,baseline.vouchers);check(t.report,'stock cost unchanged',after.batches.find(b=>b.id===batch.id).cost,batch.cost);
 await stockUI(20);await t.finish();
}catch(e){await t.finish(e);}
